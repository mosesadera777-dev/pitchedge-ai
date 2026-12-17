import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  API_FOOTBALL_LEAGUES,
  createApiFootballClient,
  getApiFootballKey,
  type ApiFootballClient,
  type ApiFootballErrorKind,
} from "./api-football";
import { getDemoMatches } from "./demo-data";
import { createLayeredCache, kvLayer, memoryLayer, workersCacheLayer, type KVLike, type LayeredCache } from "./edge-cache";
import { getMatches } from "./matches-service";
import { demoStatsByLeague, projectFixtures } from "./player-props";
import type { FootballMatch, PlayersResponse } from "../types/football";

/* ---------------- Cache & client wiring ---------------- */

const memory = memoryLayer(300);
let cache: LayeredCache | null = null;
let client: { key: string | undefined; instance: ApiFootballClient } | null = null;

function optionalKv(): KVLike | null {
  try {
    const env = getCloudflareContext().env as unknown as Record<string, unknown>;
    return (env.PROPS_CACHE as KVLike | undefined) ?? null;
  } catch {
    return null; // not running on Workers
  }
}

function getCache(): LayeredCache {
  cache ??= createLayeredCache([memory, workersCacheLayer(), kvLayer(optionalKv())]);
  return cache;
}

function getClient(): ApiFootballClient {
  const key = getApiFootballKey();
  if (!client || client.key !== key) client = { key, instance: createApiFootballClient({ key, cache: getCache() }) };
  return client.instance;
}

/** Test helper. */
export function resetPropsService() {
  memory.clear();
  cache = null;
  client = null;
}

/* ---------------- Service ---------------- */

const REASONS: Record<ApiFootballErrorKind, string> = {
  config: "API_FOOTBALL_KEY is not configured",
  quota: "The API-Football daily request quota is used up",
  rate: "API-Football is rate-limiting requests — more leagues will load shortly",
  plan: "Your API-Football plan does not include the current season",
  auth: "API-Football rejected the configured key",
  upstream: "API-Football is temporarily unavailable",
};

function demoResponse(source: "demo" | "demo-fallback", reason: string): PlayersResponse {
  const matches = getDemoMatches();
  return {
    source,
    reason,
    generatedAt: new Date().toISOString(),
    providers: ["PitchEdge demo squads"],
    players: projectFixtures(matches, demoStatsByLeague(matches)),
  };
}

export interface PropsDeps {
  getMatches?: typeof getMatches;
  client?: ApiFootballClient;
  apiKey?: string | undefined;
}

export async function getPlayerProps(
  options: { forceDemo?: boolean } = {},
  deps: PropsDeps = {}
): Promise<PlayersResponse> {
  if (options.forceDemo) return demoResponse("demo", "Demo mode selected — synthetic role players, not real squads.");

  const matchesResult = await (deps.getMatches ?? getMatches)();
  if (matchesResult.source !== "live") {
    // Fixtures are already demo data, so props must be too.
    return demoResponse(matchesResult.source, "Fixtures are in demo mode — showing synthetic role players.");
  }

  const apiKey = "apiKey" in deps ? deps.apiKey : getApiFootballKey();
  if (!apiKey) {
    return demoResponse("demo-fallback", "API_FOOTBALL_KEY is not configured — showing demo player props.");
  }

  const upcoming = matchesResult.matches.filter((m: FootballMatch) => m.status === "scheduled");
  const leagues = [...new Set(upcoming.map((m) => m.leagueCode))].filter((c) => c in API_FOOTBALL_LEAGUES);
  if (leagues.length === 0) {
    return {
      source: "live",
      reason: "No upcoming fixtures in supported leagues.",
      generatedAt: new Date().toISOString(),
      providers: ["football-data.org", "API-Football"],
      players: [],
    };
  }

  try {
    const results = await (deps.client ?? getClient()).leagueStats(leagues);
    const statsByLeague = new Map(results.filter((r) => r.players.length > 0).map((r) => [r.leagueCode, r.players]));

    if (statsByLeague.size === 0) {
      const kind = results.flatMap((r) => r.errors)[0] ?? "upstream";
      return demoResponse("demo-fallback", `${REASONS[kind]} — showing demo player props.`);
    }

    const players = projectFixtures(upcoming, statsByLeague);
    const missing = results.filter((r) => r.players.length === 0).map((r) => r.leagueCode);
    const times = results.map((r) => r.fetchedAt).filter((t): t is number => t !== null);
    const notes: string[] = [];
    if (missing.length) {
      const kind = results.find((r) => r.players.length === 0)?.errors[0] ?? "upstream";
      notes.push(`No player data yet for ${missing.join(", ")} (${REASONS[kind].toLowerCase()}).`);
    }
    if (results.some((r) => r.stale)) notes.push("Some player stats are older than 12 hours because the provider is unavailable.");

    return {
      source: "live",
      reason: notes.length ? notes.join(" ") : undefined,
      generatedAt: new Date().toISOString(),
      statsAsOf: times.length ? new Date(Math.min(...times)).toISOString() : undefined,
      providers: ["football-data.org", "API-Football"],
      players,
    };
  } catch (err) {
    console.error("[players] projection failed:", err);
    return demoResponse("demo-fallback", "Player data is temporarily unavailable — showing demo player props.");
  }
}
