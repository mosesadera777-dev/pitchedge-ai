import { describe, expect, it } from "vitest";
import { calculateExpectedValue, evEdge, impliedProbability, parseDecimalOdds } from "@/src/lib/analytics";
import {
  fixtureVerdict,
  footballDataId,
  gradeMarket,
  gradeSlipLegs,
  hitLabel,
  parsePickText,
  slipMarketToMarket,
  splitMatchLabel,
  summarizeArchive,
  tallyLegs,
  type ArchivedSlip,
  type FinalScore,
  type Market,
} from "@/src/lib/settlement";
import type { SlipLeg } from "@/src/lib/slips";

const s = (home: number, away: number): FinalScore => ({ home, away });

describe("gradeMarket — 1X2", () => {
  it("grades home, draw and away picks", () => {
    const home: Market = { kind: "1X2", pick: "HOME" };
    const draw: Market = { kind: "1X2", pick: "DRAW" };
    const away: Market = { kind: "1X2", pick: "AWAY" };
    expect(gradeMarket(home, s(2, 1))).toBe("WON");
    expect(gradeMarket(home, s(1, 1))).toBe("LOST");
    expect(gradeMarket(home, s(0, 3))).toBe("LOST");
    expect(gradeMarket(draw, s(0, 0))).toBe("WON");
    expect(gradeMarket(draw, s(1, 0))).toBe("LOST");
    expect(gradeMarket(away, s(0, 1))).toBe("WON");
    expect(gradeMarket(away, s(2, 2))).toBe("LOST");
  });
});

describe("gradeMarket — Double Chance and Draw No Bet", () => {
  it("covers two of three outcomes", () => {
    const dc1x: Market = { kind: "DOUBLE_CHANCE", pick: "1X" };
    const dcx2: Market = { kind: "DOUBLE_CHANCE", pick: "X2" };
    const dc12: Market = { kind: "DOUBLE_CHANCE", pick: "12" };
    expect(gradeMarket(dc1x, s(1, 0))).toBe("WON");
    expect(gradeMarket(dc1x, s(1, 1))).toBe("WON");
    expect(gradeMarket(dc1x, s(0, 1))).toBe("LOST");
    expect(gradeMarket(dcx2, s(2, 2))).toBe("WON");
    expect(gradeMarket(dcx2, s(0, 2))).toBe("WON");
    expect(gradeMarket(dcx2, s(3, 2))).toBe("LOST");
    expect(gradeMarket(dc12, s(1, 1))).toBe("LOST");
    expect(gradeMarket(dc12, s(0, 1))).toBe("WON");
  });

  it("refunds Draw No Bet on a draw", () => {
    const dnb: Market = { kind: "DRAW_NO_BET", pick: "HOME" };
    expect(gradeMarket(dnb, s(2, 0))).toBe("WON");
    expect(gradeMarket(dnb, s(1, 1))).toBe("VOID");
    expect(gradeMarket(dnb, s(0, 1))).toBe("LOST");
  });
});

describe("gradeMarket — Over/Under and BTTS", () => {
  it("grades half lines and pushes whole lines", () => {
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "OVER", line: 2.5 }, s(2, 1))).toBe("WON");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "OVER", line: 2.5 }, s(1, 1))).toBe("LOST");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "UNDER", line: 3.5 }, s(2, 1))).toBe("WON");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "UNDER", line: 3.5 }, s(3, 1))).toBe("LOST");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "OVER", line: 1.5 }, s(0, 0))).toBe("LOST");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "OVER", line: 2 }, s(1, 1))).toBe("VOID");
    expect(gradeMarket({ kind: "TOTAL_GOALS", side: "UNDER", line: 2 }, s(1, 0))).toBe("WON");
  });

  it("grades both teams to score yes / no", () => {
    expect(gradeMarket({ kind: "BTTS", yes: true }, s(1, 1))).toBe("WON");
    expect(gradeMarket({ kind: "BTTS", yes: true }, s(2, 0))).toBe("LOST");
    expect(gradeMarket({ kind: "BTTS", yes: false }, s(0, 0))).toBe("WON");
    expect(gradeMarket({ kind: "BTTS", yes: false }, s(3, 1))).toBe("LOST");
  });

  it("maps every slip market code", () => {
    expect(gradeMarket(slipMarketToMarket("DC_1X"), s(0, 0))).toBe("WON");
    expect(gradeMarket(slipMarketToMarket("DNB_AWAY"), s(0, 0))).toBe("VOID");
    expect(gradeMarket(slipMarketToMarket("OVER_1_5"), s(1, 1))).toBe("WON");
    expect(gradeMarket(slipMarketToMarket("UNDER_3_5"), s(2, 2))).toBe("LOST");
    expect(gradeMarket(slipMarketToMarket("AWAY"), s(1, 2))).toBe("WON");
  });
});

