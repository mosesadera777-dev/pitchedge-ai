import { describe, expect, it } from "vitest";
import {
  expectedGoals,
  fitDixonColes,
  predictScoreline,
  scorelineProbabilities,
  tau,
  timeWeight,
  type MatchResult,
} from "@/src/lib/dixon-coles";
import {
  applyIsotonic,
  brier,
  calibrate,
  decideModel,
  fitIsotonic,
  logLoss,
  reliability,
  summarize,
  tableStrengths,
  walkForward,
  type BacktestRecord,
} from "@/src/lib/model-evaluation";

/* ---------------- Synthetic league ---------------- */

/** Deterministic PRNG (mulberry32). */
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

/** 20 teams, double round robin; team i's true attack/defence are known. */
function simulateSeason(seed = 7, rounds = 2) {
  const r = rng(seed);
  const n = 20;
  const attack = Array.from({ length: n }, (_, i) => Math.exp(0.45 - (0.9 * i) / (n - 1)));
  const defence = Array.from({ length: n }, (_, i) => Math.exp(-0.4 + (0.8 * i) / (n - 1)));
  const results: MatchResult[] = [];
  let day = 0;
  for (let round = 0; round < rounds; round++) {
    for (let h = 0; h < n; h++) {
      for (let a = 0; a < n; a++) {
        if (h === a) continue;
        const lambda = 1.15 * 1.3 * attack[h] * defence[a];
        const mu = 1.15 * attack[a] * defence[h];
        const date = new Date(Date.UTC(2025, 7, 1) + Math.floor(day / 10) * 3.5 * 86_400_000).toISOString();
        day++;
        results.push({ date, homeId: h + 1, awayId: a + 1, homeGoals: poisson(r, lambda), awayGoals: poisson(r, mu) });
      }
    }
  }
  return { results, attack, defence };
}

/* ---------------- Dixon-Coles ---------------- */

describe("Dixon-Coles", () => {
  it("τ leaves total probability unchanged and lifts 0-0 / 1-1 for negative ρ", () => {
    const base = scorelineProbabilities(1.2, 1.0, 0);
    const dc = scorelineProbabilities(1.2, 1.0, -0.1);
    expect(dc.probs.home + dc.probs.draw + dc.probs.away).toBeCloseTo(1, 10);
    expect(dc.probs.draw).toBeGreaterThan(base.probs.draw);
    expect(tau(0, 0, 1.2, 1.0, -0.1)).toBeGreaterThan(1);
    expect(tau(2, 1, 1.2, 1.0, -0.1)).toBe(1);
  });

  it("derives over/under and BTTS from the same scoreline grid", () => {
    const low = scorelineProbabilities(0.8, 0.7, 0);
    const high = scorelineProbabilities(2.2, 1.8, 0);
    expect(high.over25).toBeGreaterThan(low.over25);
    expect(high.btts).toBeGreaterThan(low.btts);
    expect(low.topScores[0]).toMatchObject({ home: expect.any(Number), away: expect.any(Number) });
    expect(low.topScores[0].p).toBeGreaterThanOrEqual(low.topScores[1].p);
  });

  it("weights recent matches more (half-life)", () => {
    const asOf = new Date("2026-01-01T00:00:00Z");
    expect(timeWeight("2026-01-01T00:00:00Z", asOf, 120)).toBeCloseTo(1, 6);
    expect(timeWeight("2025-09-03T00:00:00Z", asOf, 120)).toBeCloseTo(0.5, 2);
    expect(timeWeight("2026-02-01T00:00:00Z", asOf, 120)).toBe(0); // future results never leak in
  });

  it("recovers known team strengths from a simulated season", () => {
    const { results, attack, defence } = simulateSeason();
    const fit = fitDixonColes(results, { asOf: new Date("2026-06-01T00:00:00Z"), halfLifeDays: 10_000 })!;
    expect(fit).not.toBeNull();
    expect(fit.homeAdvantage).toBeGreaterThan(1.15);
    expect(fit.homeAdvantage).toBeLessThan(1.45);
    // Rank correlation between true and fitted attack.
    const ids = attack.map((_, i) => i + 1);
    const fittedOrder = [...ids].sort((a, b) => fit.attack[b] - fit.attack[a]);
    expect(fittedOrder.slice(0, 5).every((id) => id <= 8)).toBe(true);
    expect(fit.attack[1]).toBeGreaterThan(fit.attack[20] * 1.8);
    expect(fit.defence[20]).toBeGreaterThan(fit.defence[1] * 1.6);
    expect(defence[19]).toBeGreaterThan(defence[0]);
    const xg = expectedGoals(fit, 1, 20)!;
    expect(xg.home).toBeGreaterThan(xg.away * 2);
  });

  it("shrinks teams with few games toward average", () => {
    const { results } = simulateSeason(3, 2);
    const asOf = new Date("2026-06-01T00:00:00Z");
    const newcomer: MatchResult = { date: "2026-05-20T15:00:00Z", homeId: 99, awayId: 1, homeGoals: 5, awayGoals: 0 };
    const fit = fitDixonColes([...results, newcomer], { asOf })!;
    expect(fit.attack[99]).toBeLessThan(2.5); // one 5-0 doesn't make them the best attack ever
    expect(predictScoreline(fit, 99, 1)).not.toBeNull();
    expect(predictScoreline(fit, 1, 12345)).toBeNull();
  });

  it("returns null without enough matches", () => {
    expect(fitDixonColes([], { asOf: new Date() })).toBeNull();
  });
});

