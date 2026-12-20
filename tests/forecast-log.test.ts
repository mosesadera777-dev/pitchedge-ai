import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));
import type { RawFixture } from "@/src/lib/football-data";
import { LONG_RUN_BASE, MIN_GROUP, buildLiveTrackRecord, normalized, rowsFromMatches, type GradedForecast } from "@/src/lib/forecast-log";
import { getLiveTrackRecord, gradeForecasts, logForecasts } from "@/src/lib/forecast-log-service";
import type { Sql } from "@/src/lib/settlement-service";
import { resetSharedCache } from "@/src/lib/shared-cache";
import type { FootballMatch } from "@/src/types/football";

const NOW = new Date("2026-12-19T12:00:00Z");

const match = (over: Partial<FootballMatch>): FootballMatch =>
  ({
    id: "fd-1", homeTeam: "Arsenal", awayTeam: "Chelsea", homeCode: "ARS", awayCode: "CHE", league: "Premier League",
    leagueCode: "PL", kickoff: "2026-12-20T15:00:00Z", status: "scheduled", homeProbability: 50, drawProbability: 26,
    awayProbability: 24, expectedGoals: 2.7, confidence: 60, category: "lean", recommendedPick: "Arsenal win",
    pickProbability: 50, fairOdds: 2, keyFactors: [], dataQuality: "full", refereeName: "TBA", refereeAvgCards: null,
    tacticalEdge: "", model: "dixon-coles", ...over,
  }) as FootballMatch;

/** Fake SQL: records every query and answers by keyword. */
function fakeSql(answer: (q: string, values: unknown[]) => Record<string, unknown>[] | Error = () => []) {
  const calls: Array<{ q: string; values: unknown[] }> = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join("?").replace(/\s+/g, " ").trim();
    calls.push({ q, values });
    const a = answer(q, values);
    if (a instanceof Error) throw a;
    return a;
  }) as Sql;
  return { sql, calls };
}

beforeEach(() => resetSharedCache());

describe("forecast rows", () => {
  it("logs only live fixtures that haven't kicked off, with exact probabilities", () => {
    const features = { probs: { home: 0.503, draw: 0.262, away: 0.235 }, homeRest: 3, awayRest: 6.5, eloDiff: 120, eloWeight: 0.2, xgWeight: 0.3, restAdjusted: true, calibrated: false };
    const rows = rowsFromMatches(
      [
        match({ features }),
        match({ id: "fd-2", model: undefined }),
        match({ id: "demo-3" }),
        match({ id: "fd-4", status: "finished" }),
        match({ id: "fd-5", kickoff: "2026-12-19T11:00:00Z" }),
      ],
      NOW
    );
    expect(rows.map((r) => r.matchId)).toEqual(["fd-1", "fd-2"]);
    expect(rows[0].probs.home).toBeCloseTo(0.503, 3);
    expect(rows[0].context).toMatchObject({ features: { homeRest: 3, eloDiff: 120, restAdjusted: true }, dataQuality: "full" });
    expect(rows[1]).toMatchObject({ model: "ratings", probs: { home: 0.5, draw: 0.26, away: 0.24 } });
    expect(normalized({ home: 0, draw: 0, away: 0 })).toEqual({ home: 1 / 3, draw: 1 / 3, away: 1 / 3 });
  });
});

describe("live track record", () => {
  const graded = (i: number, p: [number, number, number], score: [number, number], league = "PL"): GradedForecast => ({
    matchId: `fd-${i}`, kickoff: new Date(Date.UTC(2026, 10, 1) + i * 3600_000).toISOString(), home: `H${i}`, away: `A${i}`,
    leagueCode: league, league: league === "PL" ? "Premier League" : "La Liga", model: "dixon-coles", modelVersion: "2.1.0",
    probs: { home: p[0], draw: p[1], away: p[2] }, pick: "", homeGoals: score[0], awayGoals: score[1],
  });

  it("scores graded forecasts against the naive split, by league and model", () => {
    const rows = [
      ...Array.from({ length: MIN_GROUP }, (_, i) => graded(i, [0.7, 0.2, 0.1], i % 4 === 0 ? [0, 0] : [2, 0])),
      ...Array.from({ length: 5 }, (_, i) => graded(100 + i, [0.3, 0.3, 0.4], [0, 1], "PD")),
    ];
    const t = buildLiveTrackRecord(rows, 7, NOW);
    expect(t).toMatchObject({ configured: true, graded: 25, pending: 7 });
    expect(t.overall!.n).toBe(25);
    expect(t.overall!.logLoss).toBeLessThan(t.baseRate!.logLoss);
    expect(t.byLeague.map((g) => g.key)).toEqual(["PL"]); // La Liga below MIN_GROUP
    expect(t.byModel[0].label).toBe("Dixon-Coles v2.1.0");
    expect(t.recent[0]).toMatchObject({ matchId: "fd-104", favourite: "away", outcome: "away", hit: true, score: "0-1" });
    expect(t.since).toBe(rows[0].kickoff);
    expect(buildLiveTrackRecord([], 3, NOW)).toMatchObject({ configured: true, graded: 0, pending: 3, overall: null });
    expect(LONG_RUN_BASE.home + LONG_RUN_BASE.draw + LONG_RUN_BASE.away).toBeCloseTo(1, 10);
    expect(t.clubElo).toBeNull(); // nothing logged with ClubElo
  });

  it("compares with ClubElo only on matches both priced", () => {
    const elo = { home: 0.5, draw: 0.3, away: 0.2 };
    const rows = [
      ...Array.from({ length: MIN_GROUP }, (_, i) => ({ ...graded(i, [0.7, 0.2, 0.1], [2, 0]), clubElo: elo })),
      ...Array.from({ length: 5 }, (_, i) => graded(100 + i, [0.3, 0.3, 0.4], [0, 1])),
      { ...graded(200, [0.6, 0.2, 0.2], [1, 0]), clubElo: { home: Number.NaN, draw: 0.3, away: 0.2 } }, // unusable
    ];
    const t = buildLiveTrackRecord(rows, 0, NOW);
    expect(t.graded).toBe(26);
    expect(t.clubElo!.model.n).toBe(MIN_GROUP);
    expect(t.clubElo!.clubElo.n).toBe(MIN_GROUP);
    expect(t.clubElo!.model.logLoss).toBeLessThan(t.clubElo!.clubElo.logLoss); // 0.7 on home wins beats 0.5
    expect(buildLiveTrackRecord(rows.slice(0, MIN_GROUP - 1), 0, NOW).clubElo).toBeNull();
  });
});