describe("parsePickText", () => {
  const parse = (pick: string, home = "Arsenal", away = "Chelsea") => parsePickText(pick, home, away);

  it("parses the model's own pick wording", () => {
    expect(parse("Arsenal to win")).toEqual({ kind: "1X2", pick: "HOME" });
    expect(parse("Chelsea to win")).toEqual({ kind: "1X2", pick: "AWAY" });
    expect(parse("Arsenal win or draw")).toEqual({ kind: "DOUBLE_CHANCE", pick: "1X" });
    expect(parse("Chelsea win or draw")).toEqual({ kind: "DOUBLE_CHANCE", pick: "X2" });
  });

  it("parses common market wording", () => {
    expect(parse("Draw")).toEqual({ kind: "1X2", pick: "DRAW" });
    expect(parse("Double chance X2")).toEqual({ kind: "DOUBLE_CHANCE", pick: "X2" });
    expect(parse("Double chance 12")).toEqual({ kind: "DOUBLE_CHANCE", pick: "12" });
    expect(parse("Draw no bet: Chelsea")).toEqual({ kind: "DRAW_NO_BET", pick: "AWAY" });
    expect(parse("Over 2.5 goals")).toEqual({ kind: "TOTAL_GOALS", side: "OVER", line: 2.5 });
    expect(parse("Under 3.5")).toEqual({ kind: "TOTAL_GOALS", side: "UNDER", line: 3.5 });
    expect(parse("O1.5")).toEqual({ kind: "TOTAL_GOALS", side: "OVER", line: 1.5 });
    expect(parse("BTTS: Yes")).toEqual({ kind: "BTTS", yes: true });
    expect(parse("Both teams to score - No")).toEqual({ kind: "BTTS", yes: false });
  });

  it("handles accents and overlapping names", () => {
    expect(parsePickText("Atlético to win", "Atlético", "Real Madrid")).toEqual({ kind: "1X2", pick: "HOME" });
    expect(parsePickText("Man City to win", "City", "Man City")).toEqual({ kind: "1X2", pick: "AWAY" });
  });

  it("refuses to guess on ambiguous or unsupported wording", () => {
    expect(parse("Something exotic")).toBeNull();
    expect(parse("Liverpool to win")).toBeNull();
    expect(parse("Over 2.25 goals")).toBeNull();
    expect(parse("")).toBeNull();
    expect(parsePickText("England U21 to win", "England U21", "Spain U21")).toEqual({ kind: "1X2", pick: "HOME" });
  });

  it("splits stored match labels", () => {
    expect(splitMatchLabel("Arsenal vs Chelsea")).toEqual({ home: "Arsenal", away: "Chelsea" });
    expect(splitMatchLabel("Arsenal")).toBeNull();
  });

  it("only accepts live football-data ids", () => {
    expect(footballDataId("fd-12345")).toBe(12345);
    expect(footballDataId("demo-3")).toBeNull();
    expect(footballDataId("fd-12; DROP")).toBeNull();
    expect(footballDataId(null)).toBeNull();
  });
});

describe("fixtureVerdict", () => {
  const now = new Date("2026-12-18T12:00:00Z");

  it("uses the full-time score for finished matches", () => {
    expect(fixtureVerdict({ status: "FINISHED", score: { fullTime: { home: 2, away: 1 } } }, null, now)).toEqual({
      state: "final",
      score: s(2, 1),
    });
  });

  it("grades on the 90-minute score when a match went to extra time", () => {
    const v = fixtureVerdict(
      { status: "FINISHED", score: { duration: "EXTRA_TIME", fullTime: { home: 2, away: 1 }, regularTime: { home: 1, away: 1 } } },
      null,
      now
    );
    expect(v).toEqual({ state: "final", score: s(1, 1) });
  });

  it("voids cancelled matches and long-postponed ones", () => {
    expect(fixtureVerdict({ status: "CANCELLED" }, null, now).state).toBe("void");
    expect(fixtureVerdict({ status: "POSTPONED" }, "2026-12-15T15:00:00Z", now).state).toBe("void");
    expect(fixtureVerdict({ status: "POSTPONED" }, "2026-12-17T15:00:00Z", now).state).toBe("pending");
    // Rescheduled far from the original date under the same id.
    expect(fixtureVerdict({ status: "TIMED", utcDate: "2027-01-20T15:00:00Z" }, "2026-12-10T15:00:00Z", now).state).toBe("void");
  });

  it("keeps unfinished or score-less matches pending", () => {
    expect(fixtureVerdict({ status: "IN_PLAY" }, "2026-12-18T11:00:00Z", now).state).toBe("pending");
    expect(fixtureVerdict({ status: "FINISHED", score: { fullTime: { home: null, away: null } } }, null, now).state).toBe("pending");
  });
});

