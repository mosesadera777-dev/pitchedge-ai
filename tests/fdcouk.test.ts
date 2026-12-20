import { describe, expect, it } from "vitest";
import { fitDixonColes, type MatchResult } from "@/src/lib/dixon-coles";
import { devigOdds, enrichResults, joinRows, parseCsv, parseFdcoukCsv, seasonCode, seasonStartYear } from "@/src/lib/fdcouk";
import type { SeasonResult } from "@/src/lib/football-data";
import {
  MIN_XG_HOLDOUT,
  NO_DECISION,
  baseModel,
  decideModel,
  decideXg,
  summarize,
  walkForward,
  type BacktestRecord,
  type Probs,
} from "@/src/lib/model-evaluation";

const CSV = [
  "\uFEFFDiv,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HxG,AxG,AvgCH,AvgCD,AvgCA,PSCH,PSCD,PSCA",
  'E0,15/08/2026,20:00,Arsenal,"Brighton, Hove",2,1,H,1.85,0.62,1.5,4.2,6.5,1.52,4.3,6.8',
  "E0,16/08/2026,15:00,Chelsea,Man City,0,0,D,,,,,,2.9,3.4,2.5",
  "E0,16/08/2026,15:00,Everton,Fulham,,,,,,,,,,,",
].join("\r\n");

const result = (id: number, date: string, homeName: string, awayName: string, homeGoals: number, awayGoals: number): SeasonResult => ({
  id,
  date,
  homeId: id * 10,
  awayId: id * 10 + 1,
  homeName,
  awayName,
  homeGoals,
  awayGoals,
});

describe("Football-Data.co.uk CSV", () => {
  it("parses quoted fields, BOMs and CRLF", () => {
    const rows = parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n');
    expect(rows).toEqual([
      ["a", "b, c", 'd "e"'],
      ["1", "2", "3"],
    ]);
  });

  it("reads scores, xG and de-vigged closing odds, falling back to Pinnacle closing", () => {
    const rows = parseFdcoukCsv(CSV);
    expect(rows).toHaveLength(2); // unplayed row skipped
    const [a, b] = rows;
    expect(a).toMatchObject({ date: "2026-08-15", home: "Arsenal", away: "Brighton, Hove", homeGoals: 2, awayGoals: 1, homeXg: 1.85, awayXg: 0.62 });
    expect(a.closing!.home + a.closing!.draw + a.closing!.away).toBeCloseTo(1, 9);
    expect(a.closing!.home).toBeCloseTo(1 / 1.5 / (1 / 1.5 + 1 / 4.2 + 1 / 6.5), 9);
    expect(b.homeXg).toBeUndefined();
    expect(b.closing!.home).toBeCloseTo(1 / 2.9 / (1 / 2.9 + 1 / 3.4 + 1 / 2.5), 9);
  });

  it("rejects odds that are missing or impossible", () => {
    expect(devigOdds(NaN, 3, 3)).toBeNull();
    expect(devigOdds(1, 3, 3)).toBeNull();
    expect(devigOdds(0.5, 3, 3)).toBeNull();
  });

  it("names seasons the way the site does", () => {
    expect(seasonCode(2026)).toBe("2627");
    expect(seasonCode(1999)).toBe("9900");
    expect(seasonStartYear(new Date("2026-12-20T00:00:00Z"))).toBe(2026);
    expect(seasonStartYear(new Date("2027-03-01T00:00:00Z"))).toBe(2026);
    expect(seasonStartYear(new Date("2027-07-02T00:00:00Z"))).toBe(2027);
  });
});

