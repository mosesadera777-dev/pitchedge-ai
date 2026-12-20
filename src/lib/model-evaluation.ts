/**
 * Honest model evaluation: strict walk-forward backtests, proper scoring rules and
 * isotonic calibration.
 *
 * - Walk-forward: the season is replayed week by week. Each week's matches are predicted
 *   from a model fitted only on results *before* that week — never a random split, so no
 *   future information leaks into a prediction.
 * - Scoring: log-loss and Brier score (lower is better) measure whether probabilities are
 *   honest, not just whether the favourite won. Accuracy (favourite won) is reported too,
 *   but nothing is tuned for it.
 * - Calibration: isotonic regression (pool-adjacent-violators) maps predicted to observed
 *   frequencies. It is only adopted if it lowers log-loss on the most recent 30% of
 *   backtest predictions when fitted on the earlier 70%.
 *
 * Pure: no I/O.
 */
import { expectedGoals, fitDixonColes, predictScoreline, scorelineProbabilities, type DixonColesFit, type MatchResult } from "./dixon-coles";
import { eloProbs, fitEloLink, runElo } from "./elo";
import { applyRest, fitRestFactors, restForResults } from "./match-context";
import { HOME_ADVANTAGE, probabilitiesFromDelta, teamRating } from "./prediction";
import type { FormResult, TeamStrength } from "../types/football";

export type Outcome = "home" | "draw" | "away";
export interface Probs {
  home: number;
  draw: number;
  away: number;
}

export interface BacktestRecord {
  date: string;
  outcome: Outcome;
  /** Dixon-Coles probabilities. */
  model: Probs;
  /** Dixon-Coles with the fitted short-rest adjustment. */
  modelRest: Probs;
  /** Elo ratings through an ordered-logit link fitted on the training data. */
  elo: Probs;
  /** The previous rating-curve model, fed the table as it stood before the match. */
  baseline: Probs;
  /** Home/draw/away frequencies of the training data (the naive reference). */
  baseRate: Probs;
  /** Dixon-Coles fitted on goals blended with xG, per xG weight (when the training data has xG). */
  xg?: Record<string, { model: Probs; modelRest: Probs }>;
  /** De-vigged bookmaker closing odds (benchmark only, never an input). */
  market?: Probs;
}

export interface Scores {
  n: number;
  logLoss: number;
  brier: number;
  /** Share of matches where the most likely outcome happened. */
  accuracy: number;
}

export interface BacktestSummary {
  n: number;
  model: Scores;
  baseline: Scores;
  baseRate: Scores;
  elo: Scores;
  modelRest: Scores;
  /** Model vs bookmakers' closing odds on the matches that have them. */
  market?: { n: number; model: Scores; market: Scores };
}

export const outcomeOf = (r: Pick<MatchResult, "homeGoals" | "awayGoals">): Outcome =>
  r.homeGoals > r.awayGoals ? "home" : r.homeGoals === r.awayGoals ? "draw" : "away";

const EPS = 1e-6;

export function logLoss(p: Probs, o: Outcome): number {
  return -Math.log(Math.max(EPS, p[o]));
}

/** Multi-class Brier score: Σ (p − 1{outcome})², range 0–2. */
export function brier(p: Probs, o: Outcome): number {
  return (["home", "draw", "away"] as const).reduce((s, k) => s + (p[k] - (k === o ? 1 : 0)) ** 2, 0);
}

const argmax = (p: Probs): Outcome => (p.home >= p.draw && p.home >= p.away ? "home" : p.draw >= p.away ? "draw" : "away");

export function score(records: Array<{ p: Probs; outcome: Outcome }>): Scores {
  const n = records.length;
  if (n === 0) return { n: 0, logLoss: NaN, brier: NaN, accuracy: NaN };
  let ll = 0;
  let br = 0;
  let hits = 0;
  for (const r of records) {
    ll += logLoss(r.p, r.outcome);
    br += brier(r.p, r.outcome);
    if (argmax(r.p) === r.outcome) hits++;
  }
  return { n, logLoss: ll / n, brier: br / n, accuracy: hits / n };
}

