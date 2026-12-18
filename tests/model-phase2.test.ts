import { describe, expect, it } from "vitest";
import { fitDixonColes, type MatchResult } from "@/src/lib/dixon-coles";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { DEFAULT_ELO_LINK, ELO_HOME, eloProbs, fitEloLink, marginMultiplier, runElo } from "@/src/lib/elo";
import { fixtureForecast, type LeagueModel } from "@/src/lib/forecast";
import { analyzeJackpot, moveReason } from "@/src/lib/jackpot";
import { attachMovement, type LiveOddsMatch } from "@/src/lib/live-odds-service";
import { NO_REST_EFFECT, applyRest, fitRestFactors, isShortRest, restBefore, restForResults } from "@/src/lib/match-context";
import { NO_DECISION, decideModel, summarize, walkForward, type BacktestRecord, type ModelDecision, type Probs } from "@/src/lib/model-evaluation";
import { MOVE_FLAG, marketMove, snapshotKey, snapshotTtl } from "@/src/lib/odds-movement";

/* ---------------- helpers ---------------- */

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(r: () => number, lambda: number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}

const DAY = 86_400_000;

/**
 * 20 teams, circle-method double round robin. Rounds are 3 or 7 days apart, so rest
 * varies; a team on short rest scores `fatigue`× its usual rate.
 */
function season(seed: number, fatigue = 1, seasons = 1) {
  const r = rng(seed);
  const n = 20;
  const attack = Array.from({ length: n }, (_, i) => Math.exp(0.45 - (0.9 * i) / (n - 1)));
  const defence = Array.from({ length: n }, (_, i) => Math.exp(-0.4 + (0.8 * i) / (n - 1)));
  const fixtures: Array<{ date: string; homeId: number; awayId: number }> = [];
  let t = Date.UTC(2024, 7, 1);
  for (let s = 0; s < seasons * 2; s++) {
    for (let k = 0; k < n - 1; k++) {
      const pairs: Array<[number, number]> = [[n - 1, k]];
      for (let i = 1; i < n / 2; i++) pairs.push([(k + i) % (n - 1), (k + n - 1 - i) % (n - 1)]);
      for (const [x, y] of pairs) {
        const [h, a] = (s + k) % 2 === 0 ? [x, y] : [y, x];
        fixtures.push({ date: new Date(t + (r() < 0.5 ? 0 : DAY)).toISOString(), homeId: h + 1, awayId: a + 1 });
      }
      t += (r() < 0.4 ? 3 : 7) * DAY;
    }
  }
  const withRest = restForResults(fixtures.map((f) => ({ ...f, homeGoals: 0, awayGoals: 0 })));
  const results: MatchResult[] = withRest.map((f) => {
    const lambda = 1.15 * 1.3 * attack[f.homeId - 1] * defence[f.awayId - 1] * (isShortRest(f.homeRest) ? fatigue : 1);
    const mu = 1.15 * attack[f.awayId - 1] * defence[f.homeId - 1] * (isShortRest(f.awayRest) ? fatigue : 1);
    return { date: f.date, homeId: f.homeId, awayId: f.awayId, homeGoals: poisson(r, lambda), awayGoals: poisson(r, mu) };
  });
  return { results };
}

/* ---------------- Elo ---------------- */

describe("Elo", () => {
  it("rates the stronger sides higher and records pre-match differences with home advantage", () => {
    const { results } = season(3);
    const { ratings, history } = runElo(results);
    expect(ratings[1]).toBeGreaterThan(ratings[20] + 100);
    expect(history).toHaveLength(results.length);
    expect(history[0].diff).toBe(ELO_HOME); // everyone starts level
    expect(marginMultiplier(1)).toBe(1);
    expect(marginMultiplier(3)).toBeGreaterThan(marginMultiplier(2));
  });

  it("turns a rating gap into 1X2 probabilities and fits the link", () => {
    const even = eloProbs(0, DEFAULT_ELO_LINK);
    const big = eloProbs(300, DEFAULT_ELO_LINK);
    expect(even.home + even.draw + even.away).toBeCloseTo(1, 10);
    expect(even.home).toBeCloseTo(even.away, 10);
    expect(big.home).toBeGreaterThan(0.6);

    // Outcomes generated from a known link are fitted back closely.
    const truth = { a: 2.5, c: 0.55 };
    const r = rng(11);
    const pairs = Array.from({ length: 3000 }, () => {
      const diff = (r() - 0.5) * 600;
      const p = eloProbs(diff, truth);
      const u = r();
      return u < p.home ? { diff, homeGoals: 1, awayGoals: 0 } : u < p.home + p.draw ? { diff, homeGoals: 1, awayGoals: 1 } : { diff, homeGoals: 0, awayGoals: 1 };
    });
    const fit = fitEloLink(pairs);
    expect(Math.abs(fit.a - truth.a)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(fit.c - truth.c)).toBeLessThanOrEqual(0.1);
    expect(fitEloLink(pairs.slice(0, 10))).toEqual(DEFAULT_ELO_LINK);
  });
});

/* ---------------- Rest ---------------- */