describe("joining rows to results", () => {
  const rows = parseFdcoukCsv(CSV);

  it("matches on score, date within a day and team names", () => {
    const joined = joinRows(
      [
        result(1, "2026-08-15T19:00:00Z", "Arsenal FC", "Brighton & Hove Albion FC", 2, 1),
        result(2, "2026-08-17T14:00:00Z", "Chelsea FC", "Manchester City FC", 0, 0), // UK date is a day earlier
      ],
      rows
    );
    expect(joined.get(1)?.homeXg).toBe(1.85);
    expect(joined.get(2)?.home).toBe("Chelsea");
  });

  it("refuses a different score, a date two days off, or unrelated names", () => {
    const joined = joinRows(
      [
        result(1, "2026-08-15T19:00:00Z", "Arsenal FC", "Brighton & Hove Albion FC", 1, 1),
        result(2, "2026-08-18T14:00:00Z", "Chelsea FC", "Manchester City FC", 0, 0),
        result(3, "2026-08-16T14:00:00Z", "Everton FC", "Fulham FC", 0, 0),
      ],
      rows
    );
    expect(joined.size).toBe(0);
  });

  it("uses a row once and skips ambiguous one-name matches", () => {
    const twin = parseFdcoukCsv(
      ["Date,HomeTeam,AwayTeam,FTHG,FTAG", "16/08/2026,Chelsea,Spurs,1,0", "17/08/2026,Chelsea,Wolves,1,0"].join("\n")
    );
    // Only the home name matches, and two rows within a day have Chelsea at home with this score.
    const joined = joinRows([result(1, "2026-08-16T14:00:00Z", "Chelsea FC", "Unknown FC", 1, 0)], twin);
    expect(joined.size).toBe(0);
    const once = joinRows(
      [result(1, "2026-08-16T14:00:00Z", "Chelsea FC", "Tottenham Hotspur FC", 1, 0), result(2, "2026-08-16T14:00:00Z", "Chelsea FC", "Tottenham Hotspur FC", 1, 0)],
      twin.slice(0, 1)
    );
    expect(once.size).toBe(1);
  });

  it("enriches results with xG and the market only where they exist", () => {
    const { results, matched, withXg } = enrichResults(
      [result(1, "2026-08-15T19:00:00Z", "Arsenal FC", "Brighton & Hove Albion FC", 2, 1), result(2, "2026-08-16T14:00:00Z", "Chelsea FC", "Manchester City FC", 0, 0)],
      rows
    );
    expect(matched).toBe(2);
    expect(withXg).toBe(1);
    expect(results[0]).toMatchObject({ homeXg: 1.85, awayXg: 0.62 });
    expect(results[0].market).toBeDefined();
    expect(results[1].homeXg).toBeUndefined();
    expect(results[1].market).toBeDefined();
  });
});

/* ---------------- model ---------------- */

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

/** Two seasons of a 12-team league; xG is the true scoring rate plus noise. */
function league(seed: number) {
  const r = rng(seed);
  const n = 12;
  const attack = Array.from({ length: n }, (_, i) => Math.exp(0.4 - (0.8 * i) / (n - 1)));
  const defence = Array.from({ length: n }, (_, i) => Math.exp(-0.35 + (0.7 * i) / (n - 1)));
  const out: Array<MatchResult & { market?: Probs }> = [];
  let t = Date.UTC(2025, 7, 1);
  for (let s = 0; s < 4; s++) {
    for (let k = 0; k < n - 1; k++) {
      const pairs: Array<[number, number]> = [[n - 1, k]];
      for (let i = 1; i < n / 2; i++) pairs.push([(k + i) % (n - 1), (k + n - 1 - i) % (n - 1)]);
      for (const [x, y] of pairs) {
        const [h, a] = (s + k) % 2 === 0 ? [x, y] : [y, x];
        const lambda = 1.4 * attack[h] * defence[a];
        const mu = 1.1 * attack[a] * defence[h];
        out.push({
          date: new Date(t).toISOString(),
          homeId: h + 1,
          awayId: a + 1,
          homeGoals: poisson(r, lambda),
          awayGoals: poisson(r, mu),
          homeXg: lambda * (0.85 + 0.3 * r()),
          awayXg: mu * (0.85 + 0.3 * r()),
          market: { home: 0.45, draw: 0.27, away: 0.28 },
        });
      }
      t += 7 * 86_400_000;
    }
  }
  return out;
}

