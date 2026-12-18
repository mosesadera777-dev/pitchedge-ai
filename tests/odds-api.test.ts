import { describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { analyzeJackpot, choosePick, isDrawCandidate, type JackpotLegInput } from "@/src/lib/jackpot";
import { fixtureModel, poisson1x2, type TeamProfile } from "@/src/lib/jackpot-model";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import { loadLiveOdds } from "@/src/lib/live-odds-service";
import {
  activeSoccerSports,
  consensusFromEvent,
  createOddsApiClient,
  devig,
  findEvent,
  sameTeam,
  sportKeyFor,
  type OddsEvent,
  type OddsSport,
} from "@/src/lib/odds-api";
import { createTeamResolver, type LoadedTable } from "@/src/lib/team-data-service";
import type { MatchesResponse, StandingRow } from "@/src/types/football";

/* ---------------- Helpers ---------------- */

const SPORTS: OddsSport[] = [
  { key: "soccer_epl", group: "Soccer", title: "EPL", description: "English Premier League", active: true },
  { key: "soccer_netherlands_eredivisie", group: "Soccer", title: "Dutch Eredivisie", description: "Dutch Soccer", active: true },
  { key: "soccer_england_league1", group: "Soccer", title: "League 1", description: "EFL League 1", active: true },
  { key: "soccer_england_league2", group: "Soccer", title: "League 2", description: "EFL League 2", active: true },
  { key: "soccer_spain_segunda_division", group: "Soccer", title: "La Liga 2", description: "Spanish Soccer", active: true },
  { key: "soccer_belgium_first_div", group: "Soccer", title: "Belgium First Div", description: "Belgian First Division A", active: true },
  { key: "soccer_fifa_world_cup_winner", group: "Soccer", title: "FIFA World Cup Winner", active: true, has_outrights: true },
  { key: "basketball_nba", group: "Basketball", title: "NBA", active: true },
];

const book = (key: string, h: number, d: number, a: number, home: string, away: string) => ({
  key,
  title: key,
  markets: [{ key: "h2h", outcomes: [{ name: home, price: h }, { name: "Draw", price: d }, { name: away, price: a }] }],
});

const event = (id: string, home: string, away: string, prices: Array<[number, number, number]>, commence = "2026-12-20T15:00:00Z"): OddsEvent => ({
  id,
  commence_time: commence,
  home_team: home,
  away_team: away,
  bookmakers: prices.map((p, i) => book(`b${i}`, p[0], p[1], p[2], home, away)),
});

const ODDS: Record<string, OddsEvent[]> = {
  soccer_netherlands_eredivisie: [event("e1", "PSV Eindhoven", "Heracles Almelo", [[1.2, 7.0, 13.0], [1.22, 6.8, 12.0], [1.18, 7.5, 14.0]])],
  soccer_england_league1: [event("e2", "Wycombe Wanderers", "Peterborough United", [[2.6, 3.1, 2.8], [2.55, 3.2, 2.75], [2.7, 3.0, 2.85]])],
  soccer_england_league2: [event("e3", "Notts County", "Gillingham", [[1.5, 4.2, 6.5], [1.52, 4.1, 6.2], [1.48, 4.3, 6.8]])],
};

function fakeFetch(opts: { remaining?: number; status?: number } = {}) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    const headers = { "content-type": "application/json", "x-requests-remaining": String(opts.remaining ?? 400), "x-requests-used": "100" };
    if (opts.status) return new Response(JSON.stringify({ message: "nope" }), { status: opts.status, headers });
    if (url.pathname === "/v4/sports/") return new Response(JSON.stringify(SPORTS), { headers });
    const m = url.pathname.match(/^\/v4\/sports\/([a-z0-9_]+)\/odds\/$/);
    if (m) return new Response(JSON.stringify(ODDS[m[1]] ?? []), { headers });
    return new Response("[]", { status: 404, headers });
  }) as typeof fetch;
  return { impl, calls, oddsCalls: () => calls.filter((c) => c.includes("/odds/")) };
}

const client = (f = fakeFetch()) =>
  createOddsApiClient({ key: "test-key-123", cache: createLayeredCache([memoryLayer()]), fetchImpl: f.impl });

/* ---------------- Maths & parsing ---------------- */

