import { describe, expect, it } from "vitest";
import {
  allocateCovers,
  analyzeJackpot,
  atLeast,
  classifyLeg,
  correctCountDistribution,
  formatJackpotTicket,
  impliedFromOdds,
  normalizeProbs,
  parseAnalyzeRequest,
  parseJackpotText,
  uncertainty,
  type JackpotLegInput,
  type Probs,
} from "@/src/lib/jackpot";

const leg = (home: number, draw: number, away: number, over: Partial<JackpotLegInput> = {}): JackpotLegInput => ({
  home: "Home",
  away: "Away",
  probs: { home, draw, away },
  source: "model",
  confidence: 70,
  ...over,
});

describe("probability inputs", () => {
  it("removes the bookmaker margin from 1X2 odds", () => {
    const p = impliedFromOdds([2.0, 3.4, 3.8])!;
    expect(p.home + p.draw + p.away).toBeCloseTo(1, 10);
    expect(p.home).toBeGreaterThan(p.away);
    expect(impliedFromOdds([1, 3, 3])).toBeNull();
    expect(impliedFromOdds([Number.NaN, 3, 3])).toBeNull();
  });

  it("normalises invalid splits", () => {
    expect(normalizeProbs({ home: 2, draw: 1, away: 1 })).toEqual({ home: 0.5, draw: 0.25, away: 0.25 });
    expect(normalizeProbs({ home: -1, draw: Number.NaN, away: 0 })).toEqual({ home: 0.45, draw: 0.27, away: 0.28 });
  });

  it("measures uncertainty between 0 and 1", () => {
    expect(uncertainty({ home: 1, draw: 0, away: 0 })).toBe(0);
    expect(uncertainty({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 })).toBeCloseTo(1, 10);
  });
});

describe("leg classification", () => {
  it("flags anchors, draws and upsets", () => {
    expect(classifyLeg(leg(0.72, 0.17, 0.11)).badges).toContain("ANCHOR");
    expect(classifyLeg(leg(0.72, 0.17, 0.11, { confidence: 30, source: "model" })).badges).not.toContain("ANCHOR");
    expect(classifyLeg(leg(0.36, 0.3, 0.34)).badges).toContain("DRAW WATCH");
    expect(classifyLeg(leg(0.48, 0.24, 0.28)).badges).toContain("UPSET ALERT");
    expect(classifyLeg(leg(0.48, 0.24, 0.28)).badges).not.toContain("ANCHOR");
  });

  it("raises an upset alert when the market disagrees with the model", () => {
    const l = leg(0.5, 0.25, 0.25, { source: "blend", marketProbs: { home: 0.3, draw: 0.25, away: 0.45 } });
    expect(classifyLeg(l).badges).toContain("UPSET ALERT");
  });

  it("warns about prior-only legs", () => {
    expect(classifyLeg(leg(0.45, 0.27, 0.28, { source: "prior", confidence: 20 })).reasons.join(" ")).toMatch(/priors/);
  });
});

describe("cover allocation", () => {
  const brute = (probs: Probs[], D: number, T: number) => {
    // Exhaustive search over {1,2,3}^n for small n.
    let best = -1;
    const n = probs.length;
    const total = 3 ** n;
    for (let code = 0; code < total; code++) {
      let c = code;
      let d = 0;
      let t = 0;
      let p = 1;
      for (let i = 0; i < n; i++) {
        const cover = (c % 3) + 1;
        c = Math.floor(c / 3);
        const s = [probs[i].home, probs[i].draw, probs[i].away].sort((a, b) => b - a);
        if (cover === 2) d++;
        if (cover === 3) t++;
        p *= cover === 1 ? s[0] : cover === 2 ? s[0] + s[1] : 1;
      }
      if (d <= D && t <= T) best = Math.max(best, p);
    }
    return best;
  };

  it("matches an exhaustive search", () => {
    const probs: Probs[] = [
      { home: 0.7, draw: 0.2, away: 0.1 },
      { home: 0.38, draw: 0.3, away: 0.32 },
      { home: 0.5, draw: 0.25, away: 0.25 },
      { home: 0.2, draw: 0.25, away: 0.55 },
      { home: 0.45, draw: 0.28, away: 0.27 },
      { home: 0.62, draw: 0.22, away: 0.16 },
    ];
    for (const [D, T] of [[0, 0], [1, 0], [2, 1], [3, 0], [0, 2], [6, 6]]) {
      const covers = allocateCovers(probs, D, T);
      const p = covers.reduce<number>((acc, c, i) => {
        const s = [probs[i].home, probs[i].draw, probs[i].away].sort((a, b) => b - a);
        return acc * (c === 1 ? s[0] : c === 2 ? s[0] + s[1] : 1);
      }, 1);
      expect(p).toBeCloseTo(brute(probs, D, T), 10);
      expect(covers.filter((c) => c === 2).length).toBeLessThanOrEqual(D);
      expect(covers.filter((c) => c === 3).length).toBeLessThanOrEqual(T);
    }
  });

  it("spends covers on the most uncertain legs, not the anchors", () => {
    const covers = allocateCovers(
      [
        { home: 0.8, draw: 0.12, away: 0.08 },
        { home: 0.36, draw: 0.32, away: 0.32 },
        { home: 0.75, draw: 0.15, away: 0.1 },
      ],
      1,
      0
    );
    expect(covers).toEqual([1, 2, 1]);
  });
});

