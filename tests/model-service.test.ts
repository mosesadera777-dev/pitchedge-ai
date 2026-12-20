import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { clearFootballDataCache, toSeasonResults, type RawFixture } from "@/src/lib/football-data";
import { getMatches } from "@/src/lib/matches-service";
import { computeModelReport, getModelReport } from "@/src/lib/model-service";
import { scorelineReasons } from "@/src/lib/prediction";
import { resetSharedCache } from "@/src/lib/shared-cache";

/* ---------------- Fake football-data.org ---------------- */

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function poisson(r: () => number, lambda: number) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L);
  return k - 1;
}

const team = (id: number) => ({ id, name: `Team ${id} FC`, shortName: `Team ${id}`, tla: `T${String(id).padStart(2, "0")}` });

/** 20-team season, ids 1–20 (1 strongest), all finished before 2026-12-01. */
function season(): RawFixture[] {
  const r = rng(42);
  const out: RawFixture[] = [];
  let id = 1000;
  let n = 0;
  for (let round = 0; round < 1; round++) {
    for (let h = 1; h <= 20; h++) {
      for (let a = 1; a <= 20; a++) {
        if (h === a) continue;
        const sa = Math.exp(0.4 - (0.8 * (h - 1)) / 19);
        const sd = Math.exp(-0.35 + (0.7 * (a - 1)) / 19);
        const aa = Math.exp(0.4 - (0.8 * (a - 1)) / 19);
        const ad = Math.exp(-0.35 + (0.7 * (h - 1)) / 19);
        const date = new Date(Date.UTC(2026, 7, 15) + Math.floor(n++ / 10) * 1.5 * 86_400_000).toISOString();
        out.push({
          id: id++,
          utcDate: date,
          status: "FINISHED",
          homeTeam: team(h),
          awayTeam: team(a),
          competition: { code: "PL", name: "Premier League" },
          score: { fullTime: { home: poisson(r, 1.2 * 1.3 * sa * sd), away: poisson(r, 1.2 * aa * ad) } },
        });
      }
    }
  }
  return out;
}

const SEASON = season();
const standings = {
  competition: { name: "Premier League" },
  standings: [
    {
      type: "TOTAL",
      table: Array.from({ length: 20 }, (_, i) => ({
        position: i + 1, team: team(i + 1), playedGames: 19, won: 12 - Math.floor(i / 2), draw: 4, lost: 3 + Math.floor(i / 2),
        goalsFor: 40 - i, goalsAgainst: 15 + i, goalDifference: 25 - 2 * i, points: 40 - 3 * Math.floor(i / 2), form: "W,D,W,L,W",
      })),
    },
  ],
};
const fixtures = {
  matches: [
    { id: 1, utcDate: "2026-12-20T15:00:00Z", status: "TIMED", homeTeam: team(1), awayTeam: team(20), competition: { code: "PL", name: "Premier League" } },
    { id: 2, utcDate: "2026-12-20T17:30:00Z", status: "TIMED", homeTeam: team(10), awayTeam: team(11), competition: { code: "PL", name: "Premier League" } },
    // A newly promoted side with no results in the fit falls back to the ratings model.
    { id: 3, utcDate: "2026-12-21T15:00:00Z", status: "TIMED", homeTeam: team(5), awayTeam: team(77), competition: { code: "PL", name: "Premier League" } },
  ],
};

let calls: string[] = [];

beforeEach(() => {
  process.env.FOOTBALL_DATA_API_KEY = "fd-test";
  calls = [];
  resetSharedCache();
  clearFootballDataCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v4/matches") return json(fixtures);
    if (url.pathname === "/v4/competitions/PL/standings") return json(standings);
    if (url.pathname === "/v4/competitions/PL/matches") return json({ matches: SEASON });
    return json({ message: "not in plan" }, 403);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete process.env.FOOTBALL_DATA_API_KEY;
});

