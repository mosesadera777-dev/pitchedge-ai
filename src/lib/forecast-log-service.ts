import "server-only";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "./db";
import { fetchMatchResults, type RawFixture } from "./football-data";
import { buildLiveTrackRecord, emptyLiveTrackRecord, rowsFromMatches, type GradedForecast, type LiveTrackRecord } from "./forecast-log";
import { fixtureVerdict, footballDataId } from "./settlement";
import type { Sql } from "./settlement-service";
import { getSharedCache } from "./shared-cache";
import type { FootballMatch } from "../types/football";
import type { Probs } from "./model-evaluation";

export interface ForecastLogDeps {
  sql?: Sql;
  fetchResults?: (ids: number[]) => Promise<Map<number, RawFixture>>;
  now?: () => Date;
}

const resolve = (deps: ForecastLogDeps) => ({
  sql: deps.sql ?? (getDb() as unknown as Sql),
  fetchResults: deps.fetchResults ?? fetchMatchResults,
  now: (deps.now ?? (() => new Date()))(),
});

/** At most one log write per this many seconds per cache scope, however busy the site is. */
export const LOG_INTERVAL_SECONDS = 20 * 60;
const LOG_MARKER = "forecast-log:last-write:v1";
/** Grading checks are claimed at most this often per fixture. */
export const GRADE_INTERVAL_MINUTES = 15;
const MIN_MINUTES_AFTER_KICKOFF = 115;
const MAX_GRADE_PER_RUN = 60;
/** Track-record window. */
export const TRACK_RECORD_DAYS = 365;
const MAX_ROWS = 5000;

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ""));

/**
 * Upserts the current pre-kickoff forecast for every live scheduled fixture. Rows stop
 * changing at kickoff, so the stored forecast is the last one made before the match.
 * Throttled through the shared cache; returns the number of rows written (0 if skipped).
 */
export async function logForecasts(matches: FootballMatch[], deps: ForecastLogDeps = {}, opts: { force?: boolean } = {}): Promise<number> {
  if (!deps.sql && !isDatabaseConfigured()) return 0;
  const { sql, now } = resolve(deps);
  const rows = rowsFromMatches(matches, now);
  if (rows.length === 0) return 0;
  const cache = getSharedCache();
  if (!opts.force && (await cache.get(LOG_MARKER))) return 0;
  await cache.set(LOG_MARKER, now.toISOString(), LOG_INTERVAL_SECONDS, 0);

  const payload = JSON.stringify(
    rows.map((r) => ({
      match_id: r.matchId,
      kickoff: r.kickoff,
      home: r.home,
      away: r.away,
      league_code: r.leagueCode,
      league: r.league,
      model: r.model,
      model_version: r.modelVersion,
      p_home: r.probs.home,
      p_draw: r.probs.draw,
      p_away: r.probs.away,
      pick: r.pick,
      confidence: Math.round(r.confidence),
      context: r.context,
    }))
  );
  const nowIso = now.toISOString();
  await sql`
    INSERT INTO forecast_log (match_id, kickoff, home, away, league_code, league, model, model_version,
      p_home, p_draw, p_away, first_p_home, first_p_draw, first_p_away, pick, confidence, context, logged_at, updated_at)
    SELECT x.match_id, x.kickoff, x.home, x.away, x.league_code, x.league, x.model, x.model_version,
      x.p_home, x.p_draw, x.p_away, x.p_home, x.p_draw, x.p_away, x.pick, x.confidence, x.context, ${nowIso}, ${nowIso}
    FROM jsonb_to_recordset(${payload}::jsonb) AS x(
      match_id TEXT, kickoff TIMESTAMPTZ, home TEXT, away TEXT, league_code TEXT, league TEXT, model TEXT,
      model_version TEXT, p_home DOUBLE PRECISION, p_draw DOUBLE PRECISION, p_away DOUBLE PRECISION,
      pick TEXT, confidence INTEGER, context JSONB)
    ON CONFLICT (match_id) DO UPDATE SET
      kickoff = EXCLUDED.kickoff, model = EXCLUDED.model, model_version = EXCLUDED.model_version,
      p_home = EXCLUDED.p_home, p_draw = EXCLUDED.p_draw, p_away = EXCLUDED.p_away,
      pick = EXCLUDED.pick, confidence = EXCLUDED.confidence, context = EXCLUDED.context,
      updated_at = EXCLUDED.updated_at
    WHERE forecast_log.outcome IS NULL AND forecast_log.kickoff > ${nowIso}
  `;
  return rows.length;
}

/**
 * Grades logged forecasts whose fixtures should have finished, from official scores.
 * Rows are claimed atomically (last_checked_at) so concurrent readers don't duplicate
 * upstream calls. Fixtures postponed or moved past 48 h are voided (not scored).
 */