describe("odds maths", () => {
  it("de-vigs decimal odds into probabilities that sum to 1", () => {
    const p = devig(2.0, 3.4, 3.8)!;
    expect(p.home + p.draw + p.away).toBeCloseTo(1, 10);
    expect(p.home).toBeGreaterThan(p.away);
    expect(Math.round(p.home * 100)).toBe(47);
    expect(devig(1, 3, 3)).toBeNull();
    expect(devig(Number.NaN, 3, 3)).toBeNull();
  });

  it("averages de-vigged probabilities and prices across bookmakers", () => {
    const c = consensusFromEvent(ODDS.soccer_netherlands_eredivisie[0])!;
    expect(c.bookmakers).toBe(3);
    expect(c.probs.home + c.probs.draw + c.probs.away).toBeCloseTo(1, 10);
    expect(c.probs.home).toBeGreaterThan(0.75);
    expect(c.averageOdds.home).toBe(1.2);
    expect(c.bestOdds.away).toBe(14);
  });

  it("ignores bookmakers without a full 1X2 book", () => {
    const e = event("x", "A", "B", [[2, 3, 4]]);
    e.bookmakers!.push({ key: "bad", markets: [{ key: "h2h", outcomes: [{ name: "A", price: 1.9 }] }] });
    expect(consensusFromEvent(e)!.bookmakers).toBe(1);
    expect(consensusFromEvent({ ...e, bookmakers: [] })).toBeNull();
  });

  it("keeps only active, non-outright soccer competitions", () => {
    expect(activeSoccerSports(SPORTS).map((s) => s.key)).not.toContain("basketball_nba");
    expect(activeSoccerSports(SPORTS).map((s) => s.key)).not.toContain("soccer_fifa_world_cup_winner");
    expect(activeSoccerSports("nope")).toEqual([]);
  });
});

describe("sport keys and event matching", () => {
  const active = activeSoccerSports(SPORTS);
  it("maps football-data codes and league names (top and lower divisions)", () => {
    expect(sportKeyFor({ code: "DED" }, active)).toBe("soccer_netherlands_eredivisie");
    expect(sportKeyFor({ name: "League One", country: "England" }, active)).toBe("soccer_england_league1");
    expect(sportKeyFor({ name: "Segunda División", country: "Spain" }, active)).toBe("soccer_spain_segunda_division");
    expect(sportKeyFor({ name: "Jupiler Pro League", country: "Belgium" }, active)).toBe("soccer_belgium_first_div");
  });

  it("only returns keys that are currently active", () => {
    expect(sportKeyFor({ name: "Liga I", country: "Romania" }, active)).toBeNull();
    expect(sportKeyFor({ code: "PL" }, [])).toBeNull();
    expect(sportKeyFor({ name: "Unknown Cup" }, active)).toBeNull();
  });

  it("matches provider team names conservatively", () => {
    expect(sameTeam("PSV", "PSV Eindhoven")).toBe(true);
    expect(sameTeam("Wycombe", "Wycombe Wanderers")).toBe(true);
    expect(sameTeam("Notts County", "Gillingham")).toBe(false);
    const events = [consensusFromEvent(ODDS.soccer_england_league1[0])!];
    expect(findEvent(events, "Wycombe", "Peterborough", new Date("2026-12-18T00:00:00Z"))?.eventId).toBe("e2");
    expect(findEvent(events, "Peterborough", "Wycombe", new Date("2026-12-18T00:00:00Z"))).toBeNull(); // reversed fixture
    expect(findEvent(events, "Wycombe", "Peterborough", new Date("2026-12-22T00:00:00Z"))).toBeNull(); // already played
  });
});

/* ---------------- Client: caching & credits ---------------- */

describe("The Odds API client", () => {
  it("caches the sports list and per-league odds so repeat analyses cost no credits", async () => {
    const f = fakeFetch();
    const c = client(f);
    await c.sports();
    await c.sports();
    await c.sportOdds("soccer_england_league1");
    await c.sportOdds("soccer_england_league1");
    expect(f.calls.filter((x) => x.startsWith("/v4/sports/?")).length).toBe(1);
    expect(f.oddsCalls().length).toBe(1);
    const q = new URLSearchParams(f.oddsCalls()[0].split("?")[1]);
    expect(q.get("regions")).toBe("eu,uk");
    expect(q.get("markets")).toBe("h2h");
    expect(q.get("oddsFormat")).toBe("decimal");
    expect((await c.credits())?.remaining).toBe(400);
  });

  it("stops spending credits near the monthly reserve", async () => {
    const f = fakeFetch({ remaining: 10 });
    const c = client(f);
    await c.sports(); // free call records remaining = 10
    await expect(c.sportOdds("soccer_england_league1")).rejects.toMatchObject({ kind: "credits" });
    expect(f.oddsCalls().length).toBe(0);
  });

  it("backs off after an auth failure and never echoes the key", async () => {
    const f = fakeFetch({ status: 401 });
    const c = client(f);
    const err = await c.sportOdds("soccer_epl").catch((e: Error) => e);
    expect(err).toMatchObject({ kind: "auth" });
    expect(String((err as Error).message)).not.toContain("test-key-123");
    await c.sportOdds("soccer_epl").catch(() => null);
    expect(f.oddsCalls().length).toBe(1); // second call served by the failure cache
  });

  it("requires a key and a valid sport key", async () => {
    const noKey = createOddsApiClient({ key: undefined, cache: createLayeredCache([memoryLayer()]), fetchImpl: fakeFetch().impl });
    await expect(noKey.sports()).rejects.toMatchObject({ kind: "config" });
    await expect(client().sportOdds("../etc")).rejects.toMatchObject({ kind: "config" });
  });
});

