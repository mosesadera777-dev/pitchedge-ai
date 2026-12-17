import { describe, expect, it } from "vitest";
import { getDemoMatches } from "@/src/lib/demo-data";
import {
  buildDailySlip,
  buildWeeklySlip,
  confidenceBadge,
  formatSlipText,
  isoWeekKey,
  isTotals,
  marketCandidates,
  MAX_TOTALS_LEGS,
  poissonTotals,
  rankCandidates,
  rankLegs,
  secondsUntilDayEnd,
  secondsUntilWeekEnd,
  selectLegs,
  slipRisk,
} from "@/src/lib/slips";
import type { FootballMatch } from "@/src/types/football";

const NOW = new Date("2026-12-17T10:00:00Z"); // Thursday
const demo = getDemoMatches(NOW);

function match(over: Partial<FootballMatch>): FootballMatch {
  return { ...demo[0], ...over };
}

describe("market pricing", () => {
  it("prices totals with a Poisson model", () => {
    const { over15, under35 } = poissonTotals(2.5);
    expect(over15).toBeCloseTo(1 - Math.exp(-2.5) * 3.5, 10);
    expect(under35).toBeCloseTo(Math.exp(-2.5) * (1 + 2.5 + 3.125 + 15.625 / 6), 10);
    // More expected goals → more likely over, less likely under.
    expect(poissonTotals(3.2).over15).toBeGreaterThan(over15);
    expect(poissonTotals(3.2).under35).toBeLessThan(under35);
  });

  it("derives consistent probabilities and fair odds for every market", () => {
    const m = match({ homeProbability: 60, drawProbability: 25, awayProbability: 15, expectedGoals: 2.6 });
    const c = Object.fromEntries(marketCandidates(m).map((x) => [x.market, x]));
    expect(c.HOME.p).toBeCloseTo(0.6);
    expect(c.DC_1X.p).toBeCloseTo(0.85);
    expect(c.DC_X2.p).toBeCloseTo(0.4);
    expect(c.HOME.odds).toBeCloseTo(1 / 0.6);
    // Draw no bet: no-loss = win + draw; fair odds (1 − draw) / win.
    expect(c.DNB_HOME.p).toBeCloseTo(0.85);
    expect(c.DNB_HOME.odds).toBeCloseTo(0.75 / 0.6);
    // A double chance is always at least as likely as the straight win.
    expect(c.DC_1X.p).toBeGreaterThanOrEqual(c.HOME.p);
  });

  it("maps confidence to badges", () => {
    expect(confidenceBadge(85)).toBe("High");
    expect(confidenceBadge(60)).toBe("Medium");
    expect(confidenceBadge(30)).toBe("Low");
  });
});

describe("ranking", () => {
  const opts = { minOdds: 1.2, minProbability: 0.55, minConfidence: 25, conservative: false };

  it("never returns legs below the minimum fair price or probability", () => {
    for (const l of rankCandidates(demo, opts)) {
      expect(l.fairOdds).toBeGreaterThanOrEqual(1.2);
      expect(l.probability).toBeGreaterThanOrEqual(55);
    }
  });

  it("returns one leg per fixture, best first, deterministically", () => {
    const a = rankLegs(demo, opts);
    const b = rankLegs([...demo].reverse(), opts);
    expect(new Set(a.map((l) => l.matchId)).size).toBe(a.length);
    expect(a.map((l) => `${l.matchId}:${l.market}`)).toEqual(b.map((l) => `${l.matchId}:${l.market}`));
    for (let i = 1; i < a.length; i++) expect(a[i - 1].score).toBeGreaterThanOrEqual(a[i].score);
  });

  it("prefers the stronger, better-supported fixture", () => {
    const strong = match({ id: "s", homeProbability: 70, drawProbability: 18, awayProbability: 12, confidence: 80 });
    const weak = match({ id: "w", homeProbability: 70, drawProbability: 18, awayProbability: 12, confidence: 30, dataQuality: "partial" });
    const ranked = rankLegs([weak, strong], { ...opts, minOdds: 1.1 });
    expect(ranked[0].matchId).toBe("s");
  });

  it("skips started, finished and low-confidence fixtures", () => {
    const ranked = rankLegs(
      [match({ id: "live", status: "live" }), match({ id: "done", status: "finished" }), match({ id: "low", confidence: 10 })],
      opts
    );
    expect(ranked).toHaveLength(0);
  });

  it("caps goal-total legs and falls back to a fixture's next best market", () => {
    const ms = Array.from({ length: 6 }, (_, i) =>
      match({ id: `m${i}`, homeProbability: 50, drawProbability: 26, awayProbability: 24, expectedGoals: 3.4, confidence: 70, kickoff: `2026-12-17T1${i}:00:00Z` })
    );
    const picked = selectLegs(rankCandidates(ms, opts), 5);
    expect(picked).toHaveLength(5);
    expect(picked.filter((l) => isTotals(l.market)).length).toBeLessThanOrEqual(MAX_TOTALS_LEGS);
    expect(new Set(picked.map((l) => l.matchId)).size).toBe(5);
  });
});

