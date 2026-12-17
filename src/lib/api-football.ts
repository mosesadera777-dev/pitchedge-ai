import { normalizePosition } from "./player-props";
import type { LayeredCache } from "./edge-cache";
import type { PlayerSeasonStats } from "../types/football";

/**
 * API-Football (api-sports.io) v3 client for season player statistics.
 *
 * The free plan allows 100 requests/day (and a small per-minute burst), so every call
 * goes through:
 *   1. a layered cache (memory → Cloudflare Cache API → optional KV), 12 h fresh and
 *      served stale for up to 3 days if the upstream fails;
 *   2. a daily quota guard fed by the `x-ratelimit-requests-remaining` header, which
 *      stops calling while fewer than DAILY_RESERVE requests remain until UTC midnight;
 *   3. a per-instance per-minute budget;
 *   4. negative caching of failures (plan restrictions, bad key, outages), so a broken
 *      configuration can't burn the quota by retrying on every page view.
 */

export const API_FOOTBALL_BASE_URL = "https://v3.football.api-sports.io";
const TIMEOUT_MS = 8000;

/** football-data.org competition code → API-Football league id. */
export const API_FOOTBALL_LEAGUES: Record<string, number> = { PL: 39, PD: 140, BL1: 78, SA: 135, FL1: 61 };

/** Leaderboards fetched per league, in priority order (scorers matter most). */
export const LEADERBOARDS = ["topscorers", "topyellowcards", "topassists"] as const;
export type Leaderboard = (typeof LEADERBOARDS)[number];

export const STATS_TTL_SECONDS = 12 * 3600;
export const STATS_STALE_SECONDS = 72 * 3600;
export const DAILY_RESERVE = 10;
export const MINUTE_BUDGET = 8;

export type ApiFootballErrorKind = "config" | "quota" | "rate" | "plan" | "auth" | "upstream";

export class ApiFootballError extends Error {
  constructor(message: string, readonly kind: ApiFootballErrorKind) {
    super(message);
    this.name = "ApiFootballError";
  }
}

export function getApiFootballKey(): string | undefined {
  const key = process.env.API_FOOTBALL_KEY?.trim();
  return key ? key : undefined;
}

/** European season start year: Aug 2026 – May 2027 is season 2026. Override with API_FOOTBALL_SEASON. */
export function currentSeason(now: Date = new Date(), override = process.env.API_FOOTBALL_SEASON): number {
  const forced = Number(override);
  if (override && Number.isInteger(forced) && forced >= 2000 && forced <= 2100) return forced;
  const year = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? year : year - 1;
}

export function utcDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function secondsUntilUtcMidnight(ms: number): number {
  const d = new Date(ms);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(60, Math.ceil((next - ms) / 1000));
}

/* ---------------- Response parsing ---------------- */

interface RawStatistics {
  team?: { id?: number; name?: string };
  league?: { id?: number };
  games?: { appearences?: number | null; lineups?: number | null; minutes?: number | null; position?: string | null; rating?: string | null };
  shots?: { total?: number | null; on?: number | null };
  goals?: { total?: number | null; assists?: number | null };
  cards?: { yellow?: number | null; yellowred?: number | null; red?: number | null };
  penalty?: { scored?: number | null; missed?: number | null };
}

export interface RawPlayerEntry {
  player?: { id?: number; name?: string };
  statistics?: RawStatistics[];
}

/**
 * API-Football reports most errors with HTTP 200 and a non-empty `errors` field,
 * e.g. `{ "requests": "You have reached the request limit for the day" }`.
 */
