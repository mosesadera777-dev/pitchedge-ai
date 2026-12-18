import { describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import {
  ApiFootballError,
  chooseTeam,
  parseCompactForm,
  parseHeadToHead,
  parseTeamStanding,
  teamSearchTerm,
  type ApiFootballClient,
} from "@/src/lib/api-football";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import {
  applyHeadToHead,
  fixtureModel,
  partialModel,
  ratingGap,
  type TeamProfile,
} from "@/src/lib/jackpot-model";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import { createTeamResolver, findInTables, type LoadedTable } from "@/src/lib/team-data-service";
import type { FootballMatch, MatchesResponse, StandingRow } from "@/src/types/football";

/* ---------------- Fixtures ---------------- */

const profile = (name: string, ppg: number, gf: number, ga: number, over: Partial<TeamProfile> = {}): TeamProfile => ({
  name,
  league: "Pro League",
  provider: "API-Football",
  overall: { position: 5, played: 18, ppg, gfPerGame: gf, gaPerGame: ga, form: ["W", "D", "W", "L", "W"] },
  ...over,
});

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

/* ---------------- Model ---------------- */

describe("jackpot fixture model", () => {
  it("produces unique, data-driven splits instead of a flat prior", () => {
    const strong = fixtureModel(profile("Genk", 2.2, 2.1, 0.9), profile("Eupen", 0.8, 0.9, 2.0));
    const close = fixtureModel(profile("Gent", 1.6, 1.5, 1.2), profile("Antwerp", 1.65, 1.5, 1.1));
    const away = fixtureModel(profile("Kortrijk", 0.9, 1.0, 1.9), profile("Club Brugge", 2.3, 2.3, 0.8));
    for (const m of [strong, close, away]) {
      expect(m.probs.home + m.probs.draw + m.probs.away).toBeCloseTo(1, 10);
      expect([m.probs.home, m.probs.draw, m.probs.away].map((v) => Math.round(v * 100))).not.toEqual([45, 27, 28]);
    }
    expect(strong.probs.home).toBeGreaterThan(0.6);
    expect(away.probs.away).toBeGreaterThan(away.probs.home);
    expect(strong.confidence).toBeGreaterThan(close.confidence);
  });

  it("uses home-only and away-only records when there are enough games", () => {
    const base = profile("A", 1.5, 1.4, 1.2);
    const opp = profile("B", 1.5, 1.4, 1.2);
    const fortress = { played: 8, won: 8, draw: 0, lost: 0, goalsFor: 20, goalsAgainst: 3 };
    const poorTraveller = { played: 8, won: 0, draw: 2, lost: 6, goalsFor: 4, goalsAgainst: 15 };
    const without = ratingGap(base, opp);
    const withSplits = ratingGap({ ...base, home: fortress }, { ...opp, away: poorTraveller });
    expect(without.venueUsed).toBe(false);
    expect(withSplits.venueUsed).toBe(true);
    expect(withSplits.delta).toBeGreaterThan(without.delta + 0.3);
    // Too few venue games: ignored.
    expect(ratingGap({ ...base, home: { ...fortress, played: 2 } }, { ...opp, away: poorTraveller }).venueUsed).toBe(false);
  });

  it("blends head-to-head in proportion to the number of meetings", () => {
    const p = { home: 0.45, draw: 0.27, away: 0.28 };
    expect(applyHeadToHead(p, { played: 2, homeWins: 0, draws: 0, awayWins: 2 })).toEqual(p);
    const shifted = applyHeadToHead(p, { played: 10, homeWins: 0, draws: 1, awayWins: 9 });
    expect(shifted.away).toBeGreaterThan(p.away);
    expect(shifted.away - p.away).toBeLessThan(0.12);
    expect(shifted.home + shifted.draw + shifted.away).toBeCloseTo(1, 10);
  });

  it("rates a half-known fixture against an average side, with lower confidence", () => {
    const known = profile("Steaua", 2.1, 1.9, 0.8);
    const m = partialModel(known, "home", "Unknown FC");
    expect(m.dataQuality).toBe("partial");
    expect(m.probs.home).toBeGreaterThan(m.probs.away);
    expect(m.confidence).toBeLessThanOrEqual(45);
    expect(m.evidence.some((e) => /No data found for Unknown FC/.test(e.text))).toBe(true);
  });

  it("shrinks cross-league comparisons and says so", () => {
    const same = fixtureModel(profile("A", 2.0, 2, 1), profile("B", 1.0, 1, 2));
    const cross = fixtureModel(profile("A", 2.0, 2, 1), profile("B", 1.0, 1, 2, { league: "Liga I" }));
    expect(cross.probs.home).toBeLessThan(same.probs.home);
    expect(cross.confidence).toBeLessThan(same.confidence);
    expect(cross.evidence.some((e) => /different leagues/.test(e.text))).toBe(true);
  });
});

/* ---------------- API-Football parsing ---------------- */

describe("API-Football team data parsing", () => {
  it("builds a safe search term", () => {
    expect(teamSearchTerm("Saint-Étienne")).toBe("Saint Etienne");
    expect(teamSearchTerm("FC")).toBeNull();
  });

  it("chooses the right club from search results", () => {
    const results = [
      { team: { id: 1, name: "Real Madrid II", country: "Spain" } },
      { team: { id: 2, name: "Real Madrid", country: "Spain" } },
      { team: { id: 3, name: "Spain", country: "Spain", national: true } },
    ];
    expect(chooseTeam(results, "Real Madrid")).toEqual({ id: 2, name: "Real Madrid", country: "Spain" });
    expect(chooseTeam([{ team: { id: 9, name: "Spain", national: true } }], "Spain")).toBeNull();
    expect(chooseTeam([{ team: { id: 4, name: "Racing Club" } }], "Sporting")).toBeNull();
  });

  it("reads a team's league row with home/away splits and form", () => {
    const entries = [
      {
        league: {
          name: "Liga I",
          country: "Romania",
          standings: [[
            {
              rank: 2,
              team: { id: 559, name: "FCSB" },
              points: 38,
              form: "WWDLW",
              all: { played: 18, win: 11, draw: 5, lose: 2, goals: { for: 32, against: 14 } },
              home: { played: 9, win: 7, draw: 2, lose: 0, goals: { for: 20, against: 5 } },
              away: { played: 9, win: 4, draw: 3, lose: 2, goals: { for: 12, against: 9 } },
            },
          ]],
        },
      },
      { league: { name: "Cup group", standings: [[{ rank: 1, team: { id: 559 }, points: 6, all: { played: 2, win: 2, draw: 0, lose: 0, goals: { for: 4, against: 0 } } }]] } },
    ];
    const s = parseTeamStanding(entries, 559)!;
    expect(s.league).toBe("Liga I");
    expect(s.overall.ppg).toBeCloseTo(38 / 18, 10);
    expect(s.overall.form).toEqual(["W", "W", "D", "L", "W"]);
    expect(s.home).toEqual({ played: 9, won: 7, draw: 2, lost: 0, goalsFor: 20, goalsAgainst: 5 });
    expect(parseTeamStanding(entries, 1)).toBeNull();
    expect(parseCompactForm("wwdxl")).toEqual(["W", "W", "D", "L"]);
  });

  it("counts head-to-head from the fixture's home side, on 90-minute scores", () => {
    const h2h = parseHeadToHead(
      [
        { fixture: { status: { short: "FT" } }, teams: { home: { id: 1 }, away: { id: 2 } }, goals: { home: 2, away: 0 } },
        { fixture: { status: { short: "FT" } }, teams: { home: { id: 2 }, away: { id: 1 } }, goals: { home: 1, away: 1 } },
        { fixture: { status: { short: "AET" } }, teams: { home: { id: 2 }, away: { id: 1 } }, goals: { home: 2, away: 1 }, score: { fulltime: { home: 1, away: 1 } } },
        { fixture: { status: { short: "PST" } }, teams: { home: { id: 1 }, away: { id: 2 } }, goals: { home: null, away: null } },
        { fixture: { status: { short: "FT" } }, teams: { home: { id: 2 }, away: { id: 1 } }, goals: { home: 3, away: 0 } },
      ],
      1
    );
    expect(h2h).toEqual({ played: 4, homeWins: 1, draws: 2, awayWins: 1 });
  });
});

/* ---------------- Resolver ---------------- */

function fakeApi(routes: Record<string, unknown[]>) {
  const calls: string[] = [];
  const api = {
    call: async (path: string) => {
      calls.push(path);
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      if (!key) throw new ApiFootballError("API-Football returned an error", "upstream");
      return routes[key];
    },
  } as unknown as ApiFootballClient;
  return { api, calls };
}

const afRoutes = {
  "/teams?search=Sporting%20Gijon": [{ team: { id: 720, name: "Sporting Gijon", country: "Spain" } }],
  "/teams?search=Racing%20Santander": [{ team: { id: 4665, name: "Racing Santander", country: "Spain" } }],
  "/standings?team=720": [{ league: { name: "Segunda División", country: "Spain", standings: [[{ rank: 3, team: { id: 720 }, points: 33, form: "WDWWL", all: { played: 18, win: 9, draw: 6, lose: 3, goals: { for: 25, against: 15 } }, home: { played: 9, win: 6, draw: 2, lose: 1, goals: { for: 15, against: 6 } }, away: { played: 9, win: 3, draw: 4, lose: 2, goals: { for: 10, against: 9 } } }]] } }],
  "/standings?team=4665": [{ league: { name: "Segunda División", country: "Spain", standings: [[{ rank: 15, team: { id: 4665 }, points: 21, form: "LLDWL", all: { played: 18, win: 5, draw: 6, lose: 7, goals: { for: 18, against: 22 } }, home: { played: 9, win: 4, draw: 3, lose: 2, goals: { for: 12, against: 9 } }, away: { played: 9, win: 1, draw: 3, lose: 5, goals: { for: 6, against: 13 } } }]] } }],
  "/fixtures/headtohead?h2h=720-4665": [
    { fixture: { status: { short: "FT" } }, teams: { home: { id: 720 }, away: { id: 4665 } }, goals: { home: 2, away: 0 } },
    { fixture: { status: { short: "FT" } }, teams: { home: { id: 4665 }, away: { id: 720 } }, goals: { home: 0, away: 1 } },
    { fixture: { status: { short: "FT" } }, teams: { home: { id: 720 }, away: { id: 4665 } }, goals: { home: 1, away: 1 } },
  ],
  "/teams?search=Nowhere": [],
};

describe("team resolver", () => {
  it("uses football-data.org tables (with venue splits) before API-Football", async () => {
    const { api, calls } = fakeApi(afRoutes);
    const r = createTeamResolver({ tables: [eredivisie], api, cache: createLayeredCache([memoryLayer()]), season: 2026 });
    const res = await r.resolve("PSV");
    expect(res.team?.source).toBe("football-data.org (Eredivisie)");
    expect(res.team?.profile.home?.won).toBe(8);
    expect(calls).toHaveLength(0);
    expect(findInTables([eredivisie], "Heracles")?.row.team.id).toBe(2);
  });

  it("looks up lower-league teams on API-Football and caches every answer", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const { api, calls } = fakeApi(afRoutes);
    const r = createTeamResolver({ tables: [eredivisie], api, cache, season: 2026 });
    const res = await r.resolve("Sporting Gijón");
    expect(res.team?.source).toBe("API-Football (Segunda División, Spain)");
    expect(res.team?.apiFootballId).toBe(720);
    expect(res.team?.profile.away?.played).toBe(9);
    expect(calls).toEqual(["/teams?search=Sporting%20Gijon", "/standings?team=720&season=2026"]);

    const again = createTeamResolver({ tables: [], api, cache, season: 2026 });
    await again.resolve("Sporting Gijón");
    expect(calls).toHaveLength(2); // served from cache
  });

  it("reports why a team couldn't be found instead of silently using priors", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const { api } = fakeApi(afRoutes);
    const r = createTeamResolver({ tables: [], api, cache, season: 2026 });
    const missing = await r.resolve("Nowhere");
    expect(missing.team).toBeNull();
    expect(!missing.team && missing.gap).toMatch(/wasn't found/);

    const noKey = createTeamResolver({ tables: [], api: null, cache, season: 2026 });
    const res = await noKey.resolve("Sporting Gijón");
    expect(!res.team && res.gap).toMatch(/API_FOOTBALL_KEY is not configured/);

    const demo = createTeamResolver({ tables: [], api: null, cache, season: 2026, offlineReason: "not in the demo tables" });
    const offline = await demo.resolve("Sporting Gijón");
    expect(!offline.team && offline.gap).toBe("Sporting Gijón: not in the demo tables");
  });

  it("enforces the per-analysis upstream budget", async () => {
    const { api, calls } = fakeApi(afRoutes);
    const r = createTeamResolver({ tables: [], api, cache: createLayeredCache([memoryLayer()]), season: 2026, maxCalls: 1 });
    const res = await r.resolve("Sporting Gijón");
    expect(calls).toHaveLength(1);
    expect(!res.team && res.gap).toMatch(/budget/);
  });
});

