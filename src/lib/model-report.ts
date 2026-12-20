/**
 * Builds the public accuracy report (and the model decision it implies) from walk-forward
 * backtest records. Pure: used by the site and by scripts/backtest.ts, which runs the
 * CPU-heavy backtest in GitHub Actions instead of a Worker request.
 */
import { fitDixonColes, type MatchResult } from "./dixon-coles";
import { fitEloLink, runElo } from "./elo";
import type { LeagueModel } from "./forecast";
import { fitRestFactors } from "./match-context";
import {
  NO_DECISION,
  decideModel,
  finalForecast,
  reliability,
  summarize,
  type BacktestRecord,
  type BacktestSummary,
  type ModelDecision,
} from "./model-evaluation";

export interface LeagueAccuracy {
  code: string;
  name: string;
  results: number;
  summary: BacktestSummary;
}

export interface ModelReport {
  source: "live" | "unavailable";
  reason?: string;
  generatedAt: string;
  /** Leagues whose results or backtest weren't available for this report. */
  pending: string[];
  leagues: LeagueAccuracy[];
  pooled: BacktestSummary | null;
  /** What the backtest adopted (calibration map omitted). */
  decision: {
    xg: NonNullable<ModelDecision["xg"]>;
    rest: ModelDecision["rest"];
    elo: ModelDecision["elo"];
    calibration: Omit<ModelDecision["calibration"], "calibration">;
  };
  /** Favourite's predicted probability vs how often it won, by band (final forecast). */
  reliability: ReturnType<typeof reliability>;
  method: { halfLifeDays: number; retrainDays: number; minTrain: number };
}

export const REPORT_METHOD = { halfLifeDays: 120, retrainDays: 7, minTrain: 80 } as const;

export interface LeagueBacktest {
  code: string;
  name: string;
  results: number;
  records: BacktestRecord[];
}

export function unavailableReport(reason: string, now = new Date()): ModelReport {
  return {
    source: "unavailable",
    reason,
    generatedAt: now.toISOString(),
    method: { ...REPORT_METHOD },
    pending: [],
    leagues: [],
    pooled: null,
    decision: { xg: NO_DECISION.xg!, rest: NO_DECISION.rest, elo: NO_DECISION.elo, calibration: { adopted: false, holdout: null, reason: "no backtest data" } },
    reliability: [],
  };
}

export function buildModelReport(backtests: LeagueBacktest[], pending: string[], now = new Date()): { report: ModelReport; decision: ModelDecision } {
  const pooledRecords: BacktestRecord[] = [];
  const leagues: LeagueAccuracy[] = [];
  for (const b of backtests) {
    if (b.records.length === 0) continue;
    pooledRecords.push(...b.records);
    leagues.push({ code: b.code, name: b.name, results: b.results, summary: summarize(b.records) });
  }
  const decision = decideModel(pooledRecords);
  const { calibration: _omit, ...calibrationInfo } = decision.calibration;
  void _omit;
  const report: ModelReport = {
    source: "live",
    generatedAt: now.toISOString(),
    method: { ...REPORT_METHOD },
    pending,
    leagues,
    pooled: pooledRecords.length ? summarize(pooledRecords) : null,
    decision: { xg: decision.xg ?? NO_DECISION.xg!, rest: decision.rest, elo: decision.elo, calibration: calibrationInfo },
    reliability: reliability(pooledRecords.map((r) => ({ p: finalForecast(r, decision), outcome: r.outcome }))),
  };
  return { report, decision };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Loose shape check: enough to reject anything that isn't a backtest report. */
export function isReportPayload(v: unknown): v is { report: ModelReport; decision: ModelDecision } {
  if (!isObject(v) || !isObject(v.report) || !isObject(v.decision)) return false;
  const r = v.report;
  const d = v.decision;
  return (
    r.source === "live" &&
    typeof r.generatedAt === "string" &&
    Array.isArray(r.leagues) &&
    Array.isArray(r.pending) &&
    Array.isArray(r.reliability) &&
    isObject(r.decision) &&
    isObject(d.calibration) &&
    isObject(d.rest) &&
    isObject(d.elo)
  );
}


/** Dixon-Coles fit (goals blended with xG at `xgWeight`), short-rest factors and Elo for one league. */
export function buildLeagueModel(results: MatchResult[], now: Date, xgWeight: number): LeagueModel | null {
  const fit = fitDixonColes(results, { asOf: now, xgWeight });
  if (!fit) return null;
  const elo = runElo(results);
  return { fit, rest: fitRestFactors(fit, results), elo: { ratings: elo.ratings, link: fitEloLink(elo.history) } };
}

/** League models fitted by the scheduled job, so Worker requests needn't refit them. */
export interface StoredLeagueModels {
  generatedAt: string;
  leagues: Record<string, { results: number; lastDate: string; model: LeagueModel }>;
}

export function isStoredLeagueModels(v: unknown): v is StoredLeagueModels {
  if (!isObject(v) || typeof v.generatedAt !== "string" || !isObject(v.leagues)) return false;
  return Object.values(v.leagues).every(
    (l) => isObject(l) && typeof l.results === "number" && isObject(l.model) && isObject(l.model.fit) && isObject(l.model.fit.attack) && isObject(l.model.elo)
  );
}
