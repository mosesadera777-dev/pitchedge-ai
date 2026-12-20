import "server-only";
import type { LeagueModel } from "./forecast";

export type { LeagueModel };
import { FDCOUK_BASE_URL, FDCOUK_FILES, enrichResults, parseFdcoukCsv, seasonCode, seasonStartYear, type FdcoukRow, type Probs } from "./fdcouk";
import { fetchCompetitionResults, getFootballDataKey, type SeasonResult } from "./football-data";
import { TABLE_COMPETITIONS } from "./leagues";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "./db";
import { NO_DECISION, walkForward, type ModelDecision } from "./model-evaluation";
import {
  buildLeagueModel,
  buildModelReport,
  unavailableReport,
  type LeagueBacktest,
  type ModelReport,
  type StoredLeagueModels,
} from "./model-report";
import type { Sql } from "./settlement-service";
import { getSharedCache } from "./shared-cache";

/**
 * Season results → Dixon-Coles fits, backtests and calibration, all cached so the
 * football-data.org free tier (10 requests/minute) and Workers CPU are spent rarely.
 * The walk-forward backtest, the model decision and the daily league fits are computed
 * by the "Model backtest" GitHub workflow (scripts/backtest.ts) and stored in Postgres;
 * requests only read them (fitting in-request only when no fresh stored fit exists):
 *   - results: shared cache 12 h (served stale for 7 days), failures backed off 10 min;
 *     each request may fetch at most a few uncached leagues (the rest fill in later);
 *   - fits: memoised per instance until the results or the day change;
 *   - Football-Data.co.uk CSVs (xG, closing odds): shared cache 12 h (stale 7 days),
 *     failures backed off 1 h; static files, at most two per league per refresh;
 *   - decision (xG weight, rest adjustment, Elo blend weight, calibration): from the
 *     pooled backtests on held-out data, stored by the workflow, shared cache 1 h.
 */

const RESULTS_TTL = 12 * 3600;
const RESULTS_STALE = 7 * 86_400;
const RESULTS_FAIL_TTL = 600;
const DECISION_KEY = "model:decision:v4";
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
    modelMemo.set(key, buildLeagueModel(results, now, xgWeight));
  }
  return modelMemo.get(key) ?? null;
}


/* ---------------- Accuracy report ---------------- */

export type { LeagueAccuracy, ModelReport } from "./model-report";

const REPORT_KEY = "model:report:v4";
/** How long a stored report / decision is served from the shared cache before re-reading Postgres. */
const STORED_TTL = 3600;
const MISSING_TTL = 600;