describe("slip leg grading", () => {
  const leg = (matchId: string, market: SlipLeg["market"], kickoff = "2026-12-17T15:00:00Z"): SlipLeg => ({
    matchId, homeTeam: "A", awayTeam: "B", league: "L", leagueCode: "PL", kickoff, market,
    marketLabel: market, probability: 80, fairOdds: 1.25, confidence: 70, confidenceBadge: "High", reasoning: [],
  });
  const now = new Date("2026-12-18T12:00:00Z");

  it("grades finished legs, keeps others pending and preserves prior grades", () => {
    const legs = [leg("fd-1", "HOME"), leg("fd-2", "OVER_1_5"), leg("fd-3", "DNB_AWAY"), leg("fd-4", "DC_X2", "2026-12-19T15:00:00Z")];
    const fixtures = new Map([
      [1, { status: "FINISHED", score: { fullTime: { home: 2, away: 0 } } }],
      [2, { status: "FINISHED", score: { fullTime: { home: 0, away: 1 } } }],
      [3, { status: "FINISHED", score: { fullTime: { home: 1, away: 1 } } }],
    ]);
    const grades = gradeSlipLegs(legs, [], fixtures, now);
    expect(grades.map((g) => g.result)).toEqual(["WON", "LOST", "VOID", "PENDING"]);
    expect(grades[0].finalScore).toEqual(s(2, 0));

    const again = gradeSlipLegs(legs, grades, new Map(), now);
    expect(again.map((g) => g.result)).toEqual(["WON", "LOST", "VOID", "PENDING"]);
  });

  it("voids a leg with no published result a week after kick-off", () => {
    const old = gradeSlipLegs([leg("fd-9", "HOME", "2026-12-01T15:00:00Z")], [], new Map(), now);
    expect(old[0].result).toBe("VOID");
  });

  it("tallies slips and labels hit counts", () => {
    const t = tallyLegs([{ result: "WON" }, { result: "WON" }, { result: "WON" }, { result: "WON" }, { result: "LOST" }]);
    expect(t).toMatchObject({ total: 5, won: 4, lost: 1, status: "LOST" });
    expect(hitLabel(t)).toBe("4/5 legs hit");

    const v = tallyLegs([{ result: "WON" }, { result: "VOID" }, { result: "WON" }]);
    expect(v.status).toBe("WON");
    expect(hitLabel(v)).toBe("2/2 legs hit · 1 void");

    expect(tallyLegs([{ result: "WON" }, { result: "PENDING" }]).status).toBe("PENDING");
    expect(tallyLegs([{ result: "VOID" }]).status).toBe("VOID");
  });

  it("summarizes the archive", () => {
    const mk = (won: number, lost: number, pending = 0): ArchivedSlip =>
      ({ tally: tallyLegs([
        ...Array.from({ length: won }, () => ({ result: "WON" as const })),
        ...Array.from({ length: lost }, () => ({ result: "LOST" as const })),
        ...Array.from({ length: pending }, () => ({ result: "PENDING" as const })),
      ]) }) as ArchivedSlip;
    const summary = summarizeArchive([mk(5, 0), mk(4, 1), mk(2, 0, 3)]);
    expect(summary).toEqual({ slips: 3, settledSlips: 2, slipsWon: 1, legsWon: 11, legsGraded: 12, legHitRate: 91.7 });
    expect(summarizeArchive([]).legHitRate).toBeNull();
  });
});

describe("+EV edge", () => {
  it("parses decimal odds strictly", () => {
    expect(parseDecimalOdds("2.15")).toBe(2.15);
    expect(parseDecimalOdds(" 2,15 ")).toBe(2.15);
    expect(parseDecimalOdds("1")).toBeNull();
    expect(parseDecimalOdds("abc")).toBeNull();
    expect(parseDecimalOdds("2.1.5")).toBeNull();
    expect(parseDecimalOdds("-3")).toBeNull();
    expect(parseDecimalOdds("5000")).toBeNull();
  });

  it("computes implied probability and EV", () => {
    expect(impliedProbability(2)).toBe(50);
    expect(impliedProbability(2.15)).toBe(46.5);
    expect(calculateExpectedValue(50, 2.15)).toBe(7.5);
    expect(calculateExpectedValue(40, 2)).toBe(-20);
  });

  it("returns a +EV verdict when the price beats the model's fair odds", () => {
    const e = evEdge(50, 2.15)!;
    expect(e).toEqual({
      impliedProbability: 46.5,
      modelProbability: 50,
      edge: 3.5,
      expectedValue: 7.5,
      verdict: "+EV",
      fairOdds: 2,
    });
  });

  it("returns -EV and break-even verdicts", () => {
    expect(evEdge(40, 2)!.verdict).toBe("-EV");
    expect(evEdge(40, 2)!.edge).toBe(-10);
    expect(evEdge(50, 2)!.verdict).toBe("Break-even");
  });

  it("rejects impossible inputs", () => {
    expect(evEdge(50, 1)).toBeNull();
    expect(evEdge(0, 2)).toBeNull();
    expect(evEdge(120, 2)).toBeNull();
  });
});
