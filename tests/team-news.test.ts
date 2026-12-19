import { describe, expect, it, vi } from "vitest";
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));
import { ApiFootballError, type ApiFootballClient } from "@/src/lib/api-football";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { analyzeJackpot } from "@/src/lib/jackpot";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import {
  createTeamNewsLoader,
  enrichAbsences,
  findDayFixture,
  inLineupWindow,
  isKeyAbsence,
  newsLine,
  parseDayFixtures,
  parseInjuries,
  parseLineup,
  type RawDayFixture,
  type TeamNews,
} from "@/src/lib/team-news";
import { createTeamResolver } from "@/src/lib/team-data-service";
import type { FootballMatch, MatchesResponse } from "@/src/types/football";

const KICKOFF = "2026-12-20T15:00:00+00:00";

const dayRaw: RawDayFixture[] = [
  { fixture: { id: 501, date: KICKOFF }, league: { id: 39, name: "Premier League", country: "England" }, teams: { home: { id: 42, name: "Arsenal" }, away: { id: 49, name: "Chelsea" } } },
  { fixture: { id: 502, date: "2026-12-20T17:30:00+00:00" }, league: { id: 179, name: "Premiership", country: "Scotland" }, teams: { home: { id: 1386, name: "Dundee United" }, away: { id: 247, name: "Celtic" } } },
  { fixture: { id: 503 }, teams: { home: { id: 1, name: "Broken" } } },
];

const injuriesRaw = [
  { player: { id: 1460, name: "B. Saka", type: "Missing Fixture", reason: "Hamstring Injury" }, team: { id: 42, name: "Arsenal" } },
  { player: { id: 1460, name: "B. Saka", type: "Missing Fixture", reason: "Hamstring Injury" }, team: { id: 42, name: "Arsenal" } },
  { player: { id: 2000, name: "A. Backup", type: "Questionable", reason: "Knock" }, team: { id: 42, name: "Arsenal" } },
  { player: { id: 3000, name: "C. Player", type: "Missing Fixture", reason: "Suspended" }, team: { id: 49, name: "Chelsea" } },
];

const lineupsRaw = [
  { team: { id: 42 }, formation: "4-3-3", coach: { name: "Coach A" }, startXI: [{ player: { id: 1, name: "D. Raya", pos: "G" } }] },
  { team: { id: 49 }, formation: "4-2-3-1", startXI: [{ player: { id: 2, name: "R. Sánchez", pos: "G" } }] },
];

function fakeApi(routes: Record<string, unknown[] | Error>, wait = () => 0) {
  const calls: string[] = [];
  const api = {
    call: async (path: string) => {
      calls.push(path);
      const key = Object.keys(routes).find((k) => path.startsWith(k));
      if (!key) throw new ApiFootballError("API-Football returned an error", "upstream");
      const v = routes[key];
      if (v instanceof Error) throw v;
      return v;
    },
    minuteWaitMs: wait,
  } as unknown as ApiFootballClient;
  return { api, calls };
}

const routes = {
  "/fixtures?date=2026-12-20": dayRaw,
  "/injuries?fixture=501": injuriesRaw,
  "/injuries?fixture=502": [],
  "/fixtures/lineups?fixture=501": lineupsRaw,
};