describe("live predictions use Dixon-Coles", () => {
  it("prices fixtures from the scoreline model, with numeric reasons", async () => {
    const res = await getMatches();
    expect(res.source).toBe("live");
    const [strong, close, promoted] = res.matches;

    expect(strong.model).toBe("dixon-coles");
    expect(strong.features).toMatchObject({ eloWeight: 0, restAdjusted: false, calibrated: false });
    expect(strong.features!.probs.home).toBeCloseTo(strong.homeProbability / 100, 1);
    expect(strong.homeProbability).toBeGreaterThan(strong.awayProbability + 30);
    expect(strong.homeProbability + strong.drawProbability + strong.awayProbability).toBe(100);
    expect(strong.scoreline?.topScores).toHaveLength(3);
    expect(strong.scoreline!.homeGoals).toBeGreaterThan(strong.scoreline!.awayGoals);
    expect(strong.reasons?.[0]).toMatch(/Team 1 expected \d\.\d\d goals: attack \d\.\d\d× league average/);
    expect(strong.reasons!.length).toBeGreaterThanOrEqual(2);
    expect(strong.keyFactors.find((f) => f.label === "Home advantage")?.detail).toMatch(/home sides score \d+% more/);

    expect(close.model).toBe("dixon-coles");
    expect(Math.abs(close.homeProbability - close.awayProbability)).toBeLessThan(35); // mostly home advantage

    expect(promoted.model).toBe("ratings");
    expect(promoted.reasons).toBeUndefined();
  });

  it("only loads results a few leagues at a time, and caches them", async () => {
    await getMatches();
    await getMatches();
    expect(calls.filter((c) => c.startsWith("/v4/competitions/PL/matches")).length).toBe(1);
  });
});

describe("accuracy report", () => {
  it("backtests walk-forward and reports proper scores against the old model", async () => {
    const { report } = await computeModelReport();
    expect(report.source).toBe("live");
    const pl = report.leagues.find((l) => l.code === "PL")!;
    expect(pl.summary.n).toBeGreaterThan(200);
    expect(pl.summary.model.logLoss).toBeLessThan(pl.summary.baseRate.logLoss);
    expect(Number.isFinite(pl.summary.baseline.brier)).toBe(true);
    expect(report.pending).toContain("La Liga"); // 403 in this fake plan
    expect(report.reliability.some((b) => b.n > 0)).toBe(true);
    expect(report.decision.calibration.reason).toBeTruthy();
    // Football-Data.co.uk answers 403 in this fake: no xG, no market, no failure.
    expect(report.decision.xg).toMatchObject({ weight: 0 });
    expect(pl.summary.market).toBeUndefined();
    expect(calls.some((c) => c.includes("/mmz4281/"))).toBe(true);
  });

  it("never backtests inside a request: serves the stored report", async () => {
    const report = await getModelReport(); // API key set, no DATABASE_URL in tests
    expect(report.source).toBe("unavailable");
    expect(report.reason).toMatch(/DATABASE_URL/);
    expect(calls.some((c) => c.includes("/matches?status=FINISHED"))).toBe(false);
  });

  it("is upfront without live data", async () => {
    delete process.env.FOOTBALL_DATA_API_KEY;
    const report = await getModelReport();
    expect(report.source).toBe("unavailable");
    expect(report.reason).toMatch(/FOOTBALL_DATA_API_KEY/);
  });
});

describe("helpers", () => {
  it("uses the 90-minute score and skips unfinished matches", () => {
    const rs = toSeasonResults([
      { id: 1, utcDate: "2026-01-01T00:00:00Z", status: "FINISHED", homeTeam: team(1), awayTeam: team(2), score: { fullTime: { home: 3, away: 2 }, regularTime: { home: 2, away: 2 } } },
      { id: 2, utcDate: "2026-01-02T00:00:00Z", status: "SCHEDULED", homeTeam: team(1), awayTeam: team(2) },
    ]);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ homeGoals: 2, awayGoals: 2 });
  });

  it("orders reasons toward the pick", () => {
    const base = {
      homeGoals: 2.1, awayGoals: 0.7, over25: 0.55, btts: 0.4, topScores: [{ home: 2, away: 0, p: 0.13 }],
      homeAttack: 1.4, homeDefence: 0.8, awayAttack: 0.8, awayDefence: 1.2, homeAdvantage: 1.3, calibrated: false,
    };
    expect(scorelineReasons("A", "B", { ...base, probs: { home: 0.65, draw: 0.2, away: 0.15 } })[0]).toMatch(/^A expected 2\.10 goals/);
    expect(scorelineReasons("A", "B", { ...base, probs: { home: 0.15, draw: 0.2, away: 0.65 } })[0]).toMatch(/^B expected 0\.70 goals/);
    expect(scorelineReasons("A", "B", { ...base, probs: { home: 0.34, draw: 0.33, away: 0.33 } })[0]).toMatch(/^Most likely score 2-0 \(13%\)/);
  });
});
