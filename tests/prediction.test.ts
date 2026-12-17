import { describe, expect, it } from "vitest";
import { validateProbabilities, calculateExpectedValue, calculateKellyUnits } from "@/src/lib/analytics";
import { getDemoMatches, getDemoStandings } from "@/src/lib/demo-data";
import {
  fairOdds,
  outcomeProbabilities,
  parseForm,
  predictMatch,
  toWholePercentages,
} from "@/src/lib/prediction";
import type { TeamStrength } from "@/src/types/football";

const team = (over: Partial<TeamStrength> = {}): TeamStrength => ({
  position: 10, played: 16, ppg: 1.4, gfPerGame: 1.35, gaPerGame: 1.35, form: ["W", "D", "L", "W", "D"], ...over,
});

describe("toWholePercentages", () => {
  it("always sums to exactly 100", () => {
    for (const probs of [[1, 1, 1], [0.333, 0.333, 0.334], [0.9, 0.05, 0.05], [5, 3, 2]]) {
      expect(toWholePercentages(probs).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });
});

describe("outcomeProbabilities", () => {
  it("gives a home edge between equal teams", () => {
    const p = outcomeProbabilities(team(), team());
    expect(p.home).toBeGreaterThan(p.away);
    expect(validateProbabilities(p.home, p.draw, p.away)).toBe(true);
  });

  it("strongly favours a dominant side and still sums to 100 at the extremes", () => {
    const strong = team({ position: 1, ppg: 2.8, gfPerGame: 3.2, gaPerGame: 0.4, form: ["W", "W", "W", "W", "W"] });
    const weak = team({ position: 20, ppg: 0.3, gfPerGame: 0.5, gaPerGame: 2.8, form: ["L", "L", "L", "L", "L"] });
    const p = outcomeProbabilities(strong, weak);
    expect(p.home).toBeGreaterThan(80);
    expect(p.away).toBeGreaterThanOrEqual(3);
    expect(p.home + p.draw + p.away).toBe(100);
  });

  it("falls back to priors without data", () => {
    const p = outcomeProbabilities(undefined, team());
    expect(p.home + p.draw + p.away).toBe(100);
  });
});

describe("predictMatch", () => {
  it("lowers confidence and flags partial data when a table is missing", () => {
    const full = predictMatch("A", "B", team({ ppg: 2.2 }), team({ ppg: 1.0 }));
    const partial = predictMatch("A", "B", undefined, team());
    expect(partial.dataQuality).toBe("partial");
    expect(partial.confidence).toBeLessThan(full.confidence);
    expect(partial.category).toBe("avoid");
  });

  it("derives fair odds from the pick probability", () => {
    const p = predictMatch("A", "B", team({ ppg: 2.4, gfPerGame: 2.5, gaPerGame: 0.7 }), team({ ppg: 0.8 }));
    expect(p.fairOdds).toBeCloseTo(100 / p.pickProbability, 2);
    expect(p.keyFactors.length).toBeGreaterThan(3);
  });
});

describe("helpers", () => {
  it("parses football-data form strings", () => {
    expect(parseForm("W,D,L,W,W,L")).toEqual(["W", "D", "L", "W", "W"]);
    expect(parseForm(null)).toEqual([]);
  });

  it("computes EV and Kelly sensibly", () => {
    expect(calculateExpectedValue(50, 2.2)).toBe(10);
    expect(calculateKellyUnits(50, 1.9)).toBe(0);
    expect(calculateKellyUnits(60, 2.2)).toBeGreaterThan(0);
    expect(fairOdds(0)).toBe(0);
  });
});

describe("demo data", () => {
  it("produces valid, upcoming, sorted fixtures", () => {
    const now = new Date("2026-03-10T21:30:00Z");
    const matches = getDemoMatches(now);
    expect(matches.length).toBeGreaterThan(5);
    for (const m of matches) {
      expect(validateProbabilities(m.homeProbability, m.drawProbability, m.awayProbability)).toBe(true);
      expect(new Date(m.kickoff).getTime()).toBeGreaterThan(now.getTime());
    }
    const kicks = matches.map((m) => m.kickoff);
    expect([...kicks].sort()).toEqual(kicks);
  });

  it("builds consistent league tables", () => {
    const table = getDemoStandings("PL");
    expect(table).toHaveLength(10);
    for (const r of table) expect(r.won + r.draw + r.lost).toBe(r.playedGames);
    expect(getDemoStandings("XX")).toEqual([]);
  });
});
