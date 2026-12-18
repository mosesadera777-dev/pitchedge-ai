import "server-only";
import {
  ApiFootballError,
  chooseTeam,
  createApiFootballClient,
  currentSeason,
  getApiFootballKey,
  parseHeadToHead,
  parseTeamStanding,
  teamSearchTerm,
  type ApiFootballClient,
  type RawFixtureEntry,
  type RawLeagueStandings,
  type RawTeamSearchEntry,
  type TeamRef,
  type TeamSeasonStanding,
} from "./api-football";
import type { LayeredCache } from "./edge-cache";
import type { CompetitionTables } from "./football-data";
import { venueFromStanding, type HeadToHead, type TeamProfile } from "./jackpot-model";
import { normalizeTeamName, teamCoresMatch, teamNamesMatch } from "./player-props";
import { strengthFromStanding } from "./prediction";
import { getSharedCache } from "./shared-cache";
import type { StandingRow } from "../types/football";

/**
 * Finds real data for any team named in a jackpot:
 *   1. football-data.org tables (top five + Eredivisie, Primeira Liga, Championship,
 *      Brasileirão), with home-only and away-only tables;
 *   2. otherwise API-Football (any league it covers: Segunda División, League Two,
 *      Liga I, Pro League, National…): team search → the team's league row with
 *      overall / home / away records and form, plus head-to-head when both sides resolve.
 *
 * Every API-Football answer is cached (team ids 30 days, standings 12 h, head-to-head
 * 24 h, "not found" 7 days), each analysis may make at most `maxCalls` upstream calls,
 * and lookups stop while fewer than JACKPOT_DAILY_RESERVE requests remain in the day,
 * so jackpots can't starve player props or burn the free quota.
 */

export const JACKPOT_DAILY_RESERVE = 30;
export const DEFAULT_MAX_CALLS_PER_ANALYSIS = 12;
/**
 * Longest an analysis will wait, in total, for API-Football's per-minute window to free a
 * slot (free plan: 10 requests/min; the jackpot client uses at most 5 of them). Lookups
 * that would need longer are deferred — never sent to hit the limit.
 */
export const DEFAULT_MAX_WAIT_MS = 20_000;
const TEAM_TTL = 30 * 86_400;
const TEAM_MISS_TTL = 7 * 86_400;
const STANDING_TTL = 12 * 3600;
const STANDING_STALE = 3 * 86_400;
const H2H_TTL = 24 * 3600;
const H2H_STALE = 7 * 86_400;

export interface LoadedTable {
  code: string;
  name: string;
  country: string;
  tables: CompetitionTables;
}

export interface ResolvedTeam {
  profile: TeamProfile;
  /** Human-readable data source, e.g. "API-Football (Segunda División)". */
  source: string;
  /** API-Football id when known (enables head-to-head). */
  apiFootballId?: number;
}

export type LookupResult = { team: ResolvedTeam } | { team: null; gap: string };