export function summarize(records: BacktestRecord[]): BacktestSummary {
  const pick = (f: (r: BacktestRecord) => Probs) => score(records.map((r) => ({ p: f(r), outcome: r.outcome })));
  return {
    n: records.length,
    model: pick((r) => r.model),
    baseline: pick((r) => r.baseline),
    baseRate: pick((r) => r.baseRate),
    elo: pick((r) => r.elo),
    modelRest: pick((r) => r.modelRest),
    ...marketComparison(records),
  };
}

function marketComparison(records: BacktestRecord[]): Pick<BacktestSummary, "market"> {
  const priced = records.filter((r): r is BacktestRecord & { market: Probs } => Boolean(r.market));
  if (priced.length === 0) return {};
  return {
    market: {
      n: priced.length,
      model: score(priced.map((r) => ({ p: r.model, outcome: r.outcome }))),
      market: score(priced.map((r) => ({ p: r.market, outcome: r.outcome }))),
    },
  };
}

/* ---------------- Table as it stood on a date (for the baseline) ---------------- */

export function tableStrengths(results: MatchResult[]): Map<number, TeamStrength> {
  const acc = new Map<number, { pts: number; gf: number; ga: number; played: number; form: FormResult[] }>();
  const get = (id: number) => {
    let e = acc.get(id);
    if (!e) acc.set(id, (e = { pts: 0, gf: 0, ga: 0, played: 0, form: [] }));
    return e;
  };
  const sorted = [...results].sort((a, b) => a.date.localeCompare(b.date));
  for (const r of sorted) {
    const h = get(r.homeId);
    const a = get(r.awayId);
    const o = outcomeOf(r);
    h.played++;
    a.played++;
    h.gf += r.homeGoals;
    h.ga += r.awayGoals;
    a.gf += r.awayGoals;
    a.ga += r.homeGoals;
    h.pts += o === "home" ? 3 : o === "draw" ? 1 : 0;
    a.pts += o === "away" ? 3 : o === "draw" ? 1 : 0;
    h.form.unshift(o === "home" ? "W" : o === "draw" ? "D" : "L");
    a.form.unshift(o === "away" ? "W" : o === "draw" ? "D" : "L");
  }
  const order = [...acc.entries()].sort((x, y) => y[1].pts - x[1].pts || y[1].gf - y[1].ga - (x[1].gf - x[1].ga));
  const out = new Map<number, TeamStrength>();
  order.forEach(([id, e], i) => {
    const g = Math.max(1, e.played);
    out.set(id, { position: i + 1, played: e.played, ppg: e.pts / g, gfPerGame: e.gf / g, gaPerGame: e.ga / g, form: e.form.slice(0, 5) });
  });
  return out;
}

/* ---------------- Walk-forward backtest ---------------- */

export interface BacktestOptions {
  /** Matches required before the first prediction (default 80). */
  minTrain?: number;
  /** Retrain interval (default 7 days). */
  stepDays?: number;
  halfLifeDays?: number;
  /** Both teams need at least this many prior games to be scored (default 3). */
  minTeamGames?: number;
  /** xG weights to backtest when the training data has xG (default XG_WEIGHTS). */
  xgWeights?: number[];
}

/** Candidate weights of xG in the strength fit (0 = goals only). */
export const XG_WEIGHTS = [0.3, 0.5, 0.7];
/** Training matches with xG needed before xG variants are fitted. */
export const MIN_XG_TRAIN = 40;

