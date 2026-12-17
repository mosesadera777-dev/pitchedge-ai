import { describe, expect, it } from "vitest";
import { computeTrackRecord, netUnitsFor, normalizeRow, parseNewPrediction } from "@/src/lib/track-record";
import type { SavedPrediction } from "@/src/types/football";

const row = (over: Partial<SavedPrediction>): SavedPrediction => ({
  id: 1, match_id: null, match_label: "A vs B", league: "PL", tier: "Strong signal",
  ai_assessment: "A to win", odds: 2, stake_units: 1, confidence: 70, result: "PENDING",
  net_units: 0, kickoff: null, created_at: "2026-01-01T00:00:00Z", ...over,
});

describe("netUnitsFor", () => {
  it("handles each result", () => {
    expect(netUnitsFor("WON", 2.5, 2)).toBe(3);
    expect(netUnitsFor("LOST", 2.5, 2)).toBe(-2);
    expect(netUnitsFor("VOID", 2.5, 2)).toBe(0);
  });
});

describe("computeTrackRecord", () => {
  it("returns empty-state stats with no rows", () => {
    const s = computeTrackRecord([]);
    expect(s.hitRate).toBeNull();
    expect(s.roi).toBeNull();
    expect(s.cumulative).toEqual([]);
  });

  it("computes hit rate, ROI and a cumulative curve, ignoring void and pending", () => {
    const s = computeTrackRecord([
      row({ id: 1, result: "WON", net_units: 1, created_at: "2026-01-01T00:00:00Z" }),
      row({ id: 2, result: "LOST", net_units: -1, created_at: "2026-01-02T00:00:00Z" }),
      row({ id: 3, result: "WON", net_units: 1, created_at: "2026-01-03T00:00:00Z" }),
      row({ id: 4, result: "VOID" }),
      row({ id: 5 }),
    ]);
    expect(s.hitRate).toBe(66.7);
    expect(s.netUnits).toBe(1);
    expect(s.roi).toBe(33.3);
    expect(s.pending).toBe(1);
    expect(s.cumulative.map((c) => c.net)).toEqual([1, 0, 1]);
  });
});

describe("parseNewPrediction", () => {
  it("rejects bad input", () => {
    const r = parseNewPrediction({ match_label: "", odds: "abc", confidence: 500 });
    expect(r.ok).toBe(false);
  });

  it("accepts a valid body", () => {
    const r = parseNewPrediction({
      match_id: "fd-1", match_label: "A vs B", league: "PL", tier: "Lean",
      ai_assessment: "A to win", odds: 1.85, stake_units: 1, confidence: 66, kickoff: "2026-01-01T15:00:00Z",
    });
    expect(r.ok).toBe(true);
  });
});

describe("normalizeRow", () => {
  it("coerces NUMERIC strings and unknown results", () => {
    const r = normalizeRow({ id: "3", odds: "1.90", net_units: "-1.00", result: "weird", created_at: new Date(0) });
    expect(r.odds).toBe(1.9);
    expect(r.net_units).toBe(-1);
    expect(r.result).toBe("PENDING");
  });
});