/* ---------------- End to end ---------------- */

const liveMatches = (matches: FootballMatch[]): MatchesResponse => ({ source: "live", generatedAt: "", activeProviders: [], matches });

describe("analyzeRequest", () => {
  it("prices lower-league legs from looked-up data, with a single pick each", async () => {
    process.env.FOOTBALL_DATA_API_KEY = "test";
    const { api } = fakeApi(afRoutes);
    const resolver = createTeamResolver({ tables: [eredivisie], api, cache: createLayeredCache([memoryLayer()]), season: 2026 });
    const res = await analyzeRequest(
      {
        operator: "Test",
        demo: false,
        fixtures: [
          { home: "Sporting Gijón", away: "Racing Santander" },
          { home: "PSV", away: "Heracles Almelo" },
          { home: "Nowhere", away: "Atlantis" },
          { home: "Nowhere", away: "Atlantis", odds: [3.1, 3.2, 2.3] },
        ],
      },
      { getMatches: async () => liveMatches([]), loadTables: async () => [eredivisie], resolver }
    );
    const [segunda, ded, none, odds] = res.analysis.legs;

    expect(segunda.source).toBe("model");
    expect(segunda.pick).toBe("1");
    expect(segunda.pickLabel).toBe("Sporting Gijón");
    expect(segunda.dataSources).toContain("API-Football (Segunda División, Spain)");
    expect(segunda.dataSources?.some((s) => /head-to-head: last 3/.test(s))).toBe(true);

    // The Eredivisie bug: real table data, not 45/27/28.
    expect(ded.source).toBe("model");
    expect(Math.round(ded.probs.home * 100)).toBeGreaterThan(60);
    expect(ded.reasons.length).toBeGreaterThanOrEqual(1);

    expect(none.source).toBe("none");
    expect(none.badges).toContain("LOW DATA");
    expect(none.dataGaps?.join(" ")).toMatch(/wasn't found/);
    expect(odds.source).toBe("odds");
    expect(odds.pick).toBe("2");

    for (const l of res.analysis.legs) expect(["1", "X", "2"]).toContain(l.pick);
    expect(res.notes[0]).toMatch(/^2\/4 legs priced from both teams' real data/);
    expect(res.notes.join(" ")).toMatch(/Missing data/);
    delete process.env.FOOTBALL_DATA_API_KEY;
  });

  it("no longer trusts a matched fixture whose model fell back to priors", async () => {
    process.env.FOOTBALL_DATA_API_KEY = "test";
    // A live Eredivisie fixture the matches feed priced without a table (45/27/28).
    const fixture = {
      id: "fd-1", homeTeam: "PSV", awayTeam: "Heracles Almelo", homeCode: "PSV", awayCode: "HER", league: "Eredivisie",
      leagueCode: "DED", kickoff: "2026-12-20T15:00:00Z", status: "scheduled", homeProbability: 45, drawProbability: 27,
      awayProbability: 28, expectedGoals: 2.6, confidence: 30, category: "avoid", recommendedPick: "", pickProbability: 45,
      fairOdds: 2.22, keyFactors: [], dataQuality: "partial", refereeName: "TBA", refereeAvgCards: null, tacticalEdge: "",
    } as FootballMatch;
    const res = await analyzeRequest(
      { operator: "Test", demo: false, fixtures: [{ home: "PSV", away: "Heracles Almelo" }] },
      { getMatches: async () => liveMatches([fixture]), loadTables: async () => [eredivisie], resolver: createTeamResolver({ tables: [eredivisie], api: null, cache: createLayeredCache([memoryLayer()]), season: 2026 }) }
    );
    const leg = res.analysis.legs[0];
    expect(leg.league).toBe("Eredivisie");
    expect(leg.kickoff).toBe("2026-12-20T15:00:00Z");
    expect(Math.round(leg.probs.home * 100)).not.toBe(45);
    expect(leg.dataSources).toContain("football-data.org (Eredivisie)");
    delete process.env.FOOTBALL_DATA_API_KEY;
  });
});
