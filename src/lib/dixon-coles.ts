/**
 * Dixon-Coles scoreline model (Dixon & Coles, 1997), with time decay.
 *
 * Expected goals for a fixture:
 *   λ_home = M · H · A_home · D_away        μ_away = M · A_away · D_home
 * where A is a team's attacking strength, D its defensive weakness (goals conceded
 * relative to average), H home advantage and M the league scoring level. Every past match
 * is weighted by exp(−ln2 · age / halfLife), so recent form counts more than old results
 * (an exponentially weighted average rather than a flat "last 5").
 *
 * Fitting is weighted Poisson maximum likelihood by iterative proportional fitting (each
 * parameter's update is its closed-form optimum given the others), with a small gamma
 * prior (PRIOR_GAMES pseudo-games at league average) so teams with few matches are pulled
 * toward average rather than to extremes. The low-score dependence ρ is then chosen by
 * weighted likelihood over a grid; it corrects independent Poisson's underestimate of
 * 0-0 and 1-1 draws.
 *
 * Pure: no I/O. Inputs are finished results; outputs are probabilities for every
 * scoreline and the markets derived from them (1X2, over/under 2.5, both teams to score).
 */

export interface MatchResult {
  /** ISO kickoff time. */
  date: string;
  homeId: number;
  awayId: number;
  homeGoals: number;
  awayGoals: number;
  /** Expected goals (shot quality), when known. Used only with a positive xgWeight. */
  homeXg?: number;
  awayXg?: number;
}

export interface DixonColesFit {
  /** Attacking strength per team id (1 = league average). */
  attack: Record<number, number>;
  /** Defensive weakness per team id (1 = average; above 1 concedes more). */
  defence: Record<number, number>;
  /** Home advantage multiplier on the home side's expected goals. */
  homeAdvantage: number;
  /** League scoring level: expected goals of an average away side. */
  scale: number;
  /** Low-score dependence parameter. */
  rho: number;
  /** Time-weighted matches per team (effective sample size). */
  weightedGames: Record<number, number>;
  matches: number;
  asOf: string;
  halfLifeDays: number;
}

export interface ScorelinePrediction {
  /** Expected goals per side. */
  homeGoals: number;
  awayGoals: number;
  probs: { home: number; draw: number; away: number };
  over25: number;
  btts: number;
  /** Most likely exact scores, highest first. */
  topScores: Array<{ home: number; away: number; p: number }>;
}

export const DEFAULT_HALF_LIFE_DAYS = 120;
/** Pseudo-games at league average added to every team (shrinkage toward average). */
export const PRIOR_GAMES = 3;
const MAX_GOALS = 10;
const ITERATIONS = 60;
const RHO_GRID = Array.from({ length: 41 }, (_, i) => -0.2 + i * 0.01);

const DAY_MS = 86_400_000;

export function timeWeight(date: string, asOf: Date, halfLifeDays: number): number {
  const age = (asOf.getTime() - Date.parse(date)) / DAY_MS;
  if (!Number.isFinite(age) || age < 0) return 0;
  return Math.exp((-Math.LN2 * age) / halfLifeDays);
}

/** Dixon-Coles correction factor for low scores. */
export function tau(h: number, a: number, lambda: number, mu: number, rho: number): number {
  if (h === 0 && a === 0) return 1 - lambda * mu * rho;
  if (h === 0 && a === 1) return 1 + lambda * rho;
  if (h === 1 && a === 0) return 1 + mu * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}

function poissonPmf(lambda: number, max: number): number[] {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k <= max; k++) out.push((out[k - 1] * lambda) / k);
  return out;
}

/** Largest |ρ| keeping every τ non-negative for these rates. */
function rhoBounds(lambda: number, mu: number): [number, number] {
  const lo = Math.max(-1 / Math.max(lambda, 1e-9), -1 / Math.max(mu, 1e-9));
  const hi = Math.min(1 / Math.max(lambda * mu, 1e-9), 1);
  return [lo, hi];
}

/**
 * Fits the model to finished results up to `asOf` (later results are ignored, so the same
 * function serves walk-forward backtests). Returns null with too little data.
 */
