/**
 * Rest days and fixture congestion.
 *
 * A team's rest is the time since its previous match. Short rest (under SHORT_REST_DAYS)
 * may lower how many goals a team scores and raise how many it concedes. The size of
 * that effect is not assumed: it is fitted as two multipliers (scoring and conceding on
 * short rest) from how teams actually did against the Dixon-Coles expectation, shrunk
 * toward 1 with pseudo-counts, and only used if it improves the walk-forward backtest.
 *
 * League results alone miss cup and European games, so for upcoming fixtures the
 * schedule (all competitions in the fixture list) is used as well. Pure: no I/O.
 */
import { expectedGoals, type DixonColesFit, type MatchResult } from "./dixon-coles";

/** Fewer days than this since the previous match counts as short rest. */
export const SHORT_REST_DAYS = 4;
/** Pseudo expected goals pulling each multiplier toward 1. */
export const REST_PRIOR_GOALS = 25;
const DAY = 86_400_000;

export interface RestFactors {
  /** Multiplier on a short-rested team's goals scored. */
  attack: number;
  /** Multiplier on goals conceded by a short-rested team. */
  defence: number;
  /** Short-rest team-matches in the fit. */
  n: number;
}

export const NO_REST_EFFECT: RestFactors = { attack: 1, defence: 1, n: 0 };

/** Days since each side's previous match in `results`, for every result (date order). */
export function restForResults(results: MatchResult[]): Array<MatchResult & { homeRest: number | null; awayRest: number | null }> {
  const last = new Map<number, number>();
  return [...results]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => {
      const t = Date.parse(r.date);
      const h = last.get(r.homeId);
      const a = last.get(r.awayId);
      last.set(r.homeId, t);
      last.set(r.awayId, t);
      return { ...r, homeRest: h === undefined ? null : (t - h) / DAY, awayRest: a === undefined ? null : (t - a) / DAY };
    });
}

export const isShortRest = (days: number | null | undefined) => typeof days === "number" && days < SHORT_REST_DAYS;

/** Fits short-rest multipliers against a Dixon-Coles fit's expectations. */
export function fitRestFactors(fit: DixonColesFit, results: MatchResult[]): RestFactors {
  let scored = REST_PRIOR_GOALS;
  let scoredExp = REST_PRIOR_GOALS;
  let conceded = REST_PRIOR_GOALS;
  let concededExp = REST_PRIOR_GOALS;
  let n = 0;
  for (const r of restForResults(results)) {
    const xg = expectedGoals(fit, r.homeId, r.awayId);
    if (!xg) continue;
    if (isShortRest(r.homeRest)) {
      n++;
      scored += r.homeGoals;
      scoredExp += xg.home;
      conceded += r.awayGoals;
      concededExp += xg.away;
    }
    if (isShortRest(r.awayRest)) {
      n++;
      scored += r.awayGoals;
      scoredExp += xg.away;
      conceded += r.homeGoals;
      concededExp += xg.home;
    }
  }
  return { attack: scored / scoredExp, defence: conceded / concededExp, n };
}

/** Expected goals adjusted for each side's rest. */
export function applyRest(
  xg: { home: number; away: number },
  homeRest: number | null | undefined,
  awayRest: number | null | undefined,
  f: RestFactors
): { home: number; away: number } {
  const hs = isShortRest(homeRest);
  const as = isShortRest(awayRest);
  return {
    home: xg.home * (hs ? f.attack : 1) * (as ? f.defence : 1),
    away: xg.away * (as ? f.attack : 1) * (hs ? f.defence : 1),
  };
}

/**
 * Rest before an upcoming kickoff: since the team's latest league result or its previous
 * fixture in the schedule (any competition), whichever is later. Null when unknown.
 */
export function restBefore(
  teamId: number,
  kickoff: string,
  results: Array<Pick<MatchResult, "date" | "homeId" | "awayId">>,
  schedule: Array<{ date: string; homeId?: number; awayId?: number }>
): number | null {
  const k = Date.parse(kickoff);
  let latest = -Infinity;
  for (const m of [...results, ...schedule]) {
    if (m.homeId !== teamId && m.awayId !== teamId) continue;
    const t = Date.parse(m.date);
    if (t < k && t > latest) latest = t;
  }
  return Number.isFinite(latest) ? (k - latest) / DAY : null;
}

/** Matches a team plays in the 7 days up to and including this kickoff (schedule only). */
export function matchesInWeek(teamId: number, kickoff: string, schedule: Array<{ date: string; homeId?: number; awayId?: number }>, results: Array<Pick<MatchResult, "date" | "homeId" | "awayId">> = []): number {
  const k = Date.parse(kickoff);
  const seen = new Set<string>();
  for (const m of [...results, ...schedule]) {
    if (m.homeId !== teamId && m.awayId !== teamId) continue;
    const t = Date.parse(m.date);
    if (t <= k && t > k - 7 * DAY) seen.add(m.date);
  }
  return seen.size;
}