export async function gradeForecasts(deps: ForecastLogDeps = {}): Promise<{ checked: number; graded: number }> {
  const { sql, fetchResults, now } = resolve(deps);
  const nowIso = now.toISOString();
  const staleBefore = new Date(now.getTime() - GRADE_INTERVAL_MINUTES * 60_000).toISOString();
  const firstFinish = new Date(now.getTime() - MIN_MINUTES_AFTER_KICKOFF * 60_000).toISOString();
  const claimed = await sql`
    UPDATE forecast_log SET last_checked_at = ${nowIso}
    WHERE match_id IN (
      SELECT match_id FROM forecast_log
      WHERE outcome IS NULL AND kickoff <= ${firstFinish}
        AND (last_checked_at IS NULL OR last_checked_at <= ${staleBefore})
      ORDER BY kickoff ASC
      LIMIT ${MAX_GRADE_PER_RUN}
    )
    RETURNING match_id, kickoff
  `;
  if (claimed.length === 0) return { checked: 0, graded: 0 };
  const ids = claimed.map((r) => footballDataId(String(r.match_id))).filter((id): id is number => id !== null);
  const results = ids.length ? await fetchResults(ids) : new Map<number, RawFixture>();
  let graded = 0;
  for (const r of claimed) {
    const id = footballDataId(String(r.match_id));
    const fixture = id ? results.get(id) : undefined;
    if (!fixture) continue;
    const verdict = fixtureVerdict(fixture, iso(r.kickoff), now);
    if (verdict.state === "pending") continue;
    if (verdict.state === "void") {
      await sql`UPDATE forecast_log SET outcome = 'void', graded_at = ${nowIso} WHERE match_id = ${String(r.match_id)}`;
    } else {
      const { home, away } = verdict.score;
      const outcome = home > away ? "home" : home < away ? "away" : "draw";
      await sql`
        UPDATE forecast_log SET home_goals = ${home}, away_goals = ${away}, outcome = ${outcome}, graded_at = ${nowIso}
        WHERE match_id = ${String(r.match_id)}
      `;
    }
    graded += 1;
  }
  return { checked: claimed.length, graded };
}

/** Public track record of graded forecasts (grading lazily when a check is due). */
export async function getLiveTrackRecord(deps: ForecastLogDeps = {}): Promise<LiveTrackRecord> {
  if (!deps.sql && !isDatabaseConfigured()) return emptyLiveTrackRecord(false);
  const { sql, now } = resolve(deps);
  try {
    try {
      await gradeForecasts(deps);
    } catch (err) {
      if (isSchemaMissingError(err)) throw err;
      console.error("[forecast-log] grading failed:", err);
    }
    const since = new Date(now.getTime() - TRACK_RECORD_DAYS * 86_400_000).toISOString();
    const rows = await sql`
      SELECT match_id, kickoff, home, away, league_code, league, model, model_version,
             p_home, p_draw, p_away, pick, home_goals, away_goals,
             context->'features'->'clubElo' AS club_elo
      FROM forecast_log
      WHERE outcome IN ('home', 'draw', 'away') AND kickoff >= ${since}
      ORDER BY kickoff DESC
      LIMIT ${MAX_ROWS}
    `;
    const pendingRows = await sql`SELECT count(*)::int AS n FROM forecast_log WHERE outcome IS NULL`;
    const graded: GradedForecast[] = rows.map((r) => ({
      matchId: String(r.match_id),
      kickoff: iso(r.kickoff),
      home: String(r.home),
      away: String(r.away),
      leagueCode: String(r.league_code),
      league: String(r.league),
      model: String(r.model),
      modelVersion: String(r.model_version),
      probs: { home: num(r.p_home), draw: num(r.p_draw), away: num(r.p_away) },
      pick: String(r.pick),
      homeGoals: num(r.home_goals),
      awayGoals: num(r.away_goals),
      ...(r.club_elo && typeof r.club_elo === "object"
        ? { clubElo: { home: num((r.club_elo as Probs).home), draw: num((r.club_elo as Probs).draw), away: num((r.club_elo as Probs).away) } }
        : {}),
    }));
    return buildLiveTrackRecord(graded, num(pendingRows[0]?.n), now);
  } catch (err) {
    if (isSchemaMissingError(err)) return emptyLiveTrackRecord(true, "The forecast log isn't set up yet: run db/schema.sql against your database.");
    throw err;
  }
}

const TRACK_RECORD_CACHE_KEY = "model:track-record:v1";
export const TRACK_RECORD_TTL_SECONDS = 600;

/** The live track record through the shared cache (database read at most every 10 minutes). */
export async function getCachedLiveTrackRecord(): Promise<LiveTrackRecord> {
  const { value } = await getSharedCache().getOrLoad(
    TRACK_RECORD_CACHE_KEY,
    { ttlSeconds: TRACK_RECORD_TTL_SECONDS, staleSeconds: 6 * 3600 },
    () => getLiveTrackRecord()
  );
  return value;
}