describe("rest days", () => {
  it("measures days since each team's previous match, including scheduled fixtures", () => {
    const res = restForResults([
      { date: "2026-01-01T15:00:00Z", homeId: 1, awayId: 2, homeGoals: 1, awayGoals: 0 },
      { date: "2026-01-04T15:00:00Z", homeId: 2, awayId: 3, homeGoals: 0, awayGoals: 0 },
    ]);
    expect(res[0].homeRest).toBeNull();
    expect(res[1].homeRest).toBe(3);
    expect(res[1].awayRest).toBeNull();
    const results = [{ date: "2026-01-01T15:00:00Z", homeId: 1, awayId: 2 }];
    const schedule = [{ date: "2026-01-05T19:00:00Z", homeId: 1, awayId: 9 }];
    expect(restBefore(1, "2026-01-08T19:00:00Z", results, schedule)).toBe(3); // cup tie in between
    expect(restBefore(2, "2026-01-08T15:00:00Z", results, schedule)).toBe(7);
    expect(restBefore(5, "2026-01-08T15:00:00Z", results, schedule)).toBeNull();
  });

  it("detects a short-rest penalty and applies it only to the tired side", () => {
    const { results } = season(5, 0.75, 2);
    const fit = fitDixonColes(results, { asOf: new Date(results[results.length - 1].date) })!;
    const f = fitRestFactors(fit, results);
    expect(f.n).toBeGreaterThan(100);
    expect(f.attack).toBeLessThan(0.92);

    const xg = { home: 1.5, away: 1.0 };
    expect(applyRest(xg, 7, 7, f)).toEqual(xg);
    const tiredHome = applyRest(xg, 3, 7, f);
    expect(tiredHome.home).toBeCloseTo(1.5 * f.attack, 10);
    expect(tiredHome.away).toBeCloseTo(1.0 * f.defence, 10);
    expect(applyRest(xg, 3, 7, NO_REST_EFFECT)).toEqual(xg);
  });
});

/* ---------------- Decision ---------------- */

function record(i: number, p: { model: Probs; modelRest?: Probs; elo?: Probs }, outcome: BacktestRecord["outcome"]): BacktestRecord {
  return {
    date: new Date(Date.UTC(2025, 0, 1) + i * DAY).toISOString(),
    outcome,
    model: p.model,
    modelRest: p.modelRest ?? p.model,
    elo: p.elo ?? p.model,
    baseline: p.model,
    baseRate: { home: 0.45, draw: 0.27, away: 0.28 },
  };
}

describe("decideModel", () => {
  it("adopts an Elo blend only when it helps on the held-out recent matches", () => {
    const r = rng(21);
    const flat = { home: 0.4, draw: 0.3, away: 0.3 };
    // Elo carries real information here: outcomes follow it, the model is flat.
    const informative = Array.from({ length: 600 }, (_, i) => {
      const elo = r() < 0.5 ? { home: 0.65, draw: 0.2, away: 0.15 } : { home: 0.2, draw: 0.25, away: 0.55 };
      const u = r();
      const outcome = u < elo.home ? "home" : u < elo.home + elo.draw ? "draw" : "away";
      return record(i, { model: flat, elo }, outcome);
    });
    const d = decideModel(informative);
    expect(d.elo.weight).toBeGreaterThan(0);
    expect(d.elo.holdout!.with).toBeLessThan(d.elo.holdout!.without);
    expect(d.rest.adopted).toBe(false); // modelRest identical to model

    // Elo is noise: the model is already right.
    const noisy = informative.map((rec, i) => ({ ...rec, model: rec.elo, elo: i % 2 ? flat : { home: 0.1, draw: 0.1, away: 0.8 } }));
    expect(decideModel(noisy).elo.weight).toBe(0);

    expect(decideModel(informative.slice(0, 100))).toMatchObject({ rest: { adopted: false }, elo: { weight: 0 }, calibration: { adopted: false } });
  });
});

describe("walk-forward with Phase 2 features", () => {
  it("adopts the rest adjustment when short rest really costs goals", () => {
    const { results } = season(5, 0.7, 2);
    const t0 = performance.now();
    const records = walkForward(results);
    const ms = performance.now() - t0;
    const s = summarize(records);
    expect(s.modelRest.logLoss).toBeLessThan(s.model.logLoss);
    expect(s.elo.logLoss).toBeLessThan(s.baseRate.logLoss);
    expect(decideModel(records).rest.adopted).toBe(true);
    expect(ms).toBeLessThan(5000);
  });

  it("does not adopt it when rest makes no difference", () => {
    for (const seed of [5, 6, 7]) expect(decideModel(walkForward(season(seed, 1, 2).results)).rest.adopted).toBe(false);
  });
});

/* ---------------- Production forecast ---------------- */