describe("team news parsing", () => {
  it("parses the day's fixtures and finds a match by fuzzy names and kickoff", () => {
    const day = parseDayFixtures(dayRaw);
    expect(day).toHaveLength(2);
    expect(day[0]).toMatchObject({ id: 501, leagueId: 39, homeId: 42, awayId: 49 });
    expect(findDayFixture(day, "Arsenal FC", "Chelsea FC", "2026-12-20T15:00:00Z")?.id).toBe(501);
    expect(findDayFixture(day, "Chelsea", "Arsenal", KICKOFF)).toBeNull(); // home/away order matters
    expect(findDayFixture(day, "Arsenal", "Chelsea", "2026-12-21T15:00:00Z")).toBeNull(); // wrong day
    expect(findDayFixture(day, "Dundee", "Celtic", "2026-12-20T17:30:00Z")).toBeNull(); // Dundee ≠ Dundee United
  });

  it("lists absences per team, ruled out first, and tags key players", () => {
    const arsenal = parseInjuries(injuriesRaw, 42);
    expect(arsenal.map((a) => [a.name, a.status])).toEqual([
      ["B. Saka", "out"],
      ["A. Backup", "doubtful"],
    ]);
    const tagged = enrichAbsences(arsenal, [{ id: "af-1460", goals: 9, assists: 6 }]);
    expect(tagged[0]).toMatchObject({ goals: 9, assists: 6 });
    expect(isKeyAbsence(tagged[0])).toBe(true);
    expect(isKeyAbsence(tagged[1])).toBe(false);

    const news: TeamNews = {
      fixtureId: 501,
      league: "Premier League",
      home: { team: "Arsenal", absences: tagged, lineup: null },
      away: { team: "Chelsea", absences: parseInjuries(injuriesRaw, 49), lineup: null },
      lineupsConfirmed: false,
      checkedAt: KICKOFF,
    };
    expect(newsLine(news)).toBe(
      "Team news: Arsenal 1 out (incl. B. Saka, 9 goals), 1 doubtful; Chelsea 1 out — not reflected in the probabilities"
    );
    expect(newsLine({ ...news, home: { ...news.home, absences: [] }, away: { ...news.away, absences: [] } })).toBeNull();
  });

  it("parses lineups and only asks for them near kickoff", () => {
    expect(parseLineup(lineupsRaw, 42)).toEqual({ formation: "4-3-3", coach: "Coach A", startXI: [{ name: "D. Raya", pos: "G" }] });
    expect(parseLineup(lineupsRaw, 7)).toBeNull();
    const k = Date.parse(KICKOFF);
    expect(inLineupWindow(KICKOFF, k - 2 * 3600_000)).toBe(false);
    expect(inLineupWindow(KICKOFF, k - 60 * 60_000)).toBe(true);
    expect(inLineupWindow(KICKOFF, k + 3600_000)).toBe(false);
  });
});

describe("team news loader", () => {
  it("shares one day-fixtures call across matches and caches injuries", async () => {
    const { api, calls } = fakeApi(routes);
    const cache = createLayeredCache([memoryLayer()]);
    const now = () => Date.parse("2026-12-19T12:00:00Z");
    const loader = createTeamNewsLoader({ api, cache, now, playersFor: async () => [{ id: "af-1460", goals: 9, assists: 6 }] });
    const a = await loader.forMatch("Arsenal", "Chelsea", KICKOFF);
    const b = await loader.forMatch("Dundee United", "Celtic", "2026-12-20T17:30:00Z");
    expect(a.status).toBe("ok");
    expect(b.status).toBe("ok");
    if (a.status !== "ok") return;
    expect(a.news.home.absences[0]).toMatchObject({ name: "B. Saka", goals: 9 });
    expect(a.news.home.lineup).toBeNull(); // a day out: no lineup request
    expect(calls).toEqual(["/fixtures?date=2026-12-20&timezone=UTC", "/injuries?fixture=501", "/injuries?fixture=502"]);

    // A second loader (another request) is served from the shared cache.
    const again = fakeApi(routes);
    await createTeamNewsLoader({ api: again.api, cache, now }).forMatch("Arsenal", "Chelsea", KICKOFF);
    expect(again.calls).toEqual([]);
  });

  it("adds confirmed lineups inside the window", async () => {
    const { api, calls } = fakeApi(routes);
    const loader = createTeamNewsLoader({ api, cache: createLayeredCache([memoryLayer()]), now: () => Date.parse(KICKOFF) - 45 * 60_000 });
    const r = await loader.forMatch("Arsenal", "Chelsea", KICKOFF);
    expect(r.status === "ok" && r.news.lineupsConfirmed).toBe(true);
    expect(calls).toContain("/fixtures/lineups?fixture=501");
  });

  it("never waits for the per-minute window, respects its call cap and degrades gracefully", async () => {
    const busy = fakeApi(routes, () => 5_000);
    const deferred = createTeamNewsLoader({ api: busy.api, cache: createLayeredCache([memoryLayer()]) });
    expect(await deferred.forMatch("Arsenal", "Chelsea", KICKOFF)).toMatchObject({ status: "unavailable", reason: expect.stringMatching(/per-minute/) });
    expect(busy.calls).toEqual([]);
    expect(deferred.deferred()).toBe(1);

    const capped = fakeApi(routes);
    const one = createTeamNewsLoader({ api: capped.api, cache: createLayeredCache([memoryLayer()]), maxCalls: 1 });
    expect(await one.forMatch("Arsenal", "Chelsea", KICKOFF)).toMatchObject({ status: "unavailable", reason: expect.stringMatching(/save API-Football requests/) });
    expect(capped.calls).toHaveLength(1);

    const plan = fakeApi({ "/fixtures?date=": new ApiFootballError("This season is not included in your API-Football plan", "plan") });
    const planCache = createLayeredCache([memoryLayer()]);
    expect(await createTeamNewsLoader({ api: plan.api, cache: planCache }).forMatch("Arsenal", "Chelsea", KICKOFF)).toMatchObject({
      status: "unavailable",
      reason: expect.stringMatching(/plan/),
    });
    // Backs off: the next visit doesn't spend another request.
    expect(await createTeamNewsLoader({ api: plan.api, cache: planCache }).forMatch("Arsenal", "Chelsea", KICKOFF)).toMatchObject({ reason: expect.stringMatching(/plan/) });
    expect(plan.calls).toHaveLength(1);

    expect(await createTeamNewsLoader({ api: null, cache: createLayeredCache([memoryLayer()]) }).forMatch("A", "B", KICKOFF)).toMatchObject({ status: "unavailable" });
    expect(await createTeamNewsLoader({ api: capped.api, cache: createLayeredCache([memoryLayer()]) }).forMatch("Arsenal", "Chelsea", "")).toMatchObject({
      reason: "kickoff time unknown",
    });
    expect(await createTeamNewsLoader({ api: fakeApi(routes).api, cache: createLayeredCache([memoryLayer()]) }).forMatch("Leeds", "Hull", KICKOFF)).toMatchObject({
      reason: "fixture not found on API-Football",
    });
  });
});

