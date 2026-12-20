/**
 * Team news from API-Football: injuries/suspensions and, close to kickoff, confirmed lineups.
 *
 * Quota-aware by design (free plan: 100 requests/day, 10/minute):
 *   - fixture ids come from ONE `/fixtures?date=` call per UTC day, cached and shared by every
 *     match and visitor that day;
 *   - injuries cost one call per fixture, cached 3 h;
 *   - lineups are only requested from 75 minutes before kickoff (they're published ~20–40 min
 *     before) and cached 10 minutes until they appear, then 6 hours;
 *   - each request has a hard call cap and never waits for the per-minute window: if no slot
 *     is free right now the lookup is deferred, not sent.
 *
 * News is information only: we have no labelled history showing how much a given absence
 * moves results, so it never changes probabilities or picks.
 */
import { ApiFootballError, type ApiFootballClient } from "./api-football";
import type { LayeredCache } from "./edge-cache";
import type { KickoffWeather } from "./weather";
import { teamNamesMatch } from "./player-props";

export const DAY_FIXTURES_TTL = 6 * 3600;
export const DAY_FIXTURES_STALE = 24 * 3600;
export const INJURIES_TTL = 3 * 3600;
export const INJURIES_STALE = 12 * 3600;
export const LINEUPS_EMPTY_TTL = 10 * 60;
export const LINEUPS_TTL = 6 * 3600;
/** Lineups are requested only from this long before kickoff… */
export const LINEUP_WINDOW_BEFORE_MS = 75 * 60_000;
/** …until this long after it. */
export const LINEUP_WINDOW_AFTER_MS = 30 * 60_000;
/** A fixture must kick off within this of the requested time to count as the same match. */
const KICKOFF_TOLERANCE_MS = 6 * 3600_000;

/* ---------------- Raw shapes ---------------- */

export interface RawDayFixture {
  fixture?: { id?: number; date?: string; venue?: { name?: string | null; city?: string | null } };
  league?: { id?: number; name?: string; country?: string };
  teams?: { home?: { id?: number; name?: string }; away?: { id?: number; name?: string } };
}

export interface RawInjury {
  player?: { id?: number; name?: string; type?: string; reason?: string };
  team?: { id?: number; name?: string };
}

export interface RawLineup {
  team?: { id?: number; name?: string };
  formation?: string | null;
  coach?: { name?: string | null };
  startXI?: Array<{ player?: { id?: number; name?: string; pos?: string | null } }>;
}

/* ---------------- Parsed shapes ---------------- */

export interface DayFixture {
  id: number;
  date: string;
  leagueId: number | null;
  league: string;
  country: string;
  homeId: number;
  homeName: string;
  awayId: number;
  awayName: string;
  /** Stadium and city (API-Football), used for the kickoff weather. */
  venue?: { name: string; city: string };
}

export interface Absence {
  playerId?: number;
  name: string;
  /** "out": ruled out (API-Football "Missing Fixture") · "doubtful": "Questionable". */
  status: "out" | "doubtful";
  reason: string;
  /** League goals/assists this season when the player is on a cached leaderboard. */
  goals?: number;
  assists?: number;
}

export interface TeamLineup {
  formation: string | null;
  coach: string | null;
  startXI: Array<{ name: string; pos: string | null }>;
}

export interface SideNews {
  team: string;
  absences: Absence[];
  lineup: TeamLineup | null;
}

export interface TeamNews {
  fixtureId: number;
  league: string;
  home: SideNews;
  away: SideNews;
  /** True once both confirmed lineups are in. */
  lineupsConfirmed: boolean;
  checkedAt: string;
  venue?: { name: string; city: string; country: string };
  /** Forecast for the kickoff hour (Open-Meteo), when the venue could be located. */
  weather?: KickoffWeather;
}

export type NewsResult =
  | { status: "ok"; news: TeamNews }
  | { status: "unavailable"; reason: string };

/* ---------------- Pure helpers ---------------- */

export const utcDate = (iso: string) => new Date(iso).toISOString().slice(0, 10);

export function parseDayFixtures(raw: RawDayFixture[]): DayFixture[] {
  const out: DayFixture[] = [];
  for (const e of raw) {
    const id = e.fixture?.id;
    const date = e.fixture?.date;
    const h = e.teams?.home;
    const a = e.teams?.away;
    if (!id || !date || !h?.id || !a?.id || !h.name || !a.name) continue;
    const city = e.fixture?.venue?.city?.trim();
    out.push({
      id,
      date,
      leagueId: e.league?.id ?? null,
      league: e.league?.name ?? "",
      country: e.league?.country ?? "",
      homeId: h.id,
      homeName: h.name,
      awayId: a.id,
      awayName: a.name,
      ...(city ? { venue: { name: e.fixture?.venue?.name?.trim() ?? "", city } } : {}),
    });
  }
  return out;
}

