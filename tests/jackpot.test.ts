import { describe, expect, it } from "vitest";
import {
  analyzeJackpot,
  atLeast,
  classifyLeg,
  correctCountDistribution,
  formatJackpotTicket,
  impliedFromOdds,
  normalizeProbs,
  parseAnalyzeRequest,
  parseJackpotText,
  pickOutcome,
  pickReasons,
  uncertainty,
  type JackpotLegInput,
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
    expect(normalizeProbs({ home: -1, draw: Number.NaN, away: 0 })).toEqual({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 });
  });

  it("measures uncertainty between 0 and 1", () => {
    expect(uncertainty({ home: 1, draw: 0, away: 0 })).toBe(0);
    expect(uncertainty({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 })).toBeCloseTo(1, 10);
  });
});

describe("leg classification", () => {
  it("flags anchors, draws, upsets and low data", () => {
    expect(classifyLeg(leg(0.72, 0.17, 0.11))).toContain("ANCHOR");
    expect(classifyLeg(leg(0.72, 0.17, 0.11, { confidence: 30 }))).not.toContain("ANCHOR");
    expect(classifyLeg(leg(0.72, 0.17, 0.11, { confidence: 30 }))).toContain("LOW DATA");
    expect(classifyLeg(leg(0.36, 0.3, 0.34))).toContain("DRAW WATCH");
    expect(classifyLeg(leg(0.46, 0.24, 0.3))).toContain("UPSET ALERT");
    expect(classifyLeg(leg(0.5, 0.25, 0.25, { source: "partial" }))).toContain("LOW DATA");
    expect(classifyLeg(leg(0.45, 0.24, 0.31, { source: "none", confidence: 5 }))).toEqual(["LOW DATA"]);
  });

  it("raises an upset alert when the market disagrees with the model", () => {
    const l = leg(0.5, 0.25, 0.25, { source: "blend", marketProbs: { home: 0.3, draw: 0.25, away: 0.45 } });
    expect(classifyLeg(l)).toContain("UPSET ALERT");
  });
});

describe("single-outcome picks", () => {
  it("always commits to exactly one outcome: the most likely", () => {
    expect(pickOutcome({ home: 0.5, draw: 0.3, away: 0.2 })).toBe("1");
    expect(pickOutcome({ home: 0.3, draw: 0.38, away: 0.32 })).toBe("X");
    expect(pickOutcome({ home: 0.2, draw: 0.25, away: 0.55 })).toBe("2");
    expect(pickOutcome({ home: 0.4, draw: 0.2, away: 0.4 })).toBe("1"); // ties break 1 → X → 2
  });

  it("explains why the pick beats the other two, citing evidence for it", () => {
    const l = leg(0.52, 0.27, 0.21, {
      home: "Gent",
      away: "Mechelen",
      evidence: [
        { favours: "away", text: "irrelevant away evidence", weight: 0.9 },
        { favours: "home", text: "Venue split: Gent 7W-1D-0L at home vs Mechelen 1W-2D-5L away", weight: 0.7 },
        { favours: "home", text: "weaker home evidence", weight: 0.2 },
      ],
    });
    const reasons = pickReasons(l, "1");
    expect(reasons).toHaveLength(2);
    expect(reasons[0]).toMatch(/Venue split/);
    expect(reasons[1]).toMatch(/52% for Gent vs 27% draw and 21% Mechelen — 25 pts clear/);
  });

  it("gives a draw-specific reason when the draw is picked", () => {
    const reasons = pickReasons(leg(0.32, 0.36, 0.32), "X");
    expect(reasons[0]).toMatch(/Evenly matched/);
    expect(reasons.length).toBeLessThanOrEqual(2);
  });

  it("is upfront when no data was found", () => {
    const reasons = pickReasons(leg(0.44, 0.28, 0.28, { source: "none", confidence: 5, dataGaps: ["\"X FC\" wasn't found"] }), "1");
    expect(reasons[0]).toMatch(/Not priced: no team data and no live odds found/);
    expect(reasons[1]).toMatch(/wasn't found/);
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
    leg(0.33, 0.35, 0.32),
    leg(0.48, 0.24, 0.28),
    leg(0.25, 0.25, 0.5),
    leg(0.66, 0.2, 0.14),
    ...Array.from({ length: 8 }, () => leg(0.55, 0.25, 0.2)),
  ];

  it("gives every leg a single pick and reports the ticket distribution", () => {
    const a = analyzeJackpot(slate);
    const s = a.summary;
    expect(s.legs).toBe(13);
    expect(a.legs.map((l) => l.pick).slice(0, 4)).toEqual(["1", "X", "1", "2"]);
    expect(a.legs[1].pickLabel).toBe("Draw");
    expect(a.legs[3].pickLabel).toBe("Away");
    expect(s.picks).toEqual({ home: 11, draw: 1, away: 1 });
    for (const l of a.legs) {
      expect(["1", "X", "2"]).toContain(l.pick);
      expect(l.reasons.length).toBeGreaterThanOrEqual(1);
      expect(l.reasons.length).toBeLessThanOrEqual(2);
      expect(l.confidence).toBeGreaterThanOrEqual(1);
      expect(l.confidence).toBeLessThanOrEqual(100);
    }
    const product = a.legs.reduce((p, l) => p * l.pickProbability, 1);
    expect(s.ticketProbability).toBeCloseTo(product, 12);
    expect(s.atLeast.map((x) => x.correct)).toEqual([13, 12, 11, 10]);
    expect(s.atLeast[0].probability).toBeCloseTo(s.ticketProbability, 10);
    for (let i = 1; i < s.atLeast.length; i++) expect(s.atLeast[i].probability).toBeGreaterThan(s.atLeast[i - 1].probability);
    expect(a.legs[0].badges).toContain("ANCHOR");
  });

  it("never emits double-chance selections", () => {
    const text = JSON.stringify(analyzeJackpot(slate));
    expect(text).not.toMatch(/"1X"|"X2"|"12"|DOUBLE CHANCE|FULL COVER|selectionLabel/);
  });

  it("exports a single-line ticket with reasons and the disclaimer", () => {
    const text = formatJackpotTicket("SportPesa Mega Jackpot", analyzeJackpot(slate));
    expect(text).toMatch(/SportPesa Mega Jackpot picks \(13 legs, single line\)/);
    const pickLines = text.split("\n").filter((l) => /→/.test(l));
    expect(pickLines).toHaveLength(13);
    expect(pickLines[0]).toMatch(/→ 1 \(Home\)  1 72% \| X 17% \| 2 11% · confidence 70/);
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
    // Legacy cover fields from cached clients are accepted but ignored.
    const ok = parseAnalyzeRequest({ operator: "Betika Grand Jackpot", fixtures: [{ home: "A", away: "B", odds: [2, 3, 4] }], doubles: 2 });
    expect(ok).toEqual({ ok: true, value: { operator: "Betika Grand Jackpot", fixtures: [{ home: "A", away: "B", odds: [2, 3, 4] }], demo: false } });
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
