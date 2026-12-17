import { FootballMatch, MatchCategory } from "../types/football";

export function calculateExpectedValue(probabilityPercent: number, decimalOdds: number): number {
  const prob = probabilityPercent / 100;
  const ev = (prob * decimalOdds - 1) * 100;
  return Number(ev.toFixed(1));
}

export function calculateKellyUnits(probabilityPercent: number, decimalOdds: number): number {
  const p = probabilityPercent / 100;
  const b = decimalOdds - 1;
  if (b <= 0) return 0;

  // Quarter-Kelly formula for safe bankroll protection (out of 100 units)
  const fullKelly = (b * p - (1 - p)) / b;
  const quarterKellyUnits = Math.round(fullKelly * 0.25 * 100);

  return Math.max(0, Math.min(5, quarterKellyUnits));
}

export function classifyMatch(
  highestProb: number,
  odds: number,
  expectedGoals: number,
  isTrapGame: boolean = false
): MatchCategory {
  if (isTrapGame || highestProb < 45) {
    return "avoid";
  }

  const ev = calculateExpectedValue(highestProb, odds);

  if (highestProb >= 72 && odds <= 1.75) {
    return "safe";
  }

  if (ev >= 5 && highestProb >= 50) {
    return "value";
  }

  if (expectedGoals >= 2.7 || odds >= 2.1) {
    return "risky";
  }

  return "avoid";
}
export function validateProbabilities(
  home: number,
  draw: number,
  away: number
): boolean {
  const values = [home, draw, away];
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) {
    return false;
  }
  return Math.abs(home + draw + away - 100) < 0.01;
}

export function getMatchCounts(matches: FootballMatch[]) {
  return {
    total: matches.length,
    safe: matches.filter((m) => m.category === "safe").length,
    value: matches.filter((m) => m.category === "value").length,
    risky: matches.filter((m) => m.category === "risky").length,
    avoid: matches.filter((m) => m.category === "avoid").length,
  };
}