/** The day's fixture for these two teams (home/away order respected), kicking off near `kickoff`. */
export function findDayFixture(fixtures: DayFixture[], home: string, away: string, kickoff: string): DayFixture | null {
  const k = Date.parse(kickoff);
  return (
    fixtures.find(
      (f) => teamNamesMatch(f.homeName, home) && teamNamesMatch(f.awayName, away) && Math.abs(Date.parse(f.date) - k) <= KICKOFF_TOLERANCE_MS
    ) ?? null
  );
}

export function parseInjuries(raw: RawInjury[], teamId: number): Absence[] {
  const seen = new Set<string>();
  const out: Absence[] = [];
  for (const e of raw) {
    if (e.team?.id !== teamId || !e.player?.name) continue;
    const key = String(e.player.id ?? e.player.name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      playerId: e.player.id,
      name: e.player.name,
      status: /question|doubt/i.test(e.player.type ?? "") ? "doubtful" : "out",
      reason: (e.player.reason ?? "").trim() || "Unspecified",
    });
  }
  // Ruled out first, then doubtful; alphabetical within each.
  return out.sort((x, y) => Number(x.status === "doubtful") - Number(y.status === "doubtful") || x.name.localeCompare(y.name));
}

export function parseLineup(raw: RawLineup[], teamId: number): TeamLineup | null {
  const e = raw.find((l) => l.team?.id === teamId);
  if (!e?.startXI?.length) return null;
  return {
    formation: e.formation ?? null,
    coach: e.coach?.name ?? null,
    startXI: e.startXI.flatMap((s) => (s.player?.name ? [{ name: s.player.name, pos: s.player.pos ?? null }] : [])),
  };
}

export const inLineupWindow = (kickoff: string, now: number) => {
  const k = Date.parse(kickoff);
  return now >= k - LINEUP_WINDOW_BEFORE_MS && now <= k + LINEUP_WINDOW_AFTER_MS;
};

export interface SeasonPlayer {
  /** API-Football player id as stored by the leaderboards: "af-<id>". */
  id: string;
  goals: number;
  assists: number;
}

/** Adds season goals/assists to absences from a player list (e.g. cached leaderboards). */
export function enrichAbsences(absences: Absence[], players: SeasonPlayer[]): Absence[] {
  if (!players.length) return absences;
  const byId = new Map(players.map((p) => [p.id, p]));
  return absences.map((a) => {
    const p = a.playerId ? byId.get(`af-${a.playerId}`) : undefined;
    return p ? { ...a, goals: p.goals, assists: p.assists } : a;
  });
}

/** A notable absence: ruled out and a goal threat (3+ goals or 3+ assists). */
export const isKeyAbsence = (a: Absence) => a.status === "out" && ((a.goals ?? 0) >= 3 || (a.assists ?? 0) >= 3);

function sideSummary(s: SideNews): string | null {
  const out = s.absences.filter((a) => a.status === "out");
  const doubtful = s.absences.filter((a) => a.status === "doubtful");
  if (!out.length && !doubtful.length) return null;
  const key = out.filter(isKeyAbsence).map((a) => `${a.name}${a.goals ? `, ${a.goals} goals` : a.assists ? `, ${a.assists} assists` : ""}`);
  const parts = [out.length ? `${out.length} out${key.length ? ` (incl. ${key.slice(0, 2).join("; ")})` : ""}` : null, doubtful.length ? `${doubtful.length} doubtful` : null];
  return `${s.team} ${parts.filter(Boolean).join(", ")}`;
}

/** One line for reasons/notes, or null when nobody is listed missing and no lineups yet. */
export function newsLine(n: TeamNews): string | null {
  const sides = [sideSummary(n.home), sideSummary(n.away)].filter(Boolean);
  const lineups = n.lineupsConfirmed ? "lineups confirmed" : null;
  if (!sides.length && !lineups) return null;
  return `Team news: ${[...sides, lineups].filter(Boolean).join("; ")} — not reflected in the probabilities`;
}

/* ---------------- Client ---------------- */

export interface TeamNewsDeps {
  api: ApiFootballClient | null;
  cache: LayeredCache;
  now?: () => number;
  /** Most upstream calls this news loader may make (default 4). */
  maxCalls?: number;
  /** Season player lists to tag key absences; must not make upstream calls. */
  playersFor?: (fixture: DayFixture) => Promise<SeasonPlayer[]>;
}

class Skip extends Error {}

/** After these failures, team-news calls pause (seconds) instead of retrying on every visit. */
export const NEWS_BACKOFF: Partial<Record<ApiFootballError["kind"], number>> = { plan: 6 * 3600, auth: 3600, upstream: 15 * 60 };
export const NEWS_BACKOFF_KEY = "af:news:backoff:v1";

