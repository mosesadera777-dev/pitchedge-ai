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
import { fitDixonColes, predictScoreline, type DixonColesFit, type MatchResult } from "./dixon-coles";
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
  /** The previous rating-curve model, fed the table as it stood before the match. */
  baseline: Probs;
  /** Home/draw/away frequencies of the training data (the naive reference). */
  baseRate: Probs;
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
  return { n: records.length, model: pick((r) => r.model), baseline: pick((r) => r.baseline), baseRate: pick((r) => r.baseRate) };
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
}

export function walkForward(results: MatchResult[], opts: BacktestOptions = {}): BacktestRecord[] {
  const minTrain = opts.minTrain ?? 80;
  const step = (opts.stepDays ?? 7) * 86_400_000;
  const minTeam = opts.minTeamGames ?? 3;
  const sorted = [...results].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length <= minTrain) return [];

  const records: BacktestRecord[] = [];
  let start = Date.parse(sorted[minTrain].date);
  const end = Date.parse(sorted[sorted.length - 1].date);
  while (start <= end) {
    const asOf = new Date(start);
    const train = sorted.filter((r) => Date.parse(r.date) < start);
    const test = sorted.filter((r) => {
      const t = Date.parse(r.date);
      return t >= start && t < start + step;
    });
    if (test.length && train.length >= minTrain) {
      const fit = fitDixonColes(train, { asOf, halfLifeDays: opts.halfLifeDays, minMatches: minTrain });
      const table = tableStrengths(train);
      const base = baseRates(train);
      if (fit) {
        for (const r of test) {
          const h = table.get(r.homeId);
          const a = table.get(r.awayId);
          if (!h || !a || h.played < minTeam || a.played < minTeam) continue;
          const pred = predictScoreline(fit, r.homeId, r.awayId);
          if (!pred) continue;
          records.push({
            date: r.date,
            outcome: outcomeOf(r),
            model: pred.probs,
            baseline: probabilitiesFromDelta(teamRating(h) - teamRating(a) + HOME_ADVANTAGE),
            baseRate: base,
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

export interface CalibrationDecision {
  adopted: boolean;
  /** Log-loss on the held-out 30%, raw vs calibrated (fitted on the first 70%). */
  holdout: { n: number; raw: number; calibrated: number } | null;
  calibration: Calibration | null;
  reason: string;
}

export const MIN_CALIBRATION_RECORDS = 300;
/** Calibration must beat the raw model on held-out log-loss by at least this much. */
export const MIN_CALIBRATION_GAIN = 0.002;

export function decideCalibration(records: BacktestRecord[]): CalibrationDecision {
  if (records.length < MIN_CALIBRATION_RECORDS) {
    return { adopted: false, holdout: null, calibration: null, reason: `needs ${MIN_CALIBRATION_RECORDS}+ backtest predictions (have ${records.length})` };
  }
  const sorted = [...records].sort((a, b) => a.date.localeCompare(b.date));
  const cut = Math.floor(sorted.length * 0.7);
  const train = sorted.slice(0, cut);
  const test = sorted.slice(cut);
  const cal = fitCalibration(train);
  const raw = score(test.map((r) => ({ p: r.model, outcome: r.outcome }))).logLoss;
  const calibrated = score(test.map((r) => ({ p: calibrate(r.model, cal), outcome: r.outcome }))).logLoss;
  const holdout = { n: test.length, raw, calibrated };
  if (raw - calibrated < MIN_CALIBRATION_GAIN) {
    return { adopted: false, holdout, calibration: null, reason: "did not improve held-out log-loss" };
  }
  return { adopted: true, holdout, calibration: fitCalibration(sorted), reason: "improved held-out log-loss" };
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