async function ensureReportTable(sql: Sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS model_reports (
      key        TEXT        PRIMARY KEY,
      value      JSONB       NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
}

/** A stored row from model_reports (null when missing, unreadable or no database). */
async function readStored<T>(key: string): Promise<T | null> {
  if (!isDatabaseConfigured()) return null;
  try {
    const rows = await (getDb() as unknown as Sql)`SELECT value FROM model_reports WHERE key = ${key}`;
    return (rows[0]?.value as T | undefined) ?? null;
  } catch (err) {
    if (!isSchemaMissingError(err)) console.error("[model] reading stored report failed:", err);
    return null;
  }
}

/**
 * The model decision (xG weight, rest adjustment, Elo blend, calibration) adopted by the
 * latest backtest. Read from Postgres (via the shared cache); never computes.
 */
export async function getModelDecision(): Promise<ModelDecision> {
  const cache = getSharedCache();
  const hit = await cache.get<ModelDecision | null>(DECISION_KEY);
  if (hit) return hit.value ?? NO_DECISION;
  const stored = await readStored<ModelDecision>("decision");
  await cache.set(DECISION_KEY, stored, stored ? STORED_TTL : MISSING_TTL, stored ? 6 * STORED_TTL : 0);
  return stored ?? NO_DECISION;
}

/**
 * The public accuracy report. The walk-forward backtest is far too CPU-heavy for a Worker
 * request, so it runs daily in GitHub Actions (scripts/backtest.ts) and is stored here;
 * requests only read it.
 */
export async function getModelReport(): Promise<ModelReport> {
  if (!getFootballDataKey()) return unavailableReport("Backtests need live results: FOOTBALL_DATA_API_KEY is not configured (demo mode).");
  const cache = getSharedCache();
  const hit = await cache.get<ModelReport | null>(REPORT_KEY);
  if (hit?.value) return hit.value;
  const stored = await readStored<ModelReport>("report");
  if (stored) {
    await cache.set(REPORT_KEY, stored, STORED_TTL, 6 * STORED_TTL);
    return stored;
  }
  return unavailableReport(
    isDatabaseConfigured()
      ? "The backtest runs once a day; the first report appears after its next run."
      : "Backtest reports are stored in the database: DATABASE_URL is not configured."
  );
}

const MODELS_KEY = "model:stored-models:v1";
/** Stored fits older than this are ignored (the job runs daily; refit in-request instead). */
const MODELS_MAX_AGE_MS = 36 * 3600_000;

/**
 * League models fitted by the scheduled job (null when missing or stale). Using them keeps
 * Dixon-Coles fitting (about 10 ms of CPU per league) out of Worker requests.
 */
export async function getStoredLeagueModels(now = new Date()): Promise<StoredLeagueModels["leagues"] | null> {
  const cache = getSharedCache();
  const hit = await cache.get<StoredLeagueModels | null>(MODELS_KEY);
  let stored = hit ? hit.value : undefined;
  if (stored === undefined) {
    stored = await readStored<StoredLeagueModels>("models");
    await cache.set(MODELS_KEY, stored, stored ? STORED_TTL : MISSING_TTL, stored ? 6 * STORED_TTL : 0);
  }
  if (!stored || now.getTime() - Date.parse(stored.generatedAt) > MODELS_MAX_AGE_MS) return null;
  return stored.leagues;
}

/** Stores a report, its decision and (optionally) fitted league models from the scheduled job. */
export async function saveModelReport(report: ModelReport, decision: ModelDecision, models?: StoredLeagueModels): Promise<void> {
  const sql = getDb() as unknown as Sql;
  await ensureReportTable(sql);
  const payload = JSON.stringify([
    { key: "report", value: report },
    { key: "decision", value: decision },
    ...(models ? [{ key: "models", value: models }] : []),
  ]);
  await sql`
    INSERT INTO model_reports (key, value, updated_at)
    SELECT x.key, x.value, now() FROM jsonb_to_recordset(${payload}::jsonb) AS x(key TEXT, value JSONB)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at
  `;
  const cache = getSharedCache();
  await cache.set(REPORT_KEY, report, STORED_TTL, 6 * STORED_TTL);
  await cache.set(DECISION_KEY, decision, STORED_TTL, 6 * STORED_TTL);
  if (models) await cache.set(MODELS_KEY, models, STORED_TTL, 6 * STORED_TTL);
}

export interface BacktestInput {
  code: string;
  name: string;
  results: EnrichedResult[];
}

/**
 * One league's season results (with xG / closing odds where available), for the scheduled
 * backtest. Null while they aren't loaded yet (football-data.org allows 10 requests a minute,
 * so a call fetches at most two uncached files); the caller retries.
 */
export async function getBacktestInput(code: string): Promise<BacktestInput | null> {
  const league = TABLE_COMPETITIONS.find((l) => l.code === code);
  if (!league || !getFootballDataKey()) return null;
  const results = await getLeagueResults(code, { remaining: 2 });
  if (!results) return null;
  const enriched = await getEnrichedResults(code, results);
  return { code, name: league.name, results: enriched.results };
}

/** Builds a report in-process (tests and local runs; far too slow for a Worker request). */
export async function computeModelReport(): Promise<{ report: ModelReport; decision: ModelDecision }> {
  const backtests: LeagueBacktest[] = [];
  const pending: string[] = [];
  for (const l of TABLE_COMPETITIONS) {
    const input = await getBacktestInput(l.code);
    if (!input) {
      pending.push(l.name);
      continue;
    }
    backtests.push({ code: l.code, name: l.name, results: input.results.length, records: walkForward(input.results) });
  }
  return buildModelReport(backtests, pending);
}