export function createTeamNewsLoader(deps: TeamNewsDeps) {
  const now = deps.now ?? Date.now;
  const maxCalls = deps.maxCalls ?? 4;
  let calls = 0;
  let deferred = 0;

  async function upstream<T>(path: string): Promise<T[]> {
    if (!deps.api) throw new ApiFootballError("API_FOOTBALL_KEY is not configured", "config");
    if (calls >= maxCalls) throw new Skip("budget");
    const backoff = await deps.cache.get<ApiFootballError["kind"]>(NEWS_BACKOFF_KEY);
    if (backoff) throw new ApiFootballError("Recently failed; backing off", backoff.value);
    if ((deps.api.minuteWaitMs?.() ?? 0) > 0) {
      deferred += 1;
      throw new Skip("per-minute");
    }
    calls += 1;
    try {
      return await deps.api.call<T>(path);
    } catch (err) {
      if (err instanceof ApiFootballError && err.kind === "rate") {
        deferred += 1;
        throw new Skip("per-minute");
      }
      const ttl = err instanceof ApiFootballError ? NEWS_BACKOFF[err.kind] : NEWS_BACKOFF.upstream;
      if (ttl) await deps.cache.set(NEWS_BACKOFF_KEY, err instanceof ApiFootballError ? err.kind : "upstream", ttl, 0);
      throw err;
    }
  }

  async function dayFixtures(date: string): Promise<DayFixture[]> {
    const res = await deps.cache.getOrLoad(`af:dayfixtures:v2:${date}`, { ttlSeconds: DAY_FIXTURES_TTL, staleSeconds: DAY_FIXTURES_STALE }, async () =>
      parseDayFixtures(await upstream<RawDayFixture>(`/fixtures?date=${date}&timezone=UTC`))
    );
    return res.value;
  }

  async function injuries(fixtureId: number): Promise<RawInjury[]> {
    const res = await deps.cache.getOrLoad(`af:injuries:v1:${fixtureId}`, { ttlSeconds: INJURIES_TTL, staleSeconds: INJURIES_STALE }, () =>
      upstream<RawInjury>(`/injuries?fixture=${fixtureId}`)
    );
    return res.value;
  }

  async function lineups(fixtureId: number): Promise<RawLineup[]> {
    const key = `af:lineups:v1:${fixtureId}`;
    const cached = await deps.cache.get<RawLineup[]>(key);
    if (cached && cached.freshUntil > now()) return cached.value;
    const raw = await upstream<RawLineup>(`/fixtures/lineups?fixture=${fixtureId}`);
    const full = raw.filter((l) => l.startXI?.length).length >= 2;
    await deps.cache.set(key, raw, full ? LINEUPS_TTL : LINEUPS_EMPTY_TTL, full ? LINEUPS_TTL : LINEUPS_EMPTY_TTL);
    return raw;
  }

  const reasonOf = (err: unknown): string =>
    err instanceof Skip
      ? err.message === "budget"
        ? "skipped to save API-Football requests"
        : "deferred to stay within API-Football's per-minute limit — try again in a minute"
      : err instanceof ApiFootballError
        ? err.kind === "plan"
          ? "team news isn't included in this API-Football plan/season"
          : err.kind === "quota"
            ? "API-Football daily quota reserved for other features"
            : err.kind === "config"
              ? "API_FOOTBALL_KEY is not configured"
              : "API-Football unavailable"
        : "API-Football unavailable";

  /** Team news for one match. Never throws. */
  async function forMatch(home: string, away: string, kickoff: string): Promise<NewsResult> {
    if (!deps.api) return { status: "unavailable", reason: "API_FOOTBALL_KEY is not configured" };
    if (!Number.isFinite(Date.parse(kickoff))) return { status: "unavailable", reason: "kickoff time unknown" };
    try {
      const fixture = findDayFixture(await dayFixtures(utcDate(kickoff)), home, away, kickoff);
      if (!fixture) return { status: "unavailable", reason: "fixture not found on API-Football" };
      const rawInjuries = await injuries(fixture.id);
      let rawLineups: RawLineup[] = [];
      if (inLineupWindow(fixture.date, now())) {
        try {
          rawLineups = await lineups(fixture.id);
        } catch {
          // Lineups are a bonus; injuries alone are still useful.
        }
      }
      const players = (await deps.playersFor?.(fixture).catch(() => [])) ?? [];
      const side = (id: number, team: string): SideNews => ({
        team,
        absences: enrichAbsences(parseInjuries(rawInjuries, id), players),
        lineup: parseLineup(rawLineups, id),
      });
      const h = side(fixture.homeId, home);
      const a = side(fixture.awayId, away);
      return {
        status: "ok",
        news: {
          fixtureId: fixture.id,
          league: fixture.league,
          home: h,
          away: a,
          lineupsConfirmed: Boolean(h.lineup && a.lineup),
          checkedAt: new Date(now()).toISOString(),
          ...(fixture.venue ? { venue: { ...fixture.venue, country: fixture.country } } : {}),
        },
      };
    } catch (err) {
      if (!(err instanceof Skip) && !(err instanceof ApiFootballError)) console.error("[team-news] lookup failed:", err);
      return { status: "unavailable", reason: reasonOf(err) };
    }
  }

  return { forMatch, callsUsed: () => calls, deferred: () => deferred };
}

export type TeamNewsLoader = ReturnType<typeof createTeamNewsLoader>;
