import { describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { ApiFootballError, chooseTeam, teamSearchTerm, type ApiFootballClient } from "@/src/lib/api-football";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import { loadLiveOdds } from "@/src/lib/live-odds-service";
import { consensusFromEvent, sportKeyFor, type MarketConsensus, type OddsApiClient, type OddsSport } from "@/src/lib/odds-api";
import { normalizeTeamName, teamNameCore, teamNamesMatch } from "@/src/lib/player-props";
import { createTeamResolver, findInTables, type LoadedTable } from "@/src/lib/team-data-service";
import type { MatchesResponse, StandingRow } from "@/src/types/football";

/* ---------------- Names ---------------- */

describe("fuzzy team names", () => {
  it("normalises accents and club suffixes", () => {
    expect(normalizeTeamName("Albacete Balompié")).toBe("albacete");
    expect(teamNamesMatch("Albacete Balompie", "Albacete")).toBe(true);
    expect(teamNamesMatch("1. FC Magdeburg", "Magdeburg")).toBe(true);
    expect(teamNamesMatch("RCD Mallorca", "Mallorca")).toBe(true);
    expect(teamNamesMatch("Colchester United", "Colchester")).toBe(true);
    expect(teamNamesMatch("Fleetwood Town", "Fleetwood")).toBe(true);
    expect(teamNameCore("Colchester Utd")).toBe("colchester");
  });

  it("does not merge different clubs", () => {
    expect(teamNamesMatch("Manchester United", "Manchester City")).toBe(false);
    expect(teamNamesMatch("Dundee United", "Dundee")).toBe(false);
    expect(teamNamesMatch("Colchester United", "Fleetwood Town")).toBe(false);
    expect(teamNamesMatch("Bristol City", "Bristol Rovers")).toBe(false);
  });

  it("searches API-Football on the distinctive part of the name", () => {
    expect(teamSearchTerm("Albacete Balompié")).toBe("Albacete");
    expect(teamSearchTerm("1. FC Magdeburg")).toBe("Magdeburg");
    expect(teamSearchTerm("VfL Bochum")).toBe("Bochum");
    expect(teamSearchTerm("Colchester United")).toBe("Colchester");
    expect(teamSearchTerm("Real Madrid")).toBe("Real Madrid");
    expect(teamSearchTerm("FC")).toBeNull();
    const ref = chooseTeam(
      [{ team: { id: 1, name: "Colchester", country: "England" } }, { team: { id: 2, name: "Colchester United", country: "England" } }],
      "Colchester United"
    );
    expect(ref?.id).toBe(2);
  });

  it("finds table rows despite suffixes", () => {
    const row = (id: number, name: string): StandingRow => ({
      position: id,
      team: { id, name, shortName: name, tla: name.slice(0, 3).toUpperCase() },
      playedGames: 18, won: 8, draw: 5, lost: 5, goalsFor: 24, goalsAgainst: 20, goalDifference: 4, points: 29, form: [],
    });
    const table: LoadedTable = {
      code: "SD",
      name: "Segunda División",
      country: "Spain",
      tables: { competition: "Segunda División", table: [row(1, "Albacete"), row(2, "Racing Santander")], home: [], away: [] },
    };
    expect(findInTables([table], "Albacete Balompie")?.row.team.id).toBe(1);
  });
});

/* ---------------- Live odds coverage ---------------- */

const SPORTS: OddsSport[] = [
  { key: "soccer_spain_la_liga", title: "La Liga - Spain", active: true },
  { key: "soccer_germany_bundesliga2", title: "Bundesliga 2 - Germany", active: true },
  { key: "soccer_spain_segunda_division", title: "La Liga 2 - Spain", active: true },
  { key: "soccer_england_league1", title: "League 1", active: true },
  { key: "soccer_england_league2", title: "League 2", active: true },
];

const ev = (key: string, home: string, away: string): MarketConsensus =>
  ({
    ...consensusFromEvent({
      id: `${home}-${away}`,
      sport_key: key,
      commence_time: "2026-12-20T15:00:00Z",
      home_team: home,
      away_team: away,
      bookmakers: [0, 1, 2].map((i) => ({
        key: `b${i}`,
        markets: [{ key: "h2h", outcomes: [{ name: home, price: 2.4 }, { name: "Draw", price: 3.2 }, { name: away, price: 3.0 }] }],
      })),
    })!,
    sportKey: key,
  });

const ODDS: Record<string, MarketConsensus[]> = {
  soccer_spain_la_liga: [],
  soccer_germany_bundesliga2: [ev("soccer_germany_bundesliga2", "VfL Bochum", "1. FC Magdeburg")],
  soccer_spain_segunda_division: [ev("soccer_spain_segunda_division", "Albacete", "RCD Mallorca")],
  soccer_england_league1: [],
  soccer_england_league2: [ev("soccer_england_league2", "Colchester United", "Fleetwood Town")],
};

function fakeOdds(cached: string[] = []) {
  const fetched: string[] = [];
  const client = {
    sports: async () => SPORTS,
    sportOdds: async (key: string) => {
      fetched.push(key);
      return { events: ODDS[key] ?? [], fetchedAt: 0, stale: false };
    },
    cachedOdds: async (key: string) => (cached.includes(key) ? { events: ODDS[key] ?? [], stale: false } : null),
    credits: async () => null,
  } as unknown as OddsApiClient;
  return { client, fetched };
}

describe("lower-division live odds", () => {
  it("maps 2. Bundesliga, La Liga 2 and EFL League One / Two", () => {
    const active = SPORTS;
    expect(sportKeyFor({ name: "2. Bundesliga", country: "Germany" }, active)).toBe("soccer_germany_bundesliga2");
    expect(sportKeyFor({ name: "LaLiga2", country: "Spain" }, active)).toBe("soccer_spain_segunda_division");
    expect(sportKeyFor({ name: "La Liga 2", country: "Spain" }, active)).toBe("soccer_spain_segunda_division");
    expect(sportKeyFor({ name: "EFL League One", country: "England" }, active)).toBe("soccer_england_league1");
    expect(sportKeyFor({ name: "League Two", country: "England" }, active)).toBe("soccer_england_league2");
    expect(sportKeyFor({ code: "BL2" }, active)).toBe("soccer_germany_bundesliga2");
  });

  it("finds Bochum–Magdeburg, Albacete–Mallorca and Colchester–Fleetwood", async () => {
    const { client, fetched } = fakeOdds();
    const res = await loadLiveOdds(
      [
        { home: "VfL Bochum", away: "1. FC Magdeburg", leagues: [] },
        // Mallorca's table says La Liga; the fixture is actually in La Liga 2's odds list.
        { home: "Albacete Balompie", away: "RCD Mallorca", leagues: [{ code: "PD", name: "La Liga", country: "Spain" }] },
        { home: "Colchester United", away: "Fleetwood Town", leagues: [] },
      ],
      client,
      new Date("2026-12-18T00:00:00Z")
    );
    expect(res.matches.map((m) => m?.sportKey)).toEqual([
      "soccer_germany_bundesliga2",
      "soccer_spain_segunda_division",
      "soccer_england_league2",
    ]);
    expect(res.matches.every((m) => m && m.bookmakers === 3)).toBe(true);
    // La Liga (hint), then La Liga 2 first among discoveries (Spain hint), then the rest.
    expect(fetched[0]).toBe("soccer_spain_la_liga");
    expect(fetched[1]).toBe("soccer_spain_segunda_division");
    expect(fetched.length).toBeLessThanOrEqual(6);
  });

  it("checks cached competitions first, for free", async () => {
    const { client, fetched } = fakeOdds(["soccer_england_league2"]);
    const res = await loadLiveOdds([{ home: "Colchester", away: "Fleetwood", leagues: [] }], client, new Date("2026-12-18T00:00:00Z"));
    expect(res.matches[0]?.sportKey).toBe("soccer_england_league2");
    expect(fetched).toEqual([]);
  });
});

/* ---------------- API-Football pacing ---------------- */

/** Fake API-Football with a 5-calls-per-minute window and a manual clock. */
function pacedApi(budget = 5, earlier: number[] = []) {
  let t = 0;
  const calls: number[] = [...earlier];
  let violations = 0;
  const recent = () => calls.filter((c) => c > t - 60_000);
  let nextId = 1;
  const ids = new Map<string, number>();
  const api = {
    minuteWaitMs: () => (recent().length < budget ? 0 : recent()[0] + 60_000 - t + 50),
    call: async (path: string) => {
      if (recent().length >= budget) {
        violations += 1;
        throw new ApiFootballError("API-Football per-minute budget reached", "rate");
      }
      calls.push(t);
      const search = path.match(/^\/teams\?search=(.+)$/);
      if (search) {
        const name = decodeURIComponent(search[1]);
        if (!ids.has(name)) ids.set(name, nextId++);
        return [{ team: { id: ids.get(name), name, country: "England" } }];
      }
      const standing = path.match(/^\/standings\?team=(\d+)/);
      if (standing) {
        const id = Number(standing[1]);
        const rec = { played: 18, win: 6 + (id % 5), draw: 5, lose: 7 - (id % 5), goals: { for: 20 + id, against: 22 } };
        return [{ league: { name: "League Two", country: "England", standings: [[{ rank: id, team: { id }, points: 30, form: "WDLWD", all: rec, home: { ...rec, played: 9 }, away: { ...rec, played: 9 } }]] } }];
      }
      return [];
    },
  } as unknown as ApiFootballClient;
  const sleep = async (ms: number) => {
    t += ms;
  };
  return { api, sleep, violations: () => violations, calls, newCalls: () => calls.length - earlier.length };
}

const live: MatchesResponse = { source: "live", generatedAt: "", activeProviders: [], matches: [] };
const slate = Array.from({ length: 17 }, (_, i) => ({ home: `Home Club ${String.fromCharCode(65 + i)}`, away: `Away Club ${String.fromCharCode(65 + i)}` }));

describe("17-match jackpot within API-Football's per-minute limit", () => {
  it("paces lookups and defers the rest instead of hitting the limit", async () => {
    // An earlier analysis used the whole window 55 s ago: wait ~5 s for it to free up.
    const f = pacedApi(5, [-55_000, -55_000, -55_000, -55_000, -55_000]);
    const resolver = createTeamResolver({ tables: [], api: f.api, cache: createLayeredCache([memoryLayer()]), season: 2026, maxCalls: 40, sleep: f.sleep });
    const res = await analyzeRequest(
      { operator: "Mega", demo: false, fixtures: slate },
      { getMatches: async () => live, loadTables: async () => [], resolver, odds: null }
    );
    expect(f.violations()).toBe(0);
    expect(resolver.waitedMs()).toBeLessThanOrEqual(20_000);
    expect(resolver.waitedMs()).toBeGreaterThan(0); // paced, not failed
    expect(f.newCalls()).toBe(5);
    expect(resolver.deferredLookups()).toBeGreaterThan(0);
    const text = JSON.stringify(res);
    expect(text).not.toMatch(/per-minute limit reached/);
    expect(res.notes.some((n) => /deferred to stay within API-Football's 10 requests\/minute free limit/.test(n))).toBe(true);
    expect(res.analysis.legs.some((l) => l.source === "model")).toBe(true);
  });

  it("skips waiting for legs the bookmakers already price", async () => {
    const f = pacedApi();
    const resolver = createTeamResolver({ tables: [], api: f.api, cache: createLayeredCache([memoryLayer()]), season: 2026, maxCalls: 40, sleep: f.sleep });
    const priced = slate.map((s) => ({ ...s, odds: [2.1, 3.3, 3.5] as [number, number, number] }));
    const res = await analyzeRequest(
      { operator: "Mega", demo: false, fixtures: priced },
      { getMatches: async () => live, loadTables: async () => [], resolver, odds: null }
    );
    expect(f.violations()).toBe(0);
    expect(resolver.waitedMs()).toBe(0);
    expect(f.calls.length).toBeLessThanOrEqual(5);
    expect(res.analysis.legs.every((l) => l.source === "odds" || l.source === "blend" || l.source === "partial")).toBe(true);
  });

  it("looks up unpriced legs before priced ones", async () => {
    const f = pacedApi(2);
    const resolver = createTeamResolver({ tables: [], api: f.api, cache: createLayeredCache([memoryLayer()]), season: 2026, maxCalls: 40, maxWaitMs: 0, sleep: f.sleep });
    const fixtures = [
      { home: "Priced Home", away: "Priced Away", odds: [2.0, 3.3, 3.8] as [number, number, number] },
      { home: "Open Home", away: "Open Away" },
    ];
    const res = await analyzeRequest({ operator: "Mix", demo: false, fixtures }, { getMatches: async () => live, loadTables: async () => [], resolver, odds: null });
    // Both slots go to the unpriced leg's home team (search + standing).
    expect(res.analysis.legs[1].dataSources?.some((s) => s.startsWith("API-Football"))).toBe(true);
    expect(res.analysis.legs[0].dataSources).toEqual(["your bookmaker odds"]);
    expect(f.violations()).toBe(0);
  });
});