describe("forecast log service", () => {
  it("upserts pre-kickoff forecasts in one query, throttled", async () => {
    const { sql, calls } = fakeSql();
    const deps = { sql, now: () => NOW };
    expect(await logForecasts([match({}), match({ id: "fd-2" })], deps)).toBe(2);
    expect(await logForecasts([match({})], deps)).toBe(0); // within the 20-minute interval
    expect(calls).toHaveLength(1);
    expect(calls[0].q).toMatch(/INSERT INTO forecast_log/);
    expect(calls[0].q).toMatch(/WHERE forecast_log.outcome IS NULL AND forecast_log.kickoff > \?/);
    const payload = JSON.parse(String(calls[0].values[2]));
    expect(payload.map((r: { match_id: string }) => r.match_id)).toEqual(["fd-1", "fd-2"]);
    expect(await logForecasts([match({ id: "demo-1" })], { sql, now: () => NOW }, { force: true })).toBe(0);
  });

  it("is a no-op without a database", async () => {
    delete process.env.DATABASE_URL;
    expect(await logForecasts([match({})])).toBe(0);
    expect(await getLiveTrackRecord()).toMatchObject({ configured: false });
  });

  it("grades finished fixtures, voids cancelled ones and leaves the rest pending", async () => {
    const { sql, calls } = fakeSql((q) =>
      q.startsWith("UPDATE forecast_log SET last_checked_at")
        ? [
            { match_id: "fd-1", kickoff: "2026-12-18T15:00:00Z" },
            { match_id: "fd-2", kickoff: "2026-12-18T15:00:00Z" },
            { match_id: "fd-3", kickoff: "2026-12-19T09:00:00Z" },
          ]
        : []
    );
    const results = new Map<number, RawFixture>([
      [1, { id: 1, utcDate: "2026-12-18T15:00:00Z", status: "FINISHED", score: { fullTime: { home: 1, away: 2 } } }],
      [2, { id: 2, utcDate: "2026-12-18T15:00:00Z", status: "CANCELLED" }],
      [3, { id: 3, utcDate: "2026-12-19T09:00:00Z", status: "IN_PLAY" }],
    ]);
    const fetchResults = vi.fn(async () => results);
    const r = await gradeForecasts({ sql, fetchResults, now: () => NOW });
    expect(r).toEqual({ checked: 3, graded: 2 });
    expect(fetchResults).toHaveBeenCalledWith([1, 2, 3]);
    const updates = calls.slice(1);
    expect(updates[0].q).toMatch(/home_goals = \?, away_goals = \?, outcome = \?/);
    expect(updates[0].values.slice(0, 3)).toEqual([1, 2, "away"]);
    expect(updates[1].q).toMatch(/outcome = 'void'/);
    expect(updates).toHaveLength(2);
  });

  it("builds the public record from graded rows and explains a missing schema", async () => {
    const { sql } = fakeSql((q) =>
      q.startsWith("SELECT match_id")
        ? [{ match_id: "fd-9", kickoff: new Date("2026-12-14T15:00:00Z"), home: "Arsenal", away: "Chelsea", league_code: "PL", league: "Premier League", model: "dixon-coles", model_version: "2.1.0", p_home: 0.5, p_draw: 0.26, p_away: 0.24, pick: "Arsenal win", home_goals: 2, away_goals: 1 }]
        : q.startsWith("SELECT count")
          ? [{ n: 4 }]
          : []
    );
    const t = await getLiveTrackRecord({ sql, fetchResults: async () => new Map(), now: () => NOW });
    expect(t).toMatchObject({ configured: true, graded: 1, pending: 4, recent: [{ label: "Arsenal vs Chelsea", hit: true, score: "2-1" }] });

    const missing = Object.assign(new Error('relation "forecast_log" does not exist'), { code: "42P01" });
    const broken = fakeSql(() => missing);
    expect(await getLiveTrackRecord({ sql: broken.sql, now: () => NOW })).toMatchObject({ configured: true, reason: expect.stringMatching(/db\/schema\.sql/) });
  });
});