export interface TeamResolverDeps {
  tables: LoadedTable[];
  api: ApiFootballClient | null;
  cache: LayeredCache;
  season: number;
  /** Also try the next season (calendar-year leagues in the first half of the year). */
  altSeason?: number;
  maxCalls?: number;
  /** Why live lookups are off (e.g. demo mode); used as the gap when `api` is null. */
  offlineReason?: string;
  /** Total time this analysis may wait for per-minute slots (default DEFAULT_MAX_WAIT_MS). */
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ResolveOptions {
  /** Wait (within the analysis's budget) for a per-minute slot; false = only use a free slot now. */
  wait?: boolean;
}

/** Thrown internally when this analysis has spent its upstream budget. */
class BudgetSpent extends Error {}
/** Thrown internally when a call would exceed the per-minute limit; the lookup is deferred. */
class Deferred extends Error {}

const nameScore = (candidate: string, wanted: string) =>
  normalizeTeamName(candidate) === normalizeTeamName(wanted) ? 2 : teamCoresMatch(candidate, wanted) ? 1.5 : teamNamesMatch(candidate, wanted) ? 1 : 0;

/** Best row for a team name across the loaded football-data.org tables. */
export function findInTables(tables: LoadedTable[], name: string): { table: LoadedTable; row: StandingRow } | null {
  let best: { table: LoadedTable; row: StandingRow; score: number } | null = null;
  for (const t of tables) {
    for (const row of t.tables.table) {
      const score = Math.max(nameScore(row.team.name, name), nameScore(row.team.shortName, name));
      if (score > 0 && (!best || score > best.score)) best = { table: t, row, score };
    }
  }
  return best ? { table: best.table, row: best.row } : null;
}

export function profileFromTables(hit: { table: LoadedTable; row: StandingRow }, displayName: string): TeamProfile {
  const id = hit.row.team.id;
  return {
    name: displayName,
    league: hit.table.name,
    country: hit.table.country,
    provider: "football-data.org",
    overall: strengthFromStanding(hit.row),
    home: venueFromStanding(hit.table.tables.home.find((r) => r.team.id === id)),
    away: venueFromStanding(hit.table.tables.away.find((r) => r.team.id === id)),
  };
}

export function profileFromApiStanding(s: TeamSeasonStanding, displayName: string): TeamProfile {
  return {
    name: displayName,
    league: s.league,
    country: s.country ?? undefined,
    provider: "API-Football",
    overall: s.overall,
    home: s.home ?? undefined,
    away: s.away ?? undefined,
  };
}

function gapFor(err: unknown): string {
  if (err instanceof BudgetSpent) return "lookup budget for this analysis used up — run it again in a minute to fill the rest from cache";
  if (err instanceof Deferred) return "lookup deferred to stay within API-Football's 10 requests/minute free limit — run it again in a minute to fill it in";
  if (err instanceof ApiFootballError) {
    switch (err.kind) {
      case "config":
        return "API_FOOTBALL_KEY is not configured, so teams outside the football-data.org leagues can't be looked up";
      case "quota":
        return "API-Football daily quota is nearly used up (kept in reserve for other features)";
      case "rate":
        return "lookup deferred to stay within API-Football's 10 requests/minute free limit — run it again in a minute to fill it in";
      case "plan":
        return "the current season isn't included in your API-Football plan (set API_FOOTBALL_SEASON or upgrade)";
      case "auth":
        return "API-Football rejected the API key";
      default:
        return "API-Football is unavailable right now";
    }
  }
  return "team data lookup failed";
}

export function createTeamResolver(deps: TeamResolverDeps) {
  const maxCalls = deps.maxCalls ?? DEFAULT_MAX_CALLS_PER_ANALYSIS;
  const maxWait = deps.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let calls = 0;
  let waited = 0;
  let deferred = 0;

  async function upstream<T>(path: string, wait: boolean): Promise<T[]> {
    if (!deps.api) throw new ApiFootballError("API_FOOTBALL_KEY is not configured", "config");
    if (calls >= maxCalls) throw new BudgetSpent("budget");
    // Pace rather than trip the per-minute limit: wait for a slot while the budget allows.
    const w = deps.api.minuteWaitMs?.() ?? 0;
    if (w > 0) {
      if (!wait || waited + w > maxWait) throw new Deferred("per-minute");
      waited += w;
      await sleep(w);
    }
    calls += 1;
    try {
      return await deps.api.call<T>(path);
    } catch (err) {
      // Another instance used the shared window (HTTP 429): defer, don't report an error.
      if (err instanceof ApiFootballError && err.kind === "rate") throw new Deferred("per-minute");
      throw err;
    }
  }

  async function findTeamRef(name: string, countryHint: string | null | undefined, wait: boolean): Promise<TeamRef | null> {
    const term = teamSearchTerm(name);
    if (!term) return null;
    const key = `af:team:v1:${normalizeTeamName(term)}`;
    const cached = await deps.cache.get<TeamRef | { none: true }>(key);
    if (cached) return "none" in cached.value ? null : cached.value;
    const entries = await upstream<RawTeamSearchEntry>(`/teams?search=${encodeURIComponent(term)}`, wait);
    const ref = chooseTeam(entries, name, countryHint);
    await deps.cache.set(key, ref ?? { none: true }, ref ? TEAM_TTL : TEAM_MISS_TTL, ref ? TEAM_TTL : TEAM_MISS_TTL);
    return ref;
  }

  async function teamStanding(teamId: number, wait: boolean): Promise<TeamSeasonStanding | null> {
    for (const season of [deps.season, deps.altSeason].filter((s): s is number => typeof s === "number")) {
      const res = await deps.cache.getOrLoad(
        `af:standing:v1:${teamId}:${season}`,
        { ttlSeconds: STANDING_TTL, staleSeconds: STANDING_STALE },
        async () => parseTeamStanding(await upstream<RawLeagueStandings>(`/standings?team=${teamId}&season=${season}`, wait), teamId) ?? { none: true as const }
      );
      if (!("none" in res.value)) return res.value;
    }
    return null;
  }

  /** football-data.org tables only (no upstream calls). */
  function fromTables(name: string): ResolvedTeam | null {
    const hit = findInTables(deps.tables, name);
    return hit ? { profile: profileFromTables(hit, name), source: `football-data.org (${hit.table.name})` } : null;
  }

  /** Resolves one team: football-data.org tables first, then API-Football. */
  async function resolve(name: string, countryHint?: string | null, opts: ResolveOptions = {}): Promise<LookupResult> {
    const local = fromTables(name);
    if (local) return { team: local };
    if (!deps.api && deps.offlineReason) return { team: null, gap: `${name}: ${deps.offlineReason}` };
    const wait = opts.wait ?? true;
    try {
      const ref = await findTeamRef(name, countryHint, wait);
      if (!ref) return { team: null, gap: `"${name}" wasn't found on football-data.org or API-Football — check the spelling` };
      const standing = await teamStanding(ref.id, wait);
      if (!standing) return { team: null, gap: `${ref.name} has no current league table on API-Football` };
      return {
        team: {
          profile: profileFromApiStanding(standing, name),
          source: `API-Football (${standing.league}${standing.country ? `, ${standing.country}` : ""})`,
          apiFootballId: ref.id,
        },
      };
    } catch (err) {
      if (err instanceof Deferred) deferred += 1;
      else if (!(err instanceof BudgetSpent) && !(err instanceof ApiFootballError)) console.error("[jackpot] team lookup failed:", err);
      return { team: null, gap: `${name}: ${gapFor(err)}` };
    }
  }

  /** Last 10 meetings, when both teams have API-Football ids. Best-effort. */
  async function headToHead(homeId: number, awayId: number): Promise<HeadToHead | null> {
    try {
      const [a, b] = homeId < awayId ? [homeId, awayId] : [awayId, homeId];
      const res = await deps.cache.getOrLoad(
        `af:h2h:v1:${a}-${b}`,
        { ttlSeconds: H2H_TTL, staleSeconds: H2H_STALE },
        () => upstream<RawFixtureEntry>(`/fixtures/headtohead?h2h=${a}-${b}&last=10`, false)
      );
      const h2h = parseHeadToHead(res.value, homeId);
      return h2h.played > 0 ? h2h : null;
    } catch {
      return null;
    }
  }

  return { resolve, fromTables, headToHead, callsUsed: () => calls, deferredLookups: () => deferred, waitedMs: () => waited };
}

export type TeamResolver = ReturnType<typeof createTeamResolver>;

/* ---------------- Default wiring ---------------- */

let jackpotClient: { key: string | undefined; instance: ApiFootballClient } | null = null;

/**
 * A dedicated client for jackpot lookups: same shared quota state as player props, but it
 * stops earlier (JACKPOT_DAILY_RESERVE) and has its own small per-minute budget.
 */
export function getJackpotApiClient(): ApiFootballClient | null {
  const key = getApiFootballKey();
  if (!key) return null;
  const configured = Number(process.env.API_FOOTBALL_MINUTE_BUDGET);
  const minuteBudget = Number.isInteger(configured) && configured > 0 && configured <= 300 ? configured : 5;
  if (!jackpotClient || jackpotClient.key !== key) {
    jackpotClient = {
      key,
      instance: createApiFootballClient({ key, cache: getSharedCache(), dailyReserve: JACKPOT_DAILY_RESERVE, minuteBudget }),
    };
  }
  return jackpotClient.instance;
}

/** Seasons to try on API-Football: the European season, plus the calendar year early in the year. */
export function seasonsFor(now: Date): { season: number; altSeason?: number } {
  const season = currentSeason(now);
  const override = process.env.API_FOOTBALL_SEASON;
  if (override) return { season };
  return now.getUTCMonth() < 6 ? { season, altSeason: season + 1 } : { season };
}