export function fitDixonColes(
  results: MatchResult[],
  opts: { asOf: Date; halfLifeDays?: number; minMatches?: number; xgWeight?: number }
): DixonColesFit | null {
  const halfLifeDays = opts.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS;
  const a = Math.min(1, Math.max(0, opts.xgWeight ?? 0));
  const okXg = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  // Strengths are fitted on goals blended with xG where xG is known (xgWeight a); the
  // low-score correction ρ always uses the actual scores.
  const data = results
    .map((r) => ({
      ...r,
      w: timeWeight(r.date, opts.asOf, halfLifeDays),
      th: a > 0 && okXg(r.homeXg) && okXg(r.awayXg) ? (1 - a) * r.homeGoals + a * r.homeXg : r.homeGoals,
      ta: a > 0 && okXg(r.homeXg) && okXg(r.awayXg) ? (1 - a) * r.awayGoals + a * r.awayXg : r.awayGoals,
    }))
    .filter((r) => r.w > 0 && Number.isFinite(r.homeGoals) && Number.isFinite(r.awayGoals) && r.homeGoals >= 0 && r.awayGoals >= 0);
  if (data.length < (opts.minMatches ?? 30)) return null;

  const teams = [...new Set(data.flatMap((r) => [r.homeId, r.awayId]))];
  const attack = new Map<number, number>(teams.map((t) => [t, 1]));
  const defence = new Map<number, number>(teams.map((t) => [t, 1]));
  const W = data.reduce((s, r) => s + r.w, 0);
  const homeGoals = data.reduce((s, r) => s + r.w * r.th, 0);
  const awayGoals = data.reduce((s, r) => s + r.w * r.ta, 0);
  let scale = Math.max(0.2, awayGoals / W);
  let home = Math.max(0.5, homeGoals / Math.max(1e-9, awayGoals));
  const avgPerTeam = (homeGoals + awayGoals) / (2 * W);

  const weightedGames = new Map<number, number>(teams.map((t) => [t, 0]));
  for (const r of data) {
    weightedGames.set(r.homeId, weightedGames.get(r.homeId)! + r.w);
    weightedGames.set(r.awayId, weightedGames.get(r.awayId)! + r.w);
  }

  for (let it = 0; it < ITERATIONS; it++) {
    // Attack: goals scored / goals expected given everything else.
    const num = new Map<number, number>(teams.map((t) => [t, PRIOR_GAMES * avgPerTeam]));
    const den = new Map<number, number>(teams.map((t) => [t, PRIOR_GAMES * avgPerTeam]));
    for (const r of data) {
      num.set(r.homeId, num.get(r.homeId)! + r.w * r.th);
      den.set(r.homeId, den.get(r.homeId)! + r.w * scale * home * defence.get(r.awayId)!);
      num.set(r.awayId, num.get(r.awayId)! + r.w * r.ta);
      den.set(r.awayId, den.get(r.awayId)! + r.w * scale * defence.get(r.homeId)!);
    }
    for (const t of teams) attack.set(t, num.get(t)! / den.get(t)!);

    // Defence: goals conceded / goals expected.
    const cn = new Map<number, number>(teams.map((t) => [t, PRIOR_GAMES * avgPerTeam]));
    const cd = new Map<number, number>(teams.map((t) => [t, PRIOR_GAMES * avgPerTeam]));
    for (const r of data) {
      cn.set(r.awayId, cn.get(r.awayId)! + r.w * r.th);
      cd.set(r.awayId, cd.get(r.awayId)! + r.w * scale * home * attack.get(r.homeId)!);
      cn.set(r.homeId, cn.get(r.homeId)! + r.w * r.ta);
      cd.set(r.homeId, cd.get(r.homeId)! + r.w * scale * attack.get(r.awayId)!);
    }
    for (const t of teams) defence.set(t, cn.get(t)! / cd.get(t)!);

    // Identify the model: geometric mean of attack and of defence = 1 (absorbed by scale).
    const gm = (m: Map<number, number>) => Math.exp(teams.reduce((s, t) => s + Math.log(m.get(t)!), 0) / teams.length);
    const ga = gm(attack);
    const gd = gm(defence);
    for (const t of teams) {
      attack.set(t, attack.get(t)! / ga);
      defence.set(t, defence.get(t)! / gd);
    }

    // Home advantage and scale.
    let hExp = 0;
    let aExp = 0;
    for (const r of data) {
      hExp += r.w * attack.get(r.homeId)! * defence.get(r.awayId)!;
      aExp += r.w * attack.get(r.awayId)! * defence.get(r.homeId)!;
    }
    scale = (homeGoals + awayGoals) / (home * hExp + aExp);
    home = homeGoals / (scale * hExp);
  }

  // ρ by weighted likelihood of the low-score cells (the only ones τ changes).
  let rho = 0;
  let best = -Infinity;
  for (const candidate of RHO_GRID) {
    let ll = 0;
    let valid = true;
    for (const r of data) {
      if (r.homeGoals > 1 || r.awayGoals > 1) continue;
      const lambda = scale * home * attack.get(r.homeId)! * defence.get(r.awayId)!;
      const mu = scale * attack.get(r.awayId)! * defence.get(r.homeId)!;
      const t = tau(r.homeGoals, r.awayGoals, lambda, mu, candidate);
      if (t <= 0) {
        valid = false;
        break;
      }
      ll += r.w * Math.log(t);
    }
    // (τ leaves the total probability unchanged — its four adjustments cancel — so only
    // these cells' τ terms depend on ρ.)
    if (valid && ll > best) {
      best = ll;
      rho = candidate;
    }
  }

  const rec = (m: Map<number, number>) => Object.fromEntries([...m].map(([k, v]) => [k, v]));
  return {
    attack: rec(attack),
    defence: rec(defence),
    homeAdvantage: home,
    scale,
    rho,
    weightedGames: rec(weightedGames),
    matches: data.length,
    asOf: opts.asOf.toISOString(),
    halfLifeDays,
  };
}