describe("daily and weekly slips", () => {
  it("builds the daily slip from today first and explains any top-up", () => {
    const slip = buildDailySlip(demo, NOW);
    expect(slip.key).toBe("2026-12-17");
    expect(slip.legs.length).toBeGreaterThan(0);
    expect(slip.legs.length).toBeLessThanOrEqual(5);
    const todays = slip.legs.filter((l) => l.kickoff.startsWith("2026-12-17"));
    if (todays.length < slip.legs.length) expect(slip.notes.join(" ")).toMatch(/topped up|next 48 hours/);
    for (const l of slip.legs) {
      expect(new Date(l.kickoff).getTime()).toBeGreaterThan(NOW.getTime());
      expect(new Date(l.kickoff).getTime()).toBeLessThanOrEqual(NOW.getTime() + 48 * 3600_000 + 86_400_000);
      expect(l.reasoning.length).toBeGreaterThan(0);
    }
  });

  it("combines legs as independent no-loss probabilities and multiplies fair odds", () => {
    const slip = buildDailySlip(demo, NOW);
    const p = slip.legs.reduce((a, l) => a * (l.probability / 100), 1);
    const o = slip.legs.reduce((a, l) => a * l.fairOdds, 1);
    expect(slip.combinedProbability).toBeCloseTo(p * 100, 0);
    expect(slip.combinedFairOdds).toBeCloseTo(o, 1);
  });

  it("is deterministic for the same inputs", () => {
    expect(buildDailySlip(demo, NOW)).toEqual(buildDailySlip([...demo].reverse(), NOW));
    expect(buildWeeklySlip(demo, NOW)).toEqual(buildWeeklySlip([...demo].reverse(), NOW));
  });

  it("keeps the weekly slip conservative", () => {
    const slip = buildWeeklySlip(demo, NOW);
    expect(slip.key).toBe("2026-W51");
    expect(slip.legs.length).toBeGreaterThanOrEqual(3);
    expect(slip.legs.length).toBeLessThanOrEqual(6);
    for (const l of slip.legs) {
      expect(l.probability).toBeGreaterThanOrEqual(70);
      expect(l.confidence).toBeGreaterThanOrEqual(50);
    }
    expect(slip.risk.weakestLeg).toBeGreaterThanOrEqual(70);
  });

  it("returns an empty slip rather than forcing weak legs", () => {
    const coinFlips = demo.map((m) => ({ ...m, homeProbability: 36, drawProbability: 30, awayProbability: 34, confidence: 40, expectedGoals: 1.6 }));
    expect(buildWeeklySlip(coinFlips, NOW).legs).toHaveLength(0);
    expect(buildDailySlip([], NOW).legs).toHaveLength(0);
  });

  it("reports risk metrics", () => {
    const r = slipRisk(buildWeeklySlip(demo, NOW).legs);
    expect(r.expectedLosingLegs).toBeGreaterThan(0);
    expect(r.legStdDev).toBeGreaterThan(0);
    expect(["Low", "Medium", "High"]).toContain(r.variance);
    expect(slipRisk([]).variance).toBe("High");
  });

  it("formats a copyable slip with the disclaimer", () => {
    const text = formatSlipText(buildDailySlip(demo, NOW));
    expect(text).toMatch(/Daily Top-5 Slip/);
    expect(text).toMatch(/Combined: /);
    expect(text).toMatch(/not betting advice/);
    expect(text).toMatch(/18\+/);
  });
});

describe("cache keys", () => {
  it("computes ISO week keys across year boundaries", () => {
    expect(isoWeekKey(new Date("2026-12-17T10:00:00Z"))).toBe("2026-W51");
    expect(isoWeekKey(new Date("2027-01-01T10:00:00Z"))).toBe("2026-W53");
    expect(isoWeekKey(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");
  });

  it("expires daily slips at UTC midnight and weekly slips at the end of Sunday", () => {
    expect(secondsUntilDayEnd(new Date("2026-12-17T23:00:00Z"))).toBe(3600);
    expect(secondsUntilWeekEnd(new Date("2026-12-20T23:00:00Z"))).toBe(3600); // Sunday
    expect(secondsUntilWeekEnd(new Date("2026-12-14T00:00:00Z"))).toBe(7 * 86400); // Monday
  });
});