describe("fixtureForecast", () => {
  const { results } = season(9);
  const fit = fitDixonColes(results, { asOf: new Date(results[results.length - 1].date) })!;
  const elo = runElo(results);
  const model: LeagueModel = { fit, rest: { attack: 0.8, defence: 1.1, n: 200 }, elo: { ratings: elo.ratings, link: fitEloLink(elo.history) } };
  const names = { home: "Alpha", away: "Omega" };

  it("is plain Dixon-Coles until the backtest adopts more", () => {
    const f = fixtureForecast(model, NO_DECISION, 1, 20, { home: 3, away: 7 }, names)!;
    expect(f.probs).toEqual(f.scoreline.probs);
    expect(f.restAdjusted).toBe(false);
    expect(f.context[0]).toMatch(/^Rest: Alpha 3 days vs Omega 7 days — shown for context/);
    expect(fixtureForecast(model, NO_DECISION, 1, 999, { home: null, away: null }, names)).toBeNull();
  });

  it("applies rest and the Elo blend when adopted", () => {
    const decision: ModelDecision = {
      ...NO_DECISION,
      rest: { adopted: true, holdout: null, reason: "test" },
      elo: { weight: 0.5, holdout: null, reason: "test" },
    };
    const plain = fixtureForecast(model, NO_DECISION, 1, 20, { home: 3, away: 7 }, names)!;
    const f = fixtureForecast(model, decision, 1, 20, { home: 3, away: 7 }, names)!;
    expect(f.restAdjusted).toBe(true);
    expect(f.scoreline.homeGoals).toBeLessThan(plain.scoreline.homeGoals);
    const eloP = eloProbs(f.eloDiff, model.elo.link);
    expect(f.probs.home).toBeCloseTo((f.scoreline.probs.home + eloP.home) / 2, 10);
    expect(f.context.join(" ")).toMatch(/short-rest adjustment applied to Alpha/);
    expect(f.context.join(" ")).toMatch(/Elo is 50% of the blend/);
    // Rest off for well-rested teams.
    expect(fixtureForecast(model, decision, 1, 20, { home: 6, away: 7 }, names)!.restAdjusted).toBe(false);
  });
});

/* ---------------- Odds movement ---------------- */

const live = (probs: Probs, stale = false): LiveOddsMatch => ({
  eventId: "ev1",
  sportKey: "soccer_epl",
  homeTeam: "Arsenal",
  awayTeam: "Chelsea",
  commenceTime: "2026-12-20T15:00:00Z",
  probs,
  averageOdds: { home: 2, draw: 3.4, away: 3.8 },
  bestOdds: { home: 2.1, draw: 3.5, away: 4 },
  bookmakers: 8,
  sportTitle: "EPL",
  stale,
});

describe("odds movement", () => {
  it("records the first fresh price and reports moves against it", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const now = new Date("2026-12-18T12:00:00Z");

    const stale = [live({ home: 0.3, draw: 0.3, away: 0.4 }, true)];
    await attachMovement(stale, cache, now);
    expect(await cache.get(snapshotKey("ev1"))).toBeNull(); // stale prices are not an opening

    const first = [live({ home: 0.48, draw: 0.27, away: 0.25 })];
    await attachMovement(first, cache, now);
    expect(first[0]!.movement).toBeUndefined();

    const later = [live({ home: 0.56, draw: 0.24, away: 0.2 })];
    await attachMovement(later, cache, new Date("2026-12-19T12:00:00Z"));
    expect(later[0]!.movement).toMatchObject({ biggest: { outcome: "home" }, flagged: true });
    expect(later[0]!.movement!.biggest.change).toBeCloseTo(0.08, 10);
  });

  it("flags only moves of 5+ pts and explains them without changing the pick", () => {
    const opening = { probs: { home: 0.48, draw: 0.27, away: 0.25 }, seenAt: "2026-12-17T12:00:00Z", bookmakers: 8 };
    expect(marketMove(opening, { home: 0.5, draw: 0.26, away: 0.24 }).flagged).toBe(false);
    const drift = marketMove(opening, { home: 0.4, draw: 0.28, away: 0.32 });
    expect(drift.flagged).toBe(true);
    expect(Math.abs(drift.biggest.change)).toBeGreaterThanOrEqual(MOVE_FLAG);
    expect(moveReason({ home: "Arsenal", away: "Chelsea", marketMove: drift })[0]).toMatch(/^Market move: Arsenal drifted 8 pts \(48% → 40%\)/);

    const leg = { home: "Arsenal", away: "Chelsea", probs: { home: 0.45, draw: 0.27, away: 0.28 }, source: "odds" as const, confidence: 50 };
    const without = analyzeJackpot([leg]).legs[0];
    const withMove = analyzeJackpot([{ ...leg, marketMove: drift }]).legs[0];
    expect(withMove.pick).toBe(without.pick);
    expect(withMove.reasons.at(-1)).toMatch(/Market move/);

    expect(snapshotTtl("2026-12-20T15:00:00Z", new Date("2026-12-18T15:00:00Z"))).toBe(3 * 86400);
    expect(snapshotTtl("2027-03-01T15:00:00Z", new Date("2026-12-18T15:00:00Z"))).toBe(14 * 86400);
    expect(snapshotTtl("2026-12-01T15:00:00Z", new Date("2026-12-18T15:00:00Z"))).toBe(3600);
  });
});
