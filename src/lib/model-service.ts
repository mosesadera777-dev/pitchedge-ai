import "server-only";
import { fitDixonColes } from "./dixon-coles";
import { fitEloLink, runElo } from "./elo";
import { fitRestFactors } from "./match-context";
import type { LeagueModel } from "./forecast";

export type { LeagueModel };
import { FDCOUK_BASE_URL, FDCOUK_FILES, enrichResults, parseFdcoukCsv, seasonCode, seasonStartYear, type FdcoukRow, type Probs } from "./fdcouk";
import { fetchCompetitionResults, getFootballDataKey, type SeasonResult } from "./football-data";
import { TABLE_COMPETITIONS } from "./leagues";
import {
  NO_DECISION,
  decideModel,
  finalForecast,
  reliability,
  summarize,
  walkForward,
  type BacktestRecord,
  type BacktestSummary,
  type ModelDecision,
} from "./model-evaluation";
import { getSharedCache } from "./shared-cache";

/**
 * Season results → Dixon-Coles fits, backtests and calibration, all cached so the
 * football-data.org free tier (10 requests/minute) and Workers CPU are spent rarely:
 *   - results: shared cache 12 h (served stale for 7 days), failures backed off 10 min;
 *     each request may fetch at most a few uncached leagues (the rest fill in later);
 *   - fits: memoised per instance until the results or the day change;
 *   - backtests: shared cache 24 h, at most a few computed per request;
 *   - Football-Data.co.uk CSVs (xG, closing odds): shared cache 12 h (stale 7 days),
 *     failures backed off 1 h; static files, at most two per league per refresh;
 *   - decision (xG weight, rest adjustment, Elo blend weight, calibration): from the
 *     pooled backtests on held-out data, shared cache 24 h.
 */

const RESULTS_TTL = 12 * 3600;
const RESULTS_STALE = 7 * 86_400;
const RESULTS_FAIL_TTL = 600;
const BACKTEST_TTL = 24 * 3600;
const DECISION_KEY = "model:decision:v3";
const FDCOUK_TTL = 12 * 3600;
const FDCOUK_STALE = 7 * 86_400;
const FDCOUK_FAIL_TTL = 3600;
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

/* ---------------- Football-Data.co.uk enrichment ---------------- */

export type EnrichedResult = SeasonResult & { homeXg?: number; awayXg?: number; market?: Probs };

/** One season's Football-Data.co.uk rows for a competition; null when unavailable. */
export async function getFdcoukRows(code: string, startYear: number): Promise<FdcoukRow[] | null> {
  const file = FDCOUK_FILES[code];
  if (!file) return null;
  const cache = getSharedCache();
  const key = `fdcouk:v1:${file}:${seasonCode(startYear)}`;
  const cached = await cache.get<FdcoukRow[]>(key);
  if (cached && cached.freshUntil > Date.now()) return cached.value;
  if (await cache.get<boolean>(`${key}:fail`)) return cached?.value ?? null;
  try {
    const res = await cache.getOrLoad(key, { ttlSeconds: FDCOUK_TTL, staleSeconds: FDCOUK_STALE }, async () => {
      const r = await fetch(`${FDCOUK_BASE_URL}/${seasonCode(startYear)}/${file}.csv`, {
        headers: { Accept: "text/csv" },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`Football-Data.co.uk responded ${r.status}`);
      return parseFdcoukCsv(await r.text());
    });
    return res.value;
  } catch (err) {
    console.error(`[model] Football-Data.co.uk ${file} ${seasonCode(startYear)} unavailable:`, err instanceof Error ? err.message : err);
    await cache.set(`${key}:fail`, true, FDCOUK_FAIL_TTL, FDCOUK_FAIL_TTL);
    return cached?.value ?? null;
  }
}

const enrichMemo = new Map<string, { results: EnrichedResult[]; withXg: number }>();

/** Results with xG and closing odds attached where Football-Data.co.uk has the match. */
export async function getEnrichedResults(code: string, results: SeasonResult[]): Promise<{ results: EnrichedResult[]; withXg: number }> {
  const seasons = [...new Set(results.map((r) => seasonStartYear(new Date(r.date))))];
  const rows = (await Promise.all(seasons.map((y) => getFdcoukRows(code, y)))).flatMap((r) => r ?? []);
  if (rows.length === 0) return { results, withXg: 0 };
  const key = `${code}:${results.length}:${results[results.length - 1]?.date ?? ""}:${rows.length}`;
  const hit = enrichMemo.get(key);
  if (hit) return hit;
  if (enrichMemo.size > 50) enrichMemo.clear();
  const e = enrichResults(results, rows);
  const out = { results: e.results, withXg: e.withXg };
  enrichMemo.set(key, out);
  return out;
}

const modelMemo = new Map<string, LeagueModel | null>();

/**
 * Dixon-Coles fit (goals blended with xG at `xgWeight` where known), short-rest factors and
 * Elo, memoised per results set, weight and day.
 */
export function getLeagueModel(code: string, results: EnrichedResult[], now = new Date(), xgWeight = 0): LeagueModel | null {
  const day = now.toISOString().slice(0, 10);
  const withXg = results.filter((r) => r.homeXg !== undefined).length;
  const key = `${code}:${day}:${results.length}:${results[results.length - 1]?.date ?? ""}:${xgWeight}:${withXg}`;
  if (!modelMemo.has(key)) {
    if (modelMemo.size > 50) modelMemo.clear();
    const fit = fitDixonColes(results, { asOf: now, xgWeight });
    if (!fit) modelMemo.set(key, null);
    else {
      const elo = runElo(results);
      modelMemo.set(key, { fit, rest: fitRestFactors(fit, results), elo: { ratings: elo.ratings, link: fitEloLink(elo.history) } });
    }
  }
  return modelMemo.get(key) ?? null;
}

/** Shared-cached model decision (what the backtest adopted). Never computes. */
export async function getModelDecision(): Promise<ModelDecision> {
  return (await getSharedCache().get<ModelDecision>(DECISION_KEY))?.value ?? NO_DECISION;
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

const REPORT_KEY = "model:report:v3";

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
      decision: { xg: NO_DECISION.xg!, rest: NO_DECISION.rest, elo: NO_DECISION.elo, calibration: { adopted: false, holdout: null, reason: "no backtest data" } },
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
    const enriched = await getEnrichedResults(l.code, results);
    const key = `model:backtest:v3:${l.code}:${results.length}:${results[results.length - 1]?.date ?? ""}:${enriched.withXg}`;
    let records = (await cache.get<BacktestRecord[]>(key))?.value ?? null;
    if (!records && backtestBudget > 0) {
      backtestBudget -= 1;
      records = walkForward(enriched.results);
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

  const decision = decideModel(pooledRecords);
  await cache.set(DECISION_KEY, decision, BACKTEST_TTL, BACKTEST_TTL);
  const { calibration: _omit, ...calibrationInfo } = decision.calibration;
  void _omit;

  const report: ModelReport = {
    ...base,
    source: "live",
    pending,
    leagues,
    pooled: pooledRecords.length ? summarize(pooledRecords) : null,
    decision: { xg: decision.xg ?? NO_DECISION.xg!, rest: decision.rest, elo: decision.elo, calibration: calibrationInfo },
    reliability: reliability(pooledRecords.map((r) => ({ p: finalForecast(r, decision), outcome: r.outcome }))),
  };
  // A partial report is kept briefly so later visits fill in the remaining leagues.
  const ttl = pending.length ? 300 : 6 * 3600;
  await cache.set(REPORT_KEY, report, ttl, ttl);
  return report;
}
