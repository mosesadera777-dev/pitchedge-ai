import "server-only";
import { parseForm } from "./prediction";
import type { MatchStatus, StandingRow } from "../types/football";

const BASE_URL = "https://api.football-data.org/v4";
const TIMEOUT_MS = 8000;

export class FootballDataError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "FootballDataError";
  }
}

export function getFootballDataKey(): string | undefined {
  const key = process.env.FOOTBALL_DATA_API_KEY?.trim();
  return key ? key : undefined;
}

/**
 * Per-instance response cache with in-flight de-duplication. Next's fetch cache is not
 * persisted on Cloudflare Workers without an incremental-cache backend, so this keeps
 * upstream traffic within football-data.org's free-tier rate limit on any runtime.
 */
const responseCache = new Map<string, { expiresAt: number; promise: Promise<unknown> }>();
const MAX_CACHE_ENTRIES = 100;

function fdFetch<T>(path: string, revalidateSeconds: number): Promise<T> {
  const now = Date.now();
  const hit = responseCache.get(path);
  if (hit && hit.expiresAt > now) return hit.promise as Promise<T>;

  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of responseCache) if (v.expiresAt <= now) responseCache.delete(k);
  }
  const promise = fdFetchUncached<T>(path, revalidateSeconds);
  responseCache.set(path, { expiresAt: now + revalidateSeconds * 1000, promise });
  // Never cache failures.
  promise.catch(() => {
    if (responseCache.get(path)?.promise === promise) responseCache.delete(path);
  });
  return promise;
}

/** Test helper. */
export function clearFootballDataCache() {
  responseCache.clear();
}

async function fdFetchUncached<T>(path: string, revalidateSeconds: number): Promise<T> {
  const key = getFootballDataKey();
  if (!key) throw new FootballDataError("FOOTBALL_DATA_API_KEY is not configured", 401);

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      headers: { "X-Auth-Token": key },
      next: { revalidate: revalidateSeconds },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    throw new FootballDataError(timedOut ? "Upstream timed out" : "Upstream unreachable", 504);
  }

  if (!res.ok) {
    const message =
      res.status === 429
        ? "Rate limit reached on football-data.org"
        : res.status === 403
        ? "Competition not included in your football-data.org plan"
        : `football-data.org responded ${res.status}`;
    throw new FootballDataError(message, res.status);
  }
  return (await res.json()) as T;
}

/* ---------- Standings ---------- */

interface RawStandingRow {
  position?: number;
  team?: { id?: number; name?: string; shortName?: string; tla?: string; crest?: string };
  playedGames?: number;
  won?: number;
  draw?: number;
  lost?: number;
  goalsFor?: number;
  goalsAgainst?: number;
  goalDifference?: number;
  points?: number;
  form?: string | null;
}

interface RawStandings {
  competition?: { name?: string };
  standings?: Array<{ type?: string; table?: RawStandingRow[] }>;
}

const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function normalizeStandingRow(r: RawStandingRow, index: number): StandingRow | null {
  if (!r.team?.id || !r.team.name) return null;
  return {
    position: num(r.position, index + 1),
    team: {
      id: r.team.id,
      name: r.team.name,
      shortName: r.team.shortName || r.team.name,
      tla: r.team.tla || r.team.name.slice(0, 3).toUpperCase(),
      crest: r.team.crest,
    },
    playedGames: num(r.playedGames),
    won: num(r.won),
    draw: num(r.draw),
    lost: num(r.lost),
    goalsFor: num(r.goalsFor),
    goalsAgainst: num(r.goalsAgainst),
    goalDifference: num(r.goalDifference),
    points: num(r.points),
    form: parseForm(r.form),
  };
}

export interface CompetitionTables {
  competition: string;
  /** Overall table. */
  table: StandingRow[];
  /** Home-only and away-only tables (empty when the provider doesn't split them). */
  home: StandingRow[];
  away: StandingRow[];
}

const toRows = (rows: RawStandingRow[] | undefined) =>
  (rows ?? []).map(normalizeStandingRow).filter((r): r is StandingRow => r !== null);

/** Overall plus home / away tables in one request (football-data.org returns all three). */
export async function fetchCompetitionTables(leagueCode: string): Promise<CompetitionTables> {
  const data = await fdFetch<RawStandings>(`/competitions/${leagueCode}/standings`, 3600);
  const byType = (type: string) => data.standings?.find((s) => s.type === type)?.table;
  return {
    competition: data.competition?.name ?? leagueCode,
    table: toRows(byType("TOTAL") ?? data.standings?.[0]?.table),
    home: toRows(byType("HOME")),
    away: toRows(byType("AWAY")),
  };
}