describe("xG-informed Dixon-Coles", () => {
  it("fits strengths on blended goals but keeps rho on actual scores", () => {
    const rs = league(5);
    const asOf = new Date(Date.parse(rs.at(-1)!.date) + 86_400_000);
    const goals = fitDixonColes(rs, { asOf });
    const sameXg = fitDixonColes(
      rs.map((r) => ({ ...r, homeXg: r.homeGoals, awayXg: r.awayGoals })),
      { asOf, xgWeight: 0.7 }
    );
    expect(goals).not.toBeNull();
    expect(sameXg!.rho).toBeCloseTo(goals!.rho, 6); // xG equal to goals changes nothing
    expect(sameXg!.homeAdvantage).toBeCloseTo(goals!.homeAdvantage, 6);
    const blended = fitDixonColes(rs, { asOf, xgWeight: 0.7 });
    expect(blended!.homeAdvantage).not.toBeCloseTo(goals!.homeAdvantage, 6);
  });

  it("walk-forward adds xG variants and passes the market through", () => {
    const rs = league(7);
    const records = walkForward(rs);
    const later = records.at(-1)!;
    expect(Object.keys(later.xg ?? {}).sort()).toEqual(["0.3", "0.5", "0.7"]);
    expect(later.market).toEqual({ home: 0.45, draw: 0.27, away: 0.28 });
    expect(baseModel(later, 0)).toEqual({ model: later.model, modelRest: later.modelRest });
    expect(baseModel(later, 0.5)).toEqual(later.xg!["0.5"]);
    const noXg = walkForward(rs.map(({ homeXg: _h, awayXg: _a, ...r }) => r));
    expect(noXg.some((r) => r.xg)).toBe(false);
  });

  it("summarizes the market only on matches that have it", () => {
    const rs = league(9);
    const records = walkForward(rs.map((r, i) => (i % 2 ? r : { ...r, market: undefined })));
    const s = summarize(records);
    expect(s.market!.n).toBe(records.filter((r) => r.market).length);
    expect(s.market!.n).toBeLessThan(s.n);
    expect(Number.isFinite(s.market!.market.logLoss)).toBe(true);
    expect(summarize(records.map(({ market: _m, ...r }) => r)).market).toBeUndefined();
  });
});

describe("xG decision", () => {
  const rec = (i: number, outcome: "home" | "away", xgSharp: boolean): BacktestRecord => {
    const flat = { home: 0.4, draw: 0.3, away: 0.3 };
    const sharp = outcome === "home" ? { home: 0.6, draw: 0.25, away: 0.15 } : { home: 0.15, draw: 0.25, away: 0.6 };
    return {
      date: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString(),
      outcome,
      model: flat,
      modelRest: flat,
      elo: flat,
      baseline: flat,
      baseRate: flat,
      xg: { "0.3": { model: xgSharp ? sharp : flat, modelRest: xgSharp ? sharp : flat } },
    };
  };

  it("adopts a weight that helps on the earlier and the held-out matches", () => {
    const records = Array.from({ length: 400 }, (_, i) => rec(i, i % 2 ? "home" : "away", true));
    const d = decideXg(records);
    expect(d.weight).toBe(0.3);
    expect(d.holdout!.with).toBeLessThan(d.holdout!.without);
    const full = decideModel(records);
    expect(full.xg!.weight).toBe(0.3);
  });

  it("rejects xG that does not help", () => {
    const records = Array.from({ length: 400 }, (_, i) => rec(i, i % 2 ? "home" : "away", false));
    expect(decideXg(records).weight).toBe(0);
  });

  it("waits for enough predictions with xG", () => {
    const records = Array.from({ length: 200 }, (_, i) => rec(i, "home", true));
    const d = decideXg(records);
    expect(d.weight).toBe(0);
    expect(d.holdout).toBeNull();
    expect(d.reason).toMatch(new RegExp(`needs ${Math.ceil(MIN_XG_HOLDOUT / 0.3)}\\+`));
    expect(NO_DECISION.xg!.weight).toBe(0);
  });
});