describe("team news in the jackpot", () => {
  it("adds news to legs kicking off soon without changing picks", async () => {
    process.env.FOOTBALL_DATA_API_KEY = "test";
    const live: MatchesResponse = { source: "live", generatedAt: "2026-12-19T12:00:00Z", activeProviders: [], matches: [] };
    const { api, calls } = fakeApi(routes);
    const news = createTeamNewsLoader({ api, cache: createLayeredCache([memoryLayer()]), now: () => Date.parse("2026-12-19T12:00:00Z") });
    const fixtures = [
      { home: "Arsenal", away: "Chelsea", odds: [2.0, 3.5, 3.9] as [number, number, number] },
      { home: "Leeds", away: "Hull", odds: [2.2, 3.3, 3.3] as [number, number, number] },
    ];
    const deps = {
      getMatches: async () => live,
      loadTables: async () => [],
      resolver: createTeamResolver({ tables: [], api: null, cache: createLayeredCache([memoryLayer()]), season: 2026 }),
      odds: null,
      now: () => new Date("2026-12-19T12:00:00Z"),
    };
    // Kickoffs come from the fixture list; give the first leg one.
    const withKickoff = {
      ...deps,
      getMatches: async () => ({ ...live, matches: [{ id: "fd-9", homeTeam: "Arsenal", awayTeam: "Chelsea", kickoff: "2026-12-20T15:00:00Z", status: "scheduled", league: "Premier League", leagueCode: "PL", homeProbability: 50, drawProbability: 25, awayProbability: 25, dataQuality: "partial" } as FootballMatch] }),
    };
    const res = await analyzeRequest({ operator: "Test", demo: false, fixtures }, { ...withKickoff, news });
    const plain = await analyzeRequest({ operator: "Test", demo: false, fixtures }, { ...withKickoff, news: null });
    const [ars, leeds] = res.analysis.legs;
    expect(ars.news?.fixtureId).toBe(501);
    expect(ars.reasons.at(-1)).toMatch(/^Team news: Arsenal 1 out, 1 doubtful; Chelsea 1 out/);
    expect(leeds.news).toBeUndefined(); // no kickoff known → not looked up
    expect(res.analysis.legs.map((l) => l.pick)).toEqual(plain.analysis.legs.map((l) => l.pick));
    expect(res.notes.join(" ")).toMatch(/Team news \(API-Football injuries\) checked for 1 leg/);
    expect(calls).toEqual(["/fixtures?date=2026-12-20&timezone=UTC", "/injuries?fixture=501"]);
    expect(analyzeJackpot([{ ...ars, news: undefined }]).legs[0].reasons.join(" ")).not.toMatch(/Team news/);
    delete process.env.FOOTBALL_DATA_API_KEY;
  });
});

describe("GET /api/matches/news", () => {
  it("validates the id and is upfront without live data", async () => {
    const { GET } = await import("@/app/api/matches/news/route");
    expect((await GET(new Request("https://pitchedge.test/api/matches/news?id=../../x"))).status).toBe(400);
    const res = await GET(new Request("https://pitchedge.test/api/matches/news?id=fd-123"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "unavailable", reason: "team news needs live data (demo mode)" });
  });
});