export async function fetchStandings(
  leagueCode: string
): Promise<{ competition: string; table: StandingRow[] }> {
  const { competition, table } = await fetchCompetitionTables(leagueCode);
  return { competition, table };
}

/* ---------- Fixtures ---------- */

export interface RawFixture {
  id: number;
  utcDate: string;
  status: string;
  homeTeam?: { id?: number; name?: string; shortName?: string; tla?: string };
  awayTeam?: { id?: number; name?: string; shortName?: string; tla?: string };
  competition?: { code?: string; name?: string };
  score?: {
    duration?: string;
    fullTime?: { home?: number | null; away?: number | null };
    /** Present when a match went to extra time / penalties: the 90-minute score. */
    regularTime?: { home?: number | null; away?: number | null };
  };
  referees?: Array<{ name?: string; type?: string }>;
}

export function mapStatus(raw: string): MatchStatus {
  switch (raw) {
    case "IN_PLAY":
    case "PAUSED":
    case "LIVE":
      return "live";
    case "FINISHED":
    case "AWARDED":
      return "finished";
    case "POSTPONED":
    case "SUSPENDED":
    case "CANCELLED":
      return "postponed";
    default:
      return "scheduled";
  }
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export async function fetchFixtures(days: number): Promise<RawFixture[]> {
  const from = new Date();
  const to = new Date(from);
  to.setUTCDate(from.getUTCDate() + days);
  const data = await fdFetch<{ matches?: RawFixture[] }>(
    `/matches?dateFrom=${isoDate(from)}&dateTo=${isoDate(to)}`,
    900
  );
  return (data.matches ?? []).filter((m) => typeof m.id === "number" && typeof m.utcDate === "string");
}

/* ---------- Results (settlement) ---------- */

const RESULTS_BATCH = 25;
const RESULTS_TTL_SECONDS = 120;

/**
 * Official results for specific fixtures, batched through `/matches?ids=` so settling a
 * whole ledger costs one request per {@link RESULTS_BATCH} fixtures. Results are cached
 * briefly so repeated admin clicks or archive reads don't re-hit the upstream.
 */
export async function fetchMatchResults(ids: number[]): Promise<Map<number, RawFixture>> {
  const unique = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b);
  const out = new Map<number, RawFixture>();
  for (let i = 0; i < unique.length; i += RESULTS_BATCH) {
    const batch = unique.slice(i, i + RESULTS_BATCH);
    const data = await fdFetch<{ matches?: RawFixture[] }>(`/matches?ids=${batch.join(",")}`, RESULTS_TTL_SECONDS);
    for (const m of data.matches ?? []) {
      if (typeof m.id === "number" && typeof m.status === "string") out.set(m.id, m);
    }
  }
  return out;
}

/* ---------- Season results (model fitting) ---------- */

export interface SeasonResult {
  id: number;
  date: string;
  homeId: number;
  awayId: number;
  homeName: string;
  awayName: string;
  homeGoals: number;
  awayGoals: number;
}

/** 90-minute score of a finished match (regular time when it went to extra time). */
export function ninetyMinuteScore(m: RawFixture): { home: number; away: number } | null {
  const s = m.score?.regularTime && typeof m.score.regularTime.home === "number" ? m.score.regularTime : m.score?.fullTime;
  return typeof s?.home === "number" && typeof s?.away === "number" ? { home: s.home, away: s.away } : null;
}

export function toSeasonResults(matches: RawFixture[]): SeasonResult[] {
  const out: SeasonResult[] = [];
  for (const m of matches) {
    if (m.status !== "FINISHED" || !m.homeTeam?.id || !m.awayTeam?.id) continue;
    const s = ninetyMinuteScore(m);
    if (!s) continue;
    out.push({
      id: m.id,
      date: m.utcDate,
      homeId: m.homeTeam.id,
      awayId: m.awayTeam.id,
      homeName: m.homeTeam.shortName || m.homeTeam.name || "Home",
      awayName: m.awayTeam.shortName || m.awayTeam.name || "Away",
      homeGoals: s.home,
      awayGoals: s.away,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Finished league matches of a competition (current season, or `season` = start year). */
export async function fetchCompetitionResults(leagueCode: string, season?: number): Promise<SeasonResult[]> {
  const q = season ? `&season=${season}` : "";
  const data = await fdFetch<{ matches?: RawFixture[] }>(`/competitions/${leagueCode}/matches?status=FINISHED${q}`, 6 * 3600);
  return toSeasonResults(data.matches ?? []);
}