/* ---------------- Evaluation ---------------- */

describe("walk-forward evaluation", () => {
  const { results } = simulateSeason(11, 2);
  const records = walkForward(results, { minTrain: 100, halfLifeDays: 10_000 });

  it("never uses future results", () => {
    expect(records.length).toBeGreaterThan(400);
    // The first prediction comes after the training window.
    const sorted = [...results].sort((a, b) => a.date.localeCompare(b.date));
    expect(records[0].date >= sorted[100].date).toBe(true);
  });

  it("Dixon-Coles beats the naive base rates on log-loss and Brier", () => {
    const s = summarize(records);
    expect(s.model.logLoss).toBeLessThan(s.baseRate.logLoss);
    expect(s.model.brier).toBeLessThan(s.baseRate.brier);
    expect(s.model.accuracy).toBeGreaterThan(0.4);
    expect(Number.isFinite(s.baseline.logLoss)).toBe(true);
  });

  it("scores probabilities properly", () => {
    expect(logLoss({ home: 1, draw: 0, away: 0 }, "home")).toBeCloseTo(0, 6);
    expect(brier({ home: 1, draw: 0, away: 0 }, "away")).toBeCloseTo(2, 10);
    expect(brier({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 }, "draw")).toBeCloseTo(2 / 3, 10);
  });

  it("builds the table as it stood", () => {
    const t = tableStrengths([
      { date: "2025-08-01", homeId: 1, awayId: 2, homeGoals: 2, awayGoals: 0 },
      { date: "2025-08-08", homeId: 2, awayId: 1, homeGoals: 1, awayGoals: 1 },
    ]);
    expect(t.get(1)).toMatchObject({ position: 1, played: 2, ppg: 2, form: ["D", "W"] });
    expect(t.get(2)?.ppg).toBe(0.5);
  });
});

describe("isotonic calibration", () => {
  it("is monotone and maps to observed frequencies", () => {
    const m = fitIsotonic([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], [0, 1, 0, 0, 1, 1]);
    for (let i = 1; i < m.y.length; i++) expect(m.y[i]).toBeGreaterThanOrEqual(m.y[i - 1]);
    expect(applyIsotonic(m, 0)).toBe(m.y[0]);
    expect(applyIsotonic(m, 1)).toBe(m.y[m.y.length - 1]);
  });

  it("is only adopted when it improves held-out log-loss", () => {
    // Over-confident predictions: the model says 80% but the favourite wins 50%.
    const r = rng(5);
    const over: BacktestRecord[] = Array.from({ length: 600 }, (_, i) => ({
      date: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
      outcome: r() < 0.5 ? "home" : r() < 0.5 ? "draw" : "away",
      model: { home: 0.8, draw: 0.1, away: 0.1 },
      modelRest: { home: 0.8, draw: 0.1, away: 0.1 },
      elo: { home: 0.8, draw: 0.1, away: 0.1 },
      baseline: { home: 0.45, draw: 0.27, away: 0.28 },
      baseRate: { home: 0.45, draw: 0.27, away: 0.28 },
    }));
    const d = decideModel(over).calibration;
    expect(d.adopted).toBe(true);
    expect(d.holdout!.calibrated).toBeLessThan(d.holdout!.raw);
    const fixed = calibrate({ home: 0.8, draw: 0.1, away: 0.1 }, d.calibration!);
    expect(fixed.home).toBeLessThan(0.65);
    expect(fixed.home + fixed.draw + fixed.away).toBeCloseTo(1, 10);

    expect(decideModel(over.slice(0, 50)).calibration.adopted).toBe(false);
  });

  it("reports reliability by confidence band", () => {
    const rows = reliability([
      { p: { home: 0.7, draw: 0.2, away: 0.1 }, outcome: "home" },
      { p: { home: 0.7, draw: 0.2, away: 0.1 }, outcome: "draw" },
    ]);
    const band = rows.find((b) => b.n > 0)!;
    expect(band.observed).toBe(0.5);
    expect(band.predicted).toBeCloseTo(0.7, 10);
  });
});