export function walkForward(results: Array<MatchResult & { market?: Probs }>, opts: BacktestOptions = {}): BacktestRecord[] {
  const xgWeights = opts.xgWeights ?? XG_WEIGHTS;
  const minTrain = opts.minTrain ?? 80;
  const step = (opts.stepDays ?? 7) * 86_400_000;
  const minTeam = opts.minTeamGames ?? 3;
  const sorted = [...results].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length <= minTrain) return [];

  const records: BacktestRecord[] = [];
  // Elo and rest only ever look backwards, so one pass over all results is leak-free.
  const elo = runElo(sorted).history;
  const rest = restForResults(sorted);
  let start = Date.parse(sorted[minTrain].date);
  const end = Date.parse(sorted[sorted.length - 1].date);
  while (start <= end) {
    const asOf = new Date(start);
    const trainIdx = sorted.map((_, i) => i).filter((i) => Date.parse(sorted[i].date) < start);
    const train = trainIdx.map((i) => sorted[i]);
    const testIdx = sorted.map((_, i) => i).filter((i) => {
      const t = Date.parse(sorted[i].date);
      return t >= start && t < start + step;
    });
    const test = testIdx.map((i) => sorted[i]);
    if (test.length && train.length >= minTrain) {
      const fit = fitDixonColes(train, { asOf, halfLifeDays: opts.halfLifeDays, minMatches: minTrain });
      const table = tableStrengths(train);
      const base = baseRates(train);
      if (fit) {
        const restF = fitRestFactors(fit, train);
        const link = fitEloLink(trainIdx.map((i) => elo[i]));
        const hasXg = train.filter((r) => typeof r.homeXg === "number" && typeof r.awayXg === "number").length >= MIN_XG_TRAIN;
        const xgFits = hasXg
          ? xgWeights.flatMap((w) => {
              const f = fitDixonColes(train, { asOf, halfLifeDays: opts.halfLifeDays, minMatches: minTrain, xgWeight: w });
              return f ? [{ w, f, restF: fitRestFactors(f, train) }] : [];
            })
          : [];
        for (const [j, r] of test.entries()) {
          const i = testIdx[j];
          const h = table.get(r.homeId);
          const a = table.get(r.awayId);
          if (!h || !a || h.played < minTeam || a.played < minTeam) continue;
          const pred = predictScoreline(fit, r.homeId, r.awayId);
          const xg = expectedGoals(fit, r.homeId, r.awayId);
          if (!pred || !xg) continue;
          const rested = applyRest(xg, rest[i].homeRest, rest[i].awayRest, restF);
          const variants: NonNullable<BacktestRecord["xg"]> = {};
          for (const v of xgFits) {
            const g = expectedGoals(v.f, r.homeId, r.awayId);
            if (!g) continue;
            const gr = applyRest(g, rest[i].homeRest, rest[i].awayRest, v.restF);
            variants[String(v.w)] = {
              model: scorelineProbabilities(g.home, g.away, v.f.rho).probs,
              modelRest: scorelineProbabilities(gr.home, gr.away, v.f.rho).probs,
            };
          }
          records.push({
            date: r.date,
            outcome: outcomeOf(r),
            model: pred.probs,
            modelRest: scorelineProbabilities(rested.home, rested.away, fit.rho).probs,
            elo: eloProbs(elo[i].diff, link),
            baseline: probabilitiesFromDelta(teamRating(h) - teamRating(a) + HOME_ADVANTAGE),
            baseRate: base,
            ...(Object.keys(variants).length ? { xg: variants } : {}),
            ...(r.market ? { market: r.market } : {}),
          });
        }
      }
    }
    start += step;
  }
  return records;
}

export function baseRates(results: MatchResult[]): Probs {
  const n = Math.max(1, results.length);
  const c = { home: 0, draw: 0, away: 0 };
  for (const r of results) c[outcomeOf(r)]++;
  return { home: c.home / n, draw: c.draw / n, away: c.away / n };
}

/* ---------------- Isotonic calibration ---------------- */

/** Monotone step function: predicted probability → observed frequency. */
export interface IsotonicMap {
  x: number[];
  y: number[];
}

