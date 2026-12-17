import type { FootballMatch, MatchCategory } from "../types/football";

/** Expected value (%) of a bet given the model probability and the bookmaker's decimal odds. */
export function calculateExpectedValue(probabilityPercent: number, decimalOdds: number): number {
  if (!(decimalOdds > 1) || !Number.isFinite(probabilityPercent)) return 0;
  const prob = probabilityPercent / 100;
  return Number(((prob * decimalOdds - 1) * 100).toFixed(1));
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