describe("loadLiveOdds", () => {
  const now = new Date("2026-12-18T00:00:00Z");
  it("fetches only the leagues needed, and discovers lower divisions for unknown teams", async () => {
    const f = fakeFetch();
    const res = await loadLiveOdds(
      [
        { home: "PSV", away: "Heracles", leagues: [{ code: "DED" }] },
        { home: "Wycombe", away: "Peterborough", leagues: [] },
      ],
      client(f),
      now
    );
    expect(res.matches[0]?.bookmakers).toBe(3);
    expect(res.matches[1]?.sportTitle).toBe("League 1");
    expect(f.oddsCalls().map((c) => c.split("?")[0])).toEqual(["/v4/sports/soccer_netherlands_eredivisie/odds/", "/v4/sports/soccer_england_league1/odds/"]);
  });

  it("caps competitions fetched per analysis", async () => {
    const f = fakeFetch();
    const res = await loadLiveOdds([{ home: "Nowhere", away: "Atlantis", leagues: [] }], client(f), now, 2);
    expect(res.matches[0]).toBeNull();
    expect(f.oddsCalls().length).toBe(2);
  });

  it("reports when no key is configured", async () => {
    const res = await loadLiveOdds([{ home: "A", away: "B", leagues: [] }], null, now);
    expect(res.unavailable).toMatch(/THE_ODDS_API_KEY/);
    expect(res.matches).toEqual([null]);
  });
});

/* ---------------- Pick rules ---------------- */

const leg = (h: number, d: number, a: number, over: Partial<JackpotLegInput> = {}): JackpotLegInput => ({
  home: "Home FC",
  away: "Away FC",
  probs: { home: h, draw: d, away: a },
  source: "blend",
  confidence: 60,
  ...over,
});

describe("single-pick rules", () => {
  it("never opposes a heavy market favourite without team news", () => {
    const l = leg(0.4, 0.25, 0.35, { marketProbs: { home: 0.22, draw: 0.16, away: 0.62 }, marketSource: "live", bookmakers: 8 });
    expect(choosePick(l)).toEqual({ pick: "2", rule: "market" });
    const [a] = analyzeJackpot([l]).legs;
    expect(a.pick).toBe("2");
    expect(a.reasons[0]).toMatch(/Market check: Away FC is a heavy 62% favourite across 8 bookmakers/);
    expect(a.reasons[1]).toMatch(/no verified injury, rotation or team news/);
  });

  it("catches draws in tight, low-scoring games", () => {
    expect(isDrawCandidate({ home: 0.36, draw: 0.34, away: 0.3 }, { home: 1.1, away: 1.0 })).toBe(true);
    expect(isDrawCandidate({ home: 0.36, draw: 0.34, away: 0.3 }, { home: 1.8, away: 1.6 })).toBe(false); // open game
    expect(isDrawCandidate({ home: 0.42, draw: 0.3, away: 0.28 })).toBe(false); // sides not level
    expect(isDrawCandidate({ home: 0.36, draw: 0.31, away: 0.33 })).toBe(false); // draw too far behind
    const [d] = analyzeJackpot([leg(0.355, 0.33, 0.315, { expectedGoals: { home: 1.1, away: 0.95 } })]).legs;
    expect(d.pick).toBe("X");
    expect(d.pickRule).toBe("draw");
    expect(d.pickLabel).toBe("Draw");
    expect(d.reasons[0]).toMatch(/Draw flagged: X 33%/);
  });

  it("only ever outputs 1, X or 2", () => {
    const legs = analyzeJackpot([leg(0.7, 0.2, 0.1), leg(0.2, 0.3, 0.5), leg(0.34, 0.33, 0.33), leg(0.33, 0.34, 0.33, { source: "odds" })]).legs;
    for (const l of legs) expect(["1", "X", "2"]).toContain(l.pick);
  });
});