export function classifyErrors(errors: unknown): ApiFootballError | null {
  if (!errors || (Array.isArray(errors) && errors.length === 0)) return null;
  if (typeof errors !== "object") return null;
  const entries = Object.entries(errors as Record<string, unknown>);
  if (entries.length === 0) return null;
  const text = entries.map(([k, v]) => `${k} ${String(v)}`).join(" ").toLowerCase();
  if (text.includes("request limit") || text.startsWith("requests")) {
    return new ApiFootballError("API-Football daily request quota reached", "quota");
  }
  if (text.includes("ratelimit") || text.includes("too many requests")) {
    return new ApiFootballError("API-Football per-minute rate limit reached", "rate");
  }
  if (text.includes("plan") || text.includes("season")) {
    return new ApiFootballError("This season is not included in your API-Football plan", "plan");
  }
  if (text.includes("token") || text.includes("key") || text.includes("access")) {
    return new ApiFootballError("API-Football rejected the API key", "auth");
  }
  return new ApiFootballError("API-Football returned an error", "upstream");
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export function normalizePlayerEntry(entry: RawPlayerEntry, leagueId: number): PlayerSeasonStats | null {
  const id = entry.player?.id;
  const name = entry.player?.name?.trim();
  if (!id || !name) return null;
  const stats = entry.statistics?.find((s) => s.league?.id === leagueId) ?? entry.statistics?.[0];
  if (!stats?.team?.name) return null;
  const rating = Number.parseFloat(stats.games?.rating ?? "");
  const shotsOn = stats.shots?.on;
  return {
    id: `af-${id}`,
    name: name.slice(0, 80),
    teamName: stats.team.name.slice(0, 80),
    position: normalizePosition(stats.games?.position),
    appearances: n(stats.games?.appearences),
    starts: n(stats.games?.lineups),
    minutes: n(stats.games?.minutes),
    goals: n(stats.goals?.total),
    assists: n(stats.goals?.assists),
    shotsOnTarget: typeof shotsOn === "number" ? n(shotsOn) : null,
    yellowCards: n(stats.cards?.yellow),
    redCards: n(stats.cards?.red) + n(stats.cards?.yellowred),
    rating: Number.isFinite(rating) ? Number(rating.toFixed(2)) : null,
    penaltyTaker: n(stats.penalty?.scored) + n(stats.penalty?.missed) > 0,
  };
}

/** Merges leaderboards by player id; the first list a player appears in wins. */
export function mergePlayerLists(lists: PlayerSeasonStats[][]): PlayerSeasonStats[] {
  const byId = new Map<string, PlayerSeasonStats>();
  for (const list of lists) for (const p of list) if (!byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()];
}

/* ---------------- Client ---------------- */

export interface QuotaState {
  day: string;
  remaining: number;
  limit: number | null;
}

export interface ApiFootballDeps {
  key: string | undefined;
  cache: LayeredCache;
  fetchImpl?: typeof fetch;
  now?: () => number;
  dailyReserve?: number;
  minuteBudget?: number;
}

export interface LeagueStatsResult {
  leagueCode: string;
  players: PlayerSeasonStats[];
  /** Oldest fetch time of the leaderboards used (epoch ms). */
  fetchedAt: number | null;
  stale: boolean;
  errors: ApiFootballErrorKind[];
}

const FAILURE_TTL: Record<ApiFootballErrorKind, number> = {
  config: 3600,
  plan: 6 * 3600,
  auth: 3600,
  upstream: 15 * 60,
  quota: 0, // tracked by the quota state instead
  rate: 0, // transient
};

export function createApiFootballClient(deps: ApiFootballDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const reserve = deps.dailyReserve ?? DAILY_RESERVE;
  const minuteBudget = deps.minuteBudget ?? MINUTE_BUDGET;
  const recentCalls: number[] = [];
  const quotaKey = () => `af:quota:${utcDayKey(now())}`;

  async function readQuota(): Promise<QuotaState | null> {
    const entry = await deps.cache.get<QuotaState>(quotaKey());
    return entry?.value ?? null;
  }

  async function writeQuota(remaining: number, limit: number | null) {
    const ttl = secondsUntilUtcMidnight(now());
    await deps.cache.set<QuotaState>(quotaKey(), { day: utcDayKey(now()), remaining, limit }, ttl, ttl);
  }

  function takeMinuteSlot(): boolean {
    const t = now();
    while (recentCalls.length && recentCalls[0] <= t - 60_000) recentCalls.shift();
    if (recentCalls.length >= minuteBudget) return false;
    recentCalls.push(t);
    return true;
  }

  async function call(path: string): Promise<RawPlayerEntry[]> {
    if (!deps.key) throw new ApiFootballError("API_FOOTBALL_KEY is not configured", "config");
    const quota = await readQuota();
    if (quota && quota.remaining <= reserve) {
      throw new ApiFootballError("API-Football daily request quota reached", "quota");
    }
    if (!takeMinuteSlot()) throw new ApiFootballError("API-Football per-minute budget reached", "rate");

    let res: Response;
    try {
      res = await fetchImpl(`${API_FOOTBALL_BASE_URL}${path}`, {
        headers: { "x-apisports-key": deps.key, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ApiFootballError("API-Football unreachable", "upstream");
    }

    const remaining = Number.parseInt(res.headers.get("x-ratelimit-requests-remaining") ?? "", 10);
    const limit = Number.parseInt(res.headers.get("x-ratelimit-requests-limit") ?? "", 10);
    if (Number.isFinite(remaining)) await writeQuota(remaining, Number.isFinite(limit) ? limit : null);

    if (res.status === 429) throw new ApiFootballError("API-Football rate limit reached", "rate");
    if (res.status === 401 || res.status === 403) throw new ApiFootballError("API-Football rejected the API key", "auth");
    if (!res.ok) throw new ApiFootballError(`API-Football responded ${res.status}`, "upstream");

    let body: { errors?: unknown; response?: unknown };
    try {
      body = (await res.json()) as typeof body;
    } catch {
      throw new ApiFootballError("API-Football returned invalid JSON", "upstream");
    }
    const error = classifyErrors(body.errors);
    if (error) {
      if (error.kind === "quota") await writeQuota(0, Number.isFinite(limit) ? limit : null);
      throw error;
    }
    return Array.isArray(body.response) ? (body.response as RawPlayerEntry[]) : [];
  }

  async function leaderboard(board: Leaderboard, leagueCode: string, season: number) {
    const leagueId = API_FOOTBALL_LEAGUES[leagueCode];
    if (!leagueId) throw new ApiFootballError(`Unsupported league ${leagueCode}`, "config");
    const key = `af:v1:${board}:${leagueId}:${season}`;
    const failKey = `af:fail:${board}:${leagueId}:${season}`;

    return deps.cache.getOrLoad(key, { ttlSeconds: STATS_TTL_SECONDS, staleSeconds: STATS_STALE_SECONDS }, async () => {
      const failed = await deps.cache.get<ApiFootballErrorKind>(failKey);
      if (failed) throw new ApiFootballError("Recently failed; backing off", failed.value);
      try {
        const raw = await call(`/players/${board}?league=${leagueId}&season=${season}`);
        return raw.map((e) => normalizePlayerEntry(e, leagueId)).filter((p): p is PlayerSeasonStats => p !== null);
      } catch (err) {
        const kind = err instanceof ApiFootballError ? err.kind : "upstream";
        const ttl = FAILURE_TTL[kind];
        if (ttl > 0) await deps.cache.set(failKey, kind, ttl, ttl);
        throw err;
      }
    });
  }

  /**
   * Loads the leaderboards for several leagues, highest-priority board first across all
   * leagues, so a tight budget still yields goalscorer data everywhere.
   */
  async function leagueStats(leagueCodes: string[], season = currentSeason(new Date(now()))): Promise<LeagueStatsResult[]> {
    const results = new Map<string, { lists: PlayerSeasonStats[][]; times: number[]; stale: boolean; errors: ApiFootballErrorKind[] }>();
    for (const code of leagueCodes) results.set(code, { lists: [], times: [], stale: false, errors: [] });

    for (const board of LEADERBOARDS) {
      await Promise.all(
        leagueCodes.map(async (code) => {
          const r = results.get(code)!;
          try {
            const res = await leaderboard(board, code, season);
            r.lists.push(res.value);
            r.times.push(res.storedAt);
            if (res.state === "stale") r.stale = true;
          } catch (err) {
            r.errors.push(err instanceof ApiFootballError ? err.kind : "upstream");
          }
        })
      );
    }

    return leagueCodes.map((code) => {
      const r = results.get(code)!;
      return {
        leagueCode: code,
        players: mergePlayerLists(r.lists),
        fetchedAt: r.times.length ? Math.min(...r.times) : null,
        stale: r.stale,
        errors: r.errors,
      };
    });
  }

  return { call, leaderboard, leagueStats, readQuota };
}

export type ApiFootballClient = ReturnType<typeof createApiFootballClient>;