/** Pool-adjacent-violators fit of y (0/1) against x. */
export function fitIsotonic(xs: number[], ys: number[]): IsotonicMap {
  const pts = xs.map((x, i) => ({ x, y: ys[i] })).sort((a, b) => a.x - b.x);
  // Tied predictions form one starting block (otherwise a lookup could hit either tie).
  const start: Array<{ sumX: number; sumY: number; n: number }> = [];
  for (const p of pts) {
    const last = start[start.length - 1];
    if (last && last.sumX / last.n === p.x) {
      last.sumX += p.x;
      last.sumY += p.y;
      last.n += 1;
    } else start.push({ sumX: p.x, sumY: p.y, n: 1 });
  }
  const blocks: Array<{ sumX: number; sumY: number; n: number }> = [];
  for (const b0 of start) {
    blocks.push({ ...b0 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sumY / a.n <= b.sumY / b.n) break;
      blocks.splice(blocks.length - 2, 2, { sumX: a.sumX + b.sumX, sumY: a.sumY + b.sumY, n: a.n + b.n });
    }
  }
  return { x: blocks.map((b) => b.sumX / b.n), y: blocks.map((b) => b.sumY / b.n) };
}

/** Linear interpolation between block means, flat beyond the ends. */
export function applyIsotonic(m: IsotonicMap, v: number): number {
  if (m.x.length === 0) return v;
  if (v <= m.x[0]) return m.y[0];
  const last = m.x.length - 1;
  if (v >= m.x[last]) return m.y[last];
  let i = 1;
  while (m.x[i] < v) i++;
  const t = (v - m.x[i - 1]) / (m.x[i] - m.x[i - 1] || 1);
  return m.y[i - 1] + t * (m.y[i] - m.y[i - 1]);
}

export interface Calibration {
  home: IsotonicMap;
  draw: IsotonicMap;
  away: IsotonicMap;
}

/** Applies a calibration and renormalises; keeps every outcome ≥ 2% so log-loss stays finite. */
export function calibrate(p: Probs, c: Calibration): Probs {
  const raw = {
    home: Math.max(0.02, applyIsotonic(c.home, p.home)),
    draw: Math.max(0.02, applyIsotonic(c.draw, p.draw)),
    away: Math.max(0.02, applyIsotonic(c.away, p.away)),
  };
  const s = raw.home + raw.draw + raw.away;
  return { home: raw.home / s, draw: raw.draw / s, away: raw.away / s };
}

export function fitCalibration(records: Array<{ model: Probs; outcome: Outcome }>): Calibration {
  const fit = (k: Outcome) => fitIsotonic(records.map((r) => r.model[k]), records.map((r) => (r.outcome === k ? 1 : 0)));
  return { home: fit("home"), draw: fit("draw"), away: fit("away") };
}

export interface Holdout {
  n: number;
  /** Held-out log-loss without and with the change. */
  without: number;
  with: number;
}

export interface CalibrationDecision {
  adopted: boolean;
  holdout: { n: number; raw: number; calibrated: number } | null;
  calibration: Calibration | null;
  reason: string;
}

/** What the production model uses, each part adopted only if it helped on held-out data. */
export interface ModelDecision {
  /** Weight of xG in the strength fit (0 = goals only). Optional for decisions cached before v2.2. */
  xg?: { weight: number; holdout: Holdout | null; reason: string };
  rest: { adopted: boolean; holdout: Holdout | null; reason: string };
  elo: { weight: number; holdout: Holdout | null; reason: string };
  calibration: CalibrationDecision;
}

export const MIN_CALIBRATION_RECORDS = 300;
/** Calibration must beat the raw model on held-out log-loss by at least this much. */
export const MIN_CALIBRATION_GAIN = 0.002;
/** Rest and Elo changes must beat what they replace on held-out log-loss by this much. */
export const MIN_FEATURE_GAIN = 0.001;
export const ELO_WEIGHTS = [0, 0.2, 0.35, 0.5];

