/**
 * Dynamic Elo ratings (World Football Elo style).
 *
 * Ratings update after every match: Δ = K · G · (W − E), with E = 1 / (1 + 10^(−d/400)),
 * d = home rating + home advantage − away rating, W = 1 / 0.5 / 0 and G a goal-margin
 * multiplier (1 for one goal, 1.5 for two, (11 + margin) / 8 beyond). Because each
 * pre-match rating only uses earlier results, Elo is leak-free in a walk-forward test.
 *
 * Elo gives an expected score, not a 1X2 split, so the split comes from an ordered-logit
 * curve on d whose two parameters are fitted by weighted maximum likelihood on past
 * matches. Pure: no I/O.
 */
import type { MatchResult } from "./dixon-coles";

export const ELO_INITIAL = 1500;
export const ELO_K = 20;
export const ELO_HOME = 65;

export interface EloOptions {
  k?: number;
  home?: number;
}

export function marginMultiplier(goalDiff: number): number {
  const m = Math.abs(goalDiff);
  return m <= 1 ? 1 : m === 2 ? 1.5 : (11 + m) / 8;
}

export const expectedScore = (d: number) => 1 / (1 + 10 ** (-d / 400));

export interface EloRun {
  /** Ratings after every result. */
  ratings: Record<number, number>;
  /** Pre-match rating difference (home − away + home advantage), in date order. */
  history: Array<MatchResult & { diff: number }>;
}

/** Runs Elo through results in date order. Unknown teams start at ELO_INITIAL. */
export function runElo(results: MatchResult[], opts: EloOptions = {}): EloRun {
  const k = opts.k ?? ELO_K;
  const home = opts.home ?? ELO_HOME;
  const ratings: Record<number, number> = {};
  const r = (id: number) => (ratings[id] ??= ELO_INITIAL);
  const history: EloRun["history"] = [];
  for (const m of [...results].sort((a, b) => a.date.localeCompare(b.date))) {
    const diff = r(m.homeId) + home - r(m.awayId);
    history.push({ ...m, diff });
    const w = m.homeGoals > m.awayGoals ? 1 : m.homeGoals === m.awayGoals ? 0.5 : 0;
    const delta = k * marginMultiplier(m.homeGoals - m.awayGoals) * (w - expectedScore(diff));
    ratings[m.homeId] = r(m.homeId) + delta;
    ratings[m.awayId] = r(m.awayId) - delta;
  }
  return { ratings, history };
}

/** Ordered-logit link: P(home) = σ(a·d/400 − c), P(away) = σ(−a·d/400 − c). */
export interface EloLink {
  a: number;
  c: number;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

export function eloProbs(diff: number, link: EloLink): { home: number; draw: number; away: number } {
  const x = (link.a * diff) / 400;
  const home = sigmoid(x - link.c);
  const away = sigmoid(-x - link.c);
  const draw = Math.max(0.01, 1 - home - away);
  const s = home + draw + away;
  return { home: home / s, draw: draw / s, away: away / s };
}

export const DEFAULT_ELO_LINK: EloLink = { a: 2.3, c: 0.6 };

/** Weighted MLE of the link on (diff, outcome) pairs by grid search. */
export function fitEloLink(pairs: Array<{ diff: number; homeGoals: number; awayGoals: number; w?: number }>): EloLink {
  if (pairs.length < 30) return DEFAULT_ELO_LINK;
  let best = DEFAULT_ELO_LINK;
  let bestLl = -Infinity;
  for (let a = 1; a <= 4.001; a += 0.25) {
    for (let c = 0.3; c <= 1.0001; c += 0.05) {
      let ll = 0;
      for (const p of pairs) {
        const pr = eloProbs(p.diff, { a, c });
        const o = p.homeGoals > p.awayGoals ? pr.home : p.homeGoals === p.awayGoals ? pr.draw : pr.away;
        ll += (p.w ?? 1) * Math.log(Math.max(1e-9, o));
      }
      if (ll > bestLl) {
        bestLl = ll;
        best = { a, c };
      }
    }
  }
  return best;
}
