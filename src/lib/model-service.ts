import "server-only";
import { fitDixonColes, type DixonColesFit } from "./dixon-coles";
import { fetchCompetitionResults, getFootballDataKey, type SeasonResult } from "./football-data";
import { TABLE_COMPETITIONS } from "./leagues";
import {
  decideCalibration,
  reliability,
  summarize,
  walkForward,
  type BacktestRecord,
  type BacktestSummary,
  type Calibration,
  type CalibrationDecision,
} from "./model-evaluation";
import { getSharedCache } from "./shared-cache";

/**
 * Season results → Dixon-Coles fits, backtests and calibration, all cached so the
 * football-data.org free tier (10 requests/minute) and Workers CPU are spent rarely:
 *   - results: shared cache 12 h (served stale for 7 days), failures backed off 10 min;
 *     each request may fetch at most a few uncached leagues (the rest fill in later);
 *   - fits: memoised per instance until the results or the day change;
 *   - backtests: shared cache 24 h, at most a few computed per request;
 *   - calibration: decided from the pooled backtests, shared cache 24 h.
 */

const RESULTS_TTL = 12 * 3600;
const RESULTS_STALE = 7 * 86_400;
const RESULTS_FAIL_TTL = 600;
const BACKTEST_TTL = 24 * 3600;
const CALIBRATION_KEY = "model:calibration:v1";
/** Below this many current-season results, the previous season is added (time-weighted). */
export const MIN_SEASON_RESULTS = 150;
/** Both teams need this many time-weighted games in the fit to use Dixon-Coles. */
export const MIN_WEIGHTED_GAMES = 4;

export interface FetchBudget {
  /** Uncached upstream loads this request may still make. */
  remaining: number;
}

function previousSeasonStart(now: Date): number {
  return (now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1) - 1;
}

/** Cached season results for a competition; null when unavailable (or not loaded yet). */
export async function getLeagueResults(code: string, budget: FetchBudget, now = new Date()): Promise<SeasonResult[] | null> {
  if (!getFootballDataKey()) return null;
  const cache = getSharedCache();
  const key = `fd:results:v1:${code}`;
  const cached = await cache.get<SeasonResult[]>(key);
  if (cached && (cached.freshUntil > Date.now() || budget.remaining <= 0)) return cached.value;
  if (budget.remaining <= 0) return null;
  if (await cache.get<boolean>(`${key}:fail`)) return cached?.value ?? null;
  budget.remaining -= 1;
  try {
    const res = await cache.getOrLoad(key, { ttlSeconds: RESULTS_TTL, staleSeconds: RESULTS_STALE }, async () => {
      const current = await fetchCompetitionResults(code);
      if (current.length >= MIN_SEASON_RESULTS) return current;
      // Early season: add last season, which time decay weights down.
      try {
        const previous = await fetchCompetitionResults(code, previousSeasonStart(now));
        return [...previous, ...current];
      } catch {
        return current;
      }
    });
    return res.value;
  } catch (err) {
    console.error(`[model] results for ${code} unavailable:`, err);
    await cache.set(`${key}:fail`, true, RESULTS_FAIL_TTL, RESULTS_FAIL_TTL);
    return cached?.value ?? null;
  }
}

const fitMemo = new Map<string, DixonColesFit | null>();

/** Dixon-Coles fit as of today, memoised per results set. */
export function getLeagueFit(code: string, results: SeasonResult[], now = new Date()): DixonColesFit | null {
  const day = now.toISOString().slice(0, 10);
  const key = `${code}:${day}:${results.length}:${results[results.length - 1]?.date ?? ""}`;
  if (!fitMemo.has(key)) {
    if (fitMemo.size > 50) fitMemo.clear();
    fitMemo.set(key, fitDixonColes(results, { asOf: now }));
  }
  return fitMemo.get(key) ?? null;
}

/** Shared-cached calibration, if one has been adopted. Never computes. */
export async function getCalibration(): Promise<Calibration | null> {
  const hit = await getSharedCache().get<CalibrationDecision>(CALIBRATION_KEY);
  return hit?.value.adopted && hit.value.calibration ? hit.value.calibration : null;
}

/* ---------------- Accuracy report ---------------- */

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
  /** Leagues whose results or backtest weren't ready this time (fill in on later visits). */
  pending: string[];
  leagues: LeagueAccuracy[];
  pooled: BacktestSummary | null;
  calibration: Omit<CalibrationDecision, "calibration">;
  /** Favourite's predicted probability vs how often it won, by band (raw model). */
  reliability: ReturnType<typeof reliability>;
  method: { halfLifeDays: number; retrainDays: number; minTrain: number };
}

const REPORT_KEY = "model:report:v1";

export async function getModelReport(opts: { maxFetches?: number; maxBacktests?: number } = {}): Promise<ModelReport> {
  const cache = getSharedCache();
  const base = { generatedAt: new Date().toISOString(), method: { halfLifeDays: 120, retrainDays: 7, minTrain: 80 } };
  if (!getFootballDataKey()) {
    return {
      ...base,
      source: "unavailable",
      reason: "Backtests need live results: FOOTBALL_DATA_API_KEY is not configured (demo mode).",
      pending: [],
      leagues: [],
      pooled: null,
      calibration: { adopted: false, holdout: null, reason: "no backtest data" },
      reliability: [],
    };
  }
  const cachedReport = await cache.get<ModelReport>(REPORT_KEY);
  if (cachedReport && cachedReport.freshUntil > Date.now()) return cachedReport.value;

  const fetchBudget: FetchBudget = { remaining: opts.maxFetches ?? 3 };
  let backtestBudget = opts.maxBacktests ?? 3;
  const leagues: LeagueAccuracy[] = [];
  const pending: string[] = [];
  const pooledRecords: BacktestRecord[] = [];

  for (const l of TABLE_COMPETITIONS) {
    const results = await getLeagueResults(l.code, fetchBudget);
    if (!results) {
      pending.push(l.name);
      continue;
    }
    const key = `model:backtest:v1:${l.code}:${results.length}:${results[results.length - 1]?.date ?? ""}`;
    let records = (await cache.get<BacktestRecord[]>(key))?.value ?? null;
    if (!records && backtestBudget > 0) {
      backtestBudget -= 1;
      records = walkForward(results);
      await cache.set(key, records, BACKTEST_TTL, BACKTEST_TTL);
    }
    if (!records) {
      pending.push(l.name);
      continue;
    }
    if (records.length === 0) continue;
    pooledRecords.push(...records);
    leagues.push({ code: l.code, name: l.name, results: results.length, summary: summarize(records) });
  }

  const decision = decideCalibration(pooledRecords);
  await cache.set(CALIBRATION_KEY, decision, BACKTEST_TTL, BACKTEST_TTL);
  const { calibration: _omit, ...calibrationInfo } = decision;
  void _omit;

  const report: ModelReport = {
    ...base,
    source: "live",
    pending,
    leagues,
    pooled: pooledRecords.length ? summarize(pooledRecords) : null,
    calibration: calibrationInfo,
    reliability: reliability(pooledRecords.map((r) => ({ p: r.model, outcome: r.outcome }))),
  };
  // A partial report is kept briefly so later visits fill in the remaining leagues.
  const ttl = pending.length ? 300 : 6 * 3600;
  await cache.set(REPORT_KEY, report, ttl, ttl);
  return report;
}