/** Expected goals for a fixture, or null if either team is unknown to the fit. */
export function expectedGoals(fit: DixonColesFit, homeId: number, awayId: number): { home: number; away: number } | null {
  const ah = fit.attack[homeId];
  const aa = fit.attack[awayId];
  const dh = fit.defence[homeId];
  const da = fit.defence[awayId];
  if ([ah, aa, dh, da].some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
  return { home: fit.scale * fit.homeAdvantage * ah * da, away: fit.scale * aa * dh };
}

/** Full scoreline distribution and derived markets for given expected goals. */
export function scorelineProbabilities(lambda: number, mu: number, rho: number): ScorelinePrediction {
  const [lo, hi] = rhoBounds(lambda, mu);
  const r = Math.min(hi, Math.max(lo, rho));
  const ph = poissonPmf(lambda, MAX_GOALS);
  const pa = poissonPmf(mu, MAX_GOALS);
  let home = 0;
  let draw = 0;
  let away = 0;
  let over = 0;
  let btts = 0;
  let total = 0;
  const cells: Array<{ home: number; away: number; p: number }> = [];
  for (let h = 0; h <= MAX_GOALS; h++) {
    for (let a = 0; a <= MAX_GOALS; a++) {
      const p = ph[h] * pa[a] * tau(h, a, lambda, mu, r);
      total += p;
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
      if (h + a > 2.5) over += p;
      if (h > 0 && a > 0) btts += p;
      cells.push({ home: h, away: a, p });
    }
  }
  const n = (v: number) => v / total;
  return {
    homeGoals: lambda,
    awayGoals: mu,
    probs: { home: n(home), draw: n(draw), away: n(away) },
    over25: n(over),
    btts: n(btts),
    topScores: cells
      .sort((x, y) => y.p - x.p)
      .slice(0, 3)
      .map((c) => ({ ...c, p: n(c.p) })),
  };
}

/** Prediction for a fixture from a fit, or null if a team is missing from it. */
export function predictScoreline(fit: DixonColesFit, homeId: number, awayId: number): ScorelinePrediction | null {
  const xg = expectedGoals(fit, homeId, awayId);
  return xg ? scorelineProbabilities(xg.home, xg.away, fit.rho) : null;
}
