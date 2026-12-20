import "server-only";
import { getMatches } from "./matches-service";
import { getSharedCache } from "./shared-cache";
import type { LayeredCache } from "./edge-cache";
import { getJackpotApiClient, seasonsFor } from "./team-data-service";
import { createTeamNewsLoader, type DayFixture, type NewsResult, type SeasonPlayer, type TeamNewsLoader } from "./team-news";
import type { PlayerSeasonStats } from "../types/football";
import { getKickoffWeather } from "./weather";

/** Team news is only looked up for matches kicking off within this window (injury lists are published late). */
export const NEWS_HORIZON_MS = 3 * 86_400_000;
/** Upstream calls one match-detail news request may make: day fixtures, injuries, lineups. */
export const MATCH_NEWS_MAX_CALLS = 3;
/** Upstream calls one jackpot analysis may spend on news (on top of team lookups). */
export const JACKPOT_NEWS_MAX_CALLS = 4;

/**
 * Season goals/assists from leaderboards already in the shared cache (player props loads
 * them). Never makes an upstream call.
 */
export async function cachedSeasonPlayers(cache: LayeredCache, fixture: DayFixture, now: Date): Promise<SeasonPlayer[]> {
  if (!fixture.leagueId) return [];
  const { season, altSeason } = seasonsFor(now);
  const out: SeasonPlayer[] = [];
  for (const s of [season, altSeason, season - 1].filter((v): v is number => typeof v === "number")) {
    for (const board of ["topscorers", "topassists"]) {
      const hit = await cache.get<PlayerSeasonStats[]>(`af:v1:${board}:${fixture.leagueId}:${s}`);
      for (const p of hit?.value ?? []) out.push({ id: p.id, goals: p.goals, assists: p.assists });
    }
    if (out.length) break;
  }
  return out;
}

export function newsLoader(maxCalls: number, now = new Date()): TeamNewsLoader {
  const cache = getSharedCache();
  return createTeamNewsLoader({
    api: getJackpotApiClient(),
    cache,
    maxCalls,
    playersFor: (f) => cachedSeasonPlayers(cache, f, now),
  });
}

/** Team news for one fixture on the match list (match id "fd-<id>"). Never throws. */
export async function getMatchNews(matchId: string, now = new Date()): Promise<NewsResult> {
  const data = await getMatches();
  if (data.source !== "live") return { status: "unavailable", reason: "team news needs live data (demo mode)" };
  const m = data.matches.find((x) => x.id === matchId);
  if (!m) return { status: "unavailable", reason: "match not found" };
  if (m.status === "finished") return { status: "unavailable", reason: "match finished" };
  if (Date.parse(m.kickoff) - now.getTime() > NEWS_HORIZON_MS) {
    return { status: "unavailable", reason: "team news is checked from 3 days before kickoff" };
  }
  const result = await newsLoader(MATCH_NEWS_MAX_CALLS, now).forMatch(m.homeTeamFull ?? m.homeTeam, m.awayTeamFull ?? m.awayTeam, m.kickoff);
  if (result.status !== "ok" || !result.news.venue) return result;
  // Kickoff weather for the venue (Open-Meteo, free). Never blocks the news on failure.
  const weather = await getKickoffWeather(result.news.venue, m.kickoff, { cache: getSharedCache(), now: () => now.getTime() });
  return weather ? { ...result, news: { ...result.news, weather } } : result;
}