/** Linear pool of two forecasts. */
export function blend(a: Probs, b: Probs, wB: number): Probs {
  return { home: (1 - wB) * a.home + wB * b.home, draw: (1 - wB) * a.draw + wB * b.draw, away: (1 - wB) * a.away + wB * b.away };
}

export const NO_DECISION: ModelDecision = {
  xg: { weight: 0, holdout: null, reason: "no backtest yet" },
  rest: { adopted: false, holdout: null, reason: "no backtest yet" },
  elo: { weight: 0, holdout: null, reason: "no backtest yet" },
  calibration: { adopted: false, holdout: null, calibration: null, reason: "no backtest yet" },
};

/** The production forecast for a backtest record under a decision (before calibration). */
/** Goals-only or xG-informed Dixon-Coles for a record, as the decision chose. */
export function baseModel(r: BacktestRecord, xgWeight: number): { model: Probs; modelRest: Probs } {
  return (xgWeight > 0 && r.xg?.[String(xgWeight)]) || { model: r.model, modelRest: r.modelRest };
}

export function combined(r: BacktestRecord, d: Pick<ModelDecision, "rest" | "elo" | "xg">): Probs {
  const b = baseModel(r, d.xg?.weight ?? 0);
  return blend(d.rest.adopted ? b.modelRest : b.model, r.elo, d.elo.weight);
}

export function finalForecast(r: BacktestRecord, d: ModelDecision): Probs {
  const p = combined(r, d);
  return d.calibration.adopted && d.calibration.calibration ? calibrate(p, d.calibration.calibration) : p;
}

const ll = (rs: BacktestRecord[], f: (r: BacktestRecord) => Probs) => score(rs.map((r) => ({ p: f(r), outcome: r.outcome }))).logLoss;

/** Held-out predictions with xG variants needed before xG can be adopted. */
export const MIN_XG_HOLDOUT = 100;

/**
 * xG weight: chosen on the earlier 70% of the records that have xG variants and verified on
 * their most recent 30% (xG usually exists for the current season only, so it gets its own
 * time split).
 */
export function decideXg(records: BacktestRecord[]): NonNullable<ModelDecision["xg"]> {
  const withXg = records.filter((r) => r.xg && Object.keys(r.xg).length).sort((a, b) => a.date.localeCompare(b.date));
  const cut = Math.floor(withXg.length * 0.7);
  const train = withXg.slice(0, cut);
  const test = withXg.slice(cut);
  if (test.length < MIN_XG_HOLDOUT) {
    return { weight: 0, holdout: null, reason: `needs ${Math.ceil(MIN_XG_HOLDOUT / 0.3)}+ predictions with xG (have ${withXg.length})` };
  }
  const weights = [0, ...new Set(withXg.flatMap((r) => Object.keys(r.xg!).map(Number)))];
  const lossOn = (rs: BacktestRecord[], w: number) => ll(rs, (r) => baseModel(r, w).model);
  const w = weights.reduce((best, cand) => (lossOn(train, cand) < lossOn(train, best) ? cand : best), 0);
  const without = lossOn(test, 0);
  const withW = lossOn(test, w);
  const adopted = w > 0 && without - withW >= MIN_FEATURE_GAIN;
  return {
    weight: adopted ? w : 0,
    holdout: { n: test.length, without, with: withW },
    reason: w === 0 ? "xG did not help on the earlier matches" : adopted ? `fitted on ${Math.round((1 - w) * 100)}% goals / ${Math.round(w * 100)}% xG, improved held-out log-loss` : "did not improve held-out log-loss",
  };
}

/**
 * Decides, on a strict time split (earlier 70% to choose, most recent 30% to verify):
 * 0. the xG weight (on its own split); 1. the short-rest adjustment; 2. the Elo blend
 * weight; 3. isotonic calibration.
 */
