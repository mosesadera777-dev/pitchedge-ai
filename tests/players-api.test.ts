import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { GET as players } from "@/app/api/players/route";
import { GET as health } from "@/app/api/health/route";
import type { ApiFootballClient, LeagueStatsResult } from "@/src/lib/api-football";
import { getDemoMatches } from "@/src/lib/demo-data";
import { getPlayerProps, resetPropsService } from "@/src/lib/props-service";
import { normalizeSiteUrl, pageMetadata, resolveSiteUrl } from "@/src/lib/site";
import type { MatchesResponse, PlayerSeasonStats } from "@/src/types/football";

const SECRET_KEY = "af-secret-key-should-never-leak-123";
const ENV_KEYS = ["API_FOOTBALL_KEY", "FOOTBALL_DATA_API_KEY", "DATABASE_URL"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  resetPropsService();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** Live fixtures (shaped like football-data output) for the props service. */
function liveMatches(): MatchesResponse {
  const matches = getDemoMatches(new Date("2026-12-17T10:00:00Z")).map((m) => ({
    ...m,
    id: m.id.replace("demo", "fd"),
    homeTeamFull: `${m.homeTeam} FC`,
    awayTeamFull: `${m.awayTeam} FC`,
  }));
  return { source: "live", generatedAt: new Date().toISOString(), activeProviders: ["football-data.org"], matches };
}

function stats(name: string, team: string): PlayerSeasonStats {
  return {
    id: `af-${name}`, name, teamName: team, position: "Attacker", appearances: 15, starts: 15, minutes: 1300,
    goals: 9, assists: 2, shotsOnTarget: 22, yellowCards: 1, redCards: 0, rating: 7.1, penaltyTaker: false,
  };
}

function fakeClient(results: (codes: string[]) => LeagueStatsResult[]): ApiFootballClient {
  return { leagueStats: vi.fn(async (codes: string[]) => results(codes)) } as unknown as ApiFootballClient;
}

describe("player props service fallbacks", () => {
  it("serves labelled demo props when API_FOOTBALL_KEY is missing", async () => {
    const res = await getPlayerProps({}, { getMatches: async () => liveMatches(), apiKey: undefined });
    expect(res.source).toBe("demo-fallback");
    expect(res.reason).toMatch(/API_FOOTBALL_KEY is not configured/);
    expect(res.players.length).toBeGreaterThan(0);
  });

  it("follows the fixtures into demo mode", async () => {
    const res = await getPlayerProps({ forceDemo: true });
    expect(res.source).toBe("demo");
    expect(res.providers).toEqual(["PitchEdge demo squads"]);
  });

  it("returns live projections matched to the live fixtures", async () => {
    const live = liveMatches();
    const first = live.matches[0];
    const client = fakeClient((codes) =>
      codes.map((c) => ({
        leagueCode: c,
        players: c === first.leagueCode ? [stats("Live Nine", `${first.homeTeam} FC`)] : [],
        fetchedAt: Date.UTC(2026, 11, 17, 6),
        stale: false,
        errors: c === first.leagueCode ? [] : ["rate"],
      }))
    );
    const res = await getPlayerProps({}, { getMatches: async () => live, apiKey: SECRET_KEY, client });
    expect(res.source).toBe("live");
    expect(res.providers).toContain("API-Football");
    expect(res.players.some((p) => p.name === "Live Nine" && p.matchId === first.id)).toBe(true);
    expect(res.statsAsOf).toBe(new Date(Date.UTC(2026, 11, 17, 6)).toISOString());
    expect(res.reason).toMatch(/No player data yet/);
  });

  it("falls back to demo props (never an error) when the daily quota is exhausted with an empty cache", async () => {
    const client = fakeClient((codes) => codes.map((c) => ({ leagueCode: c, players: [], fetchedAt: null, stale: false, errors: ["quota"] })));
    const res = await getPlayerProps({}, { getMatches: async () => liveMatches(), apiKey: SECRET_KEY, client });
    expect(res.source).toBe("demo-fallback");
    expect(res.reason).toMatch(/quota/i);
    expect(res.players.length).toBeGreaterThan(0);
  });

  it("survives an unexpected client failure", async () => {
    const client = { leagueStats: async () => { throw new Error(`boom ${SECRET_KEY}`); } } as unknown as ApiFootballClient;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await getPlayerProps({}, { getMatches: async () => liveMatches(), apiKey: SECRET_KEY, client });
    spy.mockRestore();
    expect(res.source).toBe("demo-fallback");
    expect(JSON.stringify(res)).not.toContain(SECRET_KEY);
  });
});

describe("GET /api/players", () => {
  it("is public, cacheable JSON and never exposes the API key", async () => {
    process.env.API_FOOTBALL_KEY = SECRET_KEY;
    const res = await players(new Request("https://pitchedge.test/api/players"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    expect(res.headers.get("cache-control")).toMatch(/public, max-age=0, s-maxage=\d+/);
    const text = await res.text();
    expect(text).not.toContain(SECRET_KEY);
    const body = JSON.parse(text);
    // No football-data key → fixtures are demo → props follow them.
    expect(body.source).toBe("demo");
    expect(Array.isArray(body.players)).toBe(true);
  });

  it("supports ?demo=1", async () => {
    const body = await (await players(new Request("https://pitchedge.test/api/players?demo=1"))).json();
    expect(body.source).toBe("demo");
  });
});

describe("GET /api/health", () => {
  it("reports API-Football as a boolean only", async () => {
    process.env.API_FOOTBALL_KEY = SECRET_KEY;
    const text = await (await health()).text();
    expect(JSON.parse(text).services.apiFootball).toBe(true);
    expect(text).not.toContain(SECRET_KEY);
    delete process.env.API_FOOTBALL_KEY;
    expect((await (await health()).json()).services.apiFootball).toBe(false);
  });
});

describe("SEO helpers", () => {
  it("validates the configured site URL", () => {
    expect(normalizeSiteUrl("https://pitchedge.example.com/")).toBe("https://pitchedge.example.com");
    expect(normalizeSiteUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeSiteUrl("https://user:pw@evil.test")).toBeNull();
    expect(normalizeSiteUrl("not a url")).toBeNull();
  });

  it("prefers SITE_URL and rejects malformed Host headers", () => {
    expect(resolveSiteUrl("https://pitchedge.example.com", "evil.test", "https")).toBe("https://pitchedge.example.com");
    expect(resolveSiteUrl(undefined, "pitchedge.example.com", null)).toBe("https://pitchedge.example.com");
    expect(resolveSiteUrl(undefined, "localhost:3000", null)).toBe("http://localhost:3000");
    expect(resolveSiteUrl(undefined, "evil.test/<script>", "https")).toBe("http://localhost:3000");
    expect(resolveSiteUrl(undefined, "a b", "https")).toBe("http://localhost:3000");
  });

  it("builds complete per-page social metadata", () => {
    const m = pageMetadata({ title: "Player props", description: "d", path: "/players" });
    expect(m.alternates?.canonical).toBe("/players");
    expect(m.openGraph).toMatchObject({ url: "/players", title: "Player props · PitchEdge AI" });
    expect(m.twitter).toMatchObject({ card: "summary_large_image" });
  });
});
