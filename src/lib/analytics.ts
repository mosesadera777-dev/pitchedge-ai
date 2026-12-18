import type { FootballMatch, MatchCategory } from "../types/football";

/** Expected value (%) of a bet given the model probability and the bookmaker's decimal odds. */
export function calculateExpectedValue(probabilityPercent: number, decimalOdds: number): number {
  if (!(decimalOdds > 1) || !Number.isFinite(probabilityPercent)) return 0;
  const prob = probabilityPercent / 100;
  return Number(((prob * decimalOdds - 1) * 100).toFixed(1));
}

/** Parses user-typed decimal odds ("2.15" or "2,15"). Returns null outside 1.01–1000. */
export function parseDecimalOdds(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(t)) return null;
  const odds = Number(t);
  return odds >= 1.01 && odds <= 1000 ? odds : null;
}

/** Bookmaker-implied probability (%) of decimal odds, one decimal place. Includes the bookmaker's margin. */
export function impliedProbability(decimalOdds: number): number {
  if (!(decimalOdds > 1)) return 0;
  return Number((100 / decimalOdds).toFixed(1));
}

export type EvVerdict = "+EV" | "-EV" | "Break-even";

export interface EvEdge {
  /** What the bookmaker's price implies, % (with margin). */
  impliedProbability: number;
  /** PitchEdge AI's calibrated probability for the same outcome, %. */
  modelProbability: number;
  /** Model minus implied probability, percentage points. */
  edge: number;
  /** Expected return per unit staked, %. */
  expectedValue: number;
  verdict: EvVerdict;
  /** Odds at which this outcome would be exactly break-even for the model. */
  fairOdds: number;
}

/** Compares a bookmaker's decimal odds with the model probability for the same outcome. */
export function evEdge(modelProbabilityPercent: number, decimalOdds: number): EvEdge | null {
  if (!(decimalOdds > 1) || !(modelProbabilityPercent > 0) || modelProbabilityPercent > 100) return null;
  const implied = impliedProbability(decimalOdds);
  const ev = calculateExpectedValue(modelProbabilityPercent, decimalOdds);
  return {
    impliedProbability: implied,
    modelProbability: Number(modelProbabilityPercent.toFixed(1)),
    edge: Number((modelProbabilityPercent - 100 / decimalOdds).toFixed(1)),
    expectedValue: ev,
    verdict: ev > 0 ? "+EV" : ev < 0 ? "-EV" : "Break-even",
    fairOdds: Number((100 / modelProbabilityPercent).toFixed(2)),
  };
}

/**
 * Quarter-Kelly stake in units of a 100-unit bankroll, capped at 5u.
 * Returns 0 whenever the odds offer no edge over the model probability.
 */
export function calculateKellyUnits(probabilityPercent: number, decimalOdds: number): number {
  const p = probabilityPercent / 100;
  const b = decimalOdds - 1;
  if (!(b > 0) || !(p > 0)) return 0;
  const fullKelly = (b * p - (1 - p)) / b;
  const quarterKellyUnits = Math.round(fullKelly * 0.25 * 100);
  return Math.max(0, Math.min(5, quarterKellyUnits));
}

export function validateProbabilities(home: number, draw: number, away: number): boolean {
  const values = [home, draw, away];
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) return false;
  return Math.abs(home + draw + away - 100) < 0.01;
}

export function getMatchCounts(matches: FootballMatch[]): Record<MatchCategory | "total", number> {
  return {
    total: matches.length,
    safe: matches.filter((m) => m.category === "safe").length,
    value: matches.filter((m) => m.category === "value").length,
    risky: matches.filter((m) => m.category === "risky").length,
    avoid: matches.filter((m) => m.category === "avoid").length,
  };
}