describe("correct-count distribution", () => {
  it("is a valid Poisson-binomial distribution", () => {
    const dist = correctCountDistribution([0.5, 0.5]);
    expect(dist).toEqual([0.25, 0.5, 0.25]);
    expect(atLeast(dist, 1)).toBeCloseTo(0.75);
    const big = correctCountDistribution(Array(15).fill(0.6));
    expect(big.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});

describe("full analysis", () => {
  const slate: JackpotLegInput[] = [
    leg(0.72, 0.17, 0.11),
    leg(0.36, 0.31, 0.33),
    leg(0.48, 0.24, 0.28),
    leg(0.25, 0.25, 0.5),
    leg(0.66, 0.2, 0.14),
    ...Array.from({ length: 8 }, () => leg(0.55, 0.25, 0.2)),
  ];

  it("analyses a 13-leg slate holistically", () => {
    const a = analyzeJackpot(slate, { maxDoubles: 3, maxTriples: 0 });
    const s = a.summary;
    expect(s.legs).toBe(13);
    expect(s.doublesUsed).toBe(3);
    expect(s.combinations).toBe(8);
    expect(s.ticketProbability).toBeGreaterThan(s.singleLineProbability);
    expect(s.atLeast.map((x) => x.correct)).toEqual([13, 12, 11, 10]);
    expect(s.atLeast[0].probability).toBeCloseTo(s.ticketProbability, 10);
    for (let i = 1; i < s.atLeast.length; i++) expect(s.atLeast[i].probability).toBeGreaterThan(s.atLeast[i - 1].probability);
    // Covered legs carry the badge and two outcomes; anchors stay single picks.
    for (const l of a.legs) {
      if (l.selection.length === 2) expect(l.badges).toContain("DOUBLE CHANCE COVER");
      if (l.badges.includes("ANCHOR")) expect(l.selection).toHaveLength(1);
    }
    expect(a.legs[0].badges).toContain("ANCHOR");
    expect(a.legs[1].selection).toHaveLength(2); // the 36/31/33 leg deserves cover
  });

  it("supports full covers and a zero budget", () => {
    const full = analyzeJackpot(slate, { maxDoubles: 0, maxTriples: 1 });
    expect(full.summary.triplesUsed).toBe(1);
    expect(full.legs.find((l) => l.selection.length === 3)?.badges).toContain("FULL COVER");
    const none = analyzeJackpot(slate, { maxDoubles: 0, maxTriples: 0 });
    expect(none.summary.combinations).toBe(1);
    expect(none.summary.ticketProbability).toBeCloseTo(none.summary.singleLineProbability, 12);
  });

  it("exports a ticket summary with the disclaimer", () => {
    const text = formatJackpotTicket("SportPesa Mega Jackpot", analyzeJackpot(slate, { maxDoubles: 2, maxTriples: 0 }));
    expect(text).toMatch(/SportPesa Mega Jackpot analysis \(13 legs, 4 combinations\)/);
    expect(text.split("\n").filter((l) => /→/.test(l))).toHaveLength(13);
    expect(text).toMatch(/not betting advice/);
  });
});

describe("input parsing and validation", () => {
  it("parses common pasted formats", () => {
    const { fixtures, errors } = parseJackpotText(
      "1. Arsenal vs Chelsea\n2) Inter - Milan 1.95 3,40 4.10\n\n#3 Lyon v Nice\nReal Madrid\tBarcelona\nSaint-Étienne – Nantes\nnonsense line"
    );
    expect(fixtures).toEqual([
      { home: "Arsenal", away: "Chelsea" },
      { home: "Inter", away: "Milan", odds: [1.95, 3.4, 4.1] },
      { home: "Lyon", away: "Nice" },
      { home: "Real Madrid", away: "Barcelona" },
      { home: "Saint-Étienne", away: "Nantes" },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Line 6/);
  });

  it("caps the number of legs", () => {
    const text = Array.from({ length: 25 }, (_, i) => `Team ${i}a vs Team ${i}b`).join("\n");
    const { fixtures, errors } = parseJackpotText(text);
    expect(fixtures).toHaveLength(20);
    expect(errors).toEqual(["Only the first 20 fixtures are analysed."]);
  });

  it("validates analyze requests strictly", () => {
    const ok = parseAnalyzeRequest({ operator: "Betika Grand Jackpot", fixtures: [{ home: "A", away: "B", odds: [2, 3, 4] }], doubles: 2 });
    expect(ok).toMatchObject({ ok: true, value: { operator: "Betika Grand Jackpot", maxDoubles: 2, maxTriples: 0, demo: false } });
    expect(parseAnalyzeRequest({ fixtures: [{ home: "A", away: "B" }] })).toMatchObject({ ok: true, value: { operator: "Custom jackpot" } });

    const bad: unknown[] = [
      null,
      [],
      { fixtures: [] },
      { fixtures: Array(21).fill({ home: "A", away: "B" }) },
      { fixtures: [{ home: "A", away: "B" }], extra: 1 },
      { fixtures: [{ home: "A", away: "B", injected: true }] },
      { fixtures: [{ home: "", away: "B" }] },
      { fixtures: [{ home: "x".repeat(61), away: "B" }] },
      { fixtures: [{ home: "A", away: "B", odds: [1, 2, 3] }] },
      { fixtures: [{ home: "A", away: "B", odds: [2, 3] }] },
      { fixtures: [{ home: "A", away: "B" }], doubles: 11 },
      { fixtures: [{ home: "A", away: "B" }], triples: 1.5 },
      { fixtures: [{ home: "A", away: "B" }], demo: "yes" },
      { operator: "y".repeat(61), fixtures: [{ home: "A", away: "B" }] },
    ];
    for (const b of bad) expect(parseAnalyzeRequest(b).ok).toBe(false);
  });

  it("strips control characters from names", () => {
    const r = parseAnalyzeRequest({ fixtures: [{ home: "Ars\u0000enal\u202e", away: "Chel\nsea" }] });
    expect(r).toMatchObject({ ok: true, value: { fixtures: [{ home: "Ars enal", away: "Chel sea" }] } });
  });
});