describe("goals model", () => {
  it("raises the draw for low-scoring matchups", () => {
    const low = poisson1x2(0.9, 0.9);
    const high = poisson1x2(2.0, 2.0);
    expect(low.draw).toBeGreaterThan(high.draw);
    expect(low.home + low.draw + low.away).toBeCloseTo(1, 10);
    const p = (n: string, gf: number, ga: number): TeamProfile => ({ name: n, league: "L", provider: "demo", overall: { position: 8, played: 18, ppg: 1.3, gfPerGame: gf, gaPerGame: ga, form: [] } });
    const tight = fixtureModel(p("A", 0.9, 0.9), p("B", 0.9, 0.9));
    expect(tight.expectedGoals!.home + tight.expectedGoals!.away).toBeLessThan(2.4);
    expect(tight.evidence.some((e) => e.favours === "draw" && /Low-scoring/.test(e.text))).toBe(true);
  });
});

/* ---------------- End to end ---------------- */

const row = (id: number, name: string, position: number, played: number, w: number, d: number, l: number, gf: number, ga: number): StandingRow => ({
  position,
  team: { id, name, shortName: name, tla: name.slice(0, 3).toUpperCase() },
  playedGames: played,
  won: w,
  draw: d,
  lost: l,
  goalsFor: gf,
  goalsAgainst: ga,
  goalDifference: gf - ga,
  points: w * 3 + d,
  form: ["W", "W", "D", "W", "L"],
});

const eredivisie: LoadedTable = {
  code: "DED",
  name: "Eredivisie",
  country: "Netherlands",
  tables: {
    competition: "Eredivisie",
    table: [row(1, "PSV", 1, 16, 13, 2, 1, 45, 12), row(2, "Heracles Almelo", 17, 16, 3, 3, 10, 14, 35)],
    home: [row(1, "PSV", 1, 8, 8, 0, 0, 27, 4), row(2, "Heracles Almelo", 17, 8, 2, 2, 4, 9, 14)],
    away: [row(1, "PSV", 1, 8, 5, 2, 1, 18, 8), row(2, "Heracles Almelo", 17, 8, 1, 1, 6, 5, 21)],
  },
};

const live: MatchesResponse = { source: "live", generatedAt: "", activeProviders: [], matches: [] };

describe("analyzeRequest with live odds", () => {
  it("blends live odds with team data and prices unknown lower-league teams from the market", async () => {
    process.env.FOOTBALL_DATA_API_KEY = "test";
    const f = fakeFetch();
    const res = await analyzeRequest(
      {
        operator: "Test",
        demo: false,
        fixtures: [
          { home: "PSV", away: "Heracles Almelo" },
          { home: "Notts County", away: "Gillingham" },
          { home: "Nowhere", away: "Atlantis" },
        ],
      },
      {
        getMatches: async () => live,
        loadTables: async () => [eredivisie],
        resolver: createTeamResolver({ tables: [eredivisie], api: null, cache: createLayeredCache([memoryLayer()]), season: 2026 }),
        odds: client(f),
        now: () => new Date("2026-12-18T00:00:00Z"),
      }
    );
    const [ded, notts, none] = res.analysis.legs;

    expect(ded.source).toBe("blend");
    expect(ded.marketSource).toBe("live");
    expect(ded.bookmakers).toBe(3);
    expect(ded.marketOdds?.home).toBe(1.2);
    expect(ded.pick).toBe("1");
    expect(ded.dataSources?.some((s) => /The Odds API: live 1X2 from 3 bookmakers \(Dutch Eredivisie\)/.test(s))).toBe(true);

    expect(notts.source).toBe("odds");
    expect(notts.pick).toBe("1");
    expect(notts.league).toBe("League 2");
    expect(notts.kickoff).toBe("2026-12-20T15:00:00Z");

    expect(none.source).toBe("none");
    expect(none.badges).toEqual(["LOW DATA"]);
    expect(none.confidence).toBe(1);
    expect(res.notes.some((n) => /Live market odds \(The Odds API\) matched for 2\/3 legs/.test(n))).toBe(true);
    expect(res.notes.some((n) => /1 leg is not priced/.test(n))).toBe(true);
  });

  it("makes no odds calls in demo mode", async () => {
    const f = fakeFetch();
    await analyzeRequest(
      { operator: "Demo", demo: true, fixtures: [{ home: "PSV", away: "Heracles Almelo" }] },
      { getMatches: async () => ({ ...live, source: "demo" }), loadTables: async () => [eredivisie], odds: null }
    );
    expect(f.calls.length).toBe(0);
  });
});