export function decideModel(records: BacktestRecord[]): ModelDecision {
  const xgDecision = decideXg(records);
  if (records.length < MIN_CALIBRATION_RECORDS) {
    const reason = `needs ${MIN_CALIBRATION_RECORDS}+ backtest predictions (have ${records.length})`;
    return {
      xg: xgDecision,
      rest: { adopted: false, holdout: null, reason },
      elo: { weight: 0, holdout: null, reason },
      calibration: { adopted: false, holdout: null, calibration: null, reason },
    };
  }
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date));
  const cut = Math.floor(sorted.length * 0.7);
  const train = sorted.slice(0, cut);
  const test = sorted.slice(cut);

  // 1. Rest, on top of the chosen goals/xG base.
  const xw = xgDecision.weight;
  const restWithout = ll(test, (r) => baseModel(r, xw).model);
  const restWith = ll(test, (r) => baseModel(r, xw).modelRest);
  const restAdopted = restWithout - restWith >= MIN_FEATURE_GAIN;
  const rest = {
    adopted: restAdopted,
    holdout: { n: test.length, without: restWithout, with: restWith },
    reason: restAdopted ? "improved held-out log-loss" : "did not improve held-out log-loss",
  };
  const base = (r: BacktestRecord) => (restAdopted ? baseModel(r, xw).modelRest : baseModel(r, xw).model);

  // 2. Elo weight: chosen on the earlier 70%, verified on the recent 30%.
  const w = ELO_WEIGHTS.reduce((best, cand) => (ll(train, (r) => blend(base(r), r.elo, cand)) < ll(train, (r) => blend(base(r), r.elo, best)) ? cand : best), 0);
  const eloWithout = ll(test, base);
  const eloWith = ll(test, (r) => blend(base(r), r.elo, w));
  const eloAdopted = w > 0 && eloWithout - eloWith >= MIN_FEATURE_GAIN;
  const elo = {
    weight: eloAdopted ? w : 0,
    holdout: { n: test.length, without: eloWithout, with: eloWith },
    reason: w === 0 ? "Elo did not help on the earlier data" : eloAdopted ? `blended at ${Math.round(w * 100)}%, improved held-out log-loss` : "did not improve held-out log-loss",
  };

  // 3. Calibration of the combined forecast.
  const comb = (r: BacktestRecord) => blend(base(r), r.elo, elo.weight);
  const asModel = (rs: BacktestRecord[]) => rs.map((r) => ({ model: comb(r), outcome: r.outcome }));
  const cal = fitCalibration(asModel(train));
  const raw = ll(test, comb);
  const calibrated = ll(test, (r) => calibrate(comb(r), cal));
  const calAdopted = raw - calibrated >= MIN_CALIBRATION_GAIN;
  const calibration: CalibrationDecision = {
    adopted: calAdopted,
    holdout: { n: test.length, raw, calibrated },
    calibration: calAdopted ? fitCalibration(asModel(sorted)) : null,
    reason: calAdopted ? "improved held-out log-loss" : "did not improve held-out log-loss",
  };
  return { xg: xgDecision, rest, elo, calibration };
}

/** Reliability table: predicted probability of the favourite vs how often it happened. */
export function reliability(records: Array<{ p: Probs; outcome: Outcome }>, bins = 5): Array<{ from: number; to: number; n: number; predicted: number; observed: number }> {
  const edges = Array.from({ length: bins + 1 }, (_, i) => 0.3 + (0.7 * i) / bins);
  return edges.slice(0, -1).map((from, i) => {
    const to = edges[i + 1];
    const inBin = records.filter((r) => {
      const f = argmax(r.p);
      const v = r.p[f];
      return v >= from && (i === bins - 1 ? v <= to : v < to);
    });
    const n = inBin.length;
    return {
      from,
      to,
      n,
      predicted: n ? inBin.reduce((s, r) => s + r.p[argmax(r.p)], 0) / n : NaN,
      observed: n ? inBin.filter((r) => r.outcome === argmax(r.p)).length / n : NaN,
    };
  });
}

export type { DixonColesFit };
