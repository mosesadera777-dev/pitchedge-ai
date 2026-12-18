import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

// Fake Neon client: routes each query by its SQL text.
type Row = Record<string, unknown>;
const db: {
  fail: Error | null;
  pending: Row[];
  claimed: Row[];
  updates: Array<{ sql: string; values: unknown[] }>;
  inserted: boolean;
  existingSlip: Row | null;
  archive: Row[];
} = { fail: null, pending: [], claimed: [], updates: [], inserted: true, existingSlip: null, archive: [] };

async function fakeSql(strings: TemplateStringsArray, ...values: unknown[]): Promise<Row[]> {
  const text = strings.join("?");
  if (db.fail) throw db.fail;
  if (text.includes("FROM predictions") && text.trim().startsWith("SELECT")) return db.pending;
  if (text.includes("UPDATE predictions")) {
    db.updates.push({ sql: text, values });
    return [{ id: values[3] }];
  }
  if (text.includes("UPDATE slip_snapshots SET last_checked_at")) return db.claimed;
  if (text.includes("UPDATE slip_snapshots")) {
    db.updates.push({ sql: text, values });
    return [];
  }
  if (text.includes("INSERT INTO slip_snapshots")) return db.inserted ? [{ id: 1 }] : [];
  if (text.includes("SELECT slip FROM slip_snapshots")) return db.existingSlip ? [db.existingSlip] : [];
  if (text.includes("FROM slip_snapshots")) return db.archive;
  return [];
}

vi.mock("@/src/lib/db", () => ({
  isDatabaseConfigured: () => Boolean(process.env.DATABASE_URL),
  isSchemaMissingError: (err: unknown) => (err as { code?: string })?.code === "42P01",
  getDb: () => fakeSql,
}));

const results = vi.fn();
vi.mock("@/src/lib/football-data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/src/lib/football-data")>();
  return {
    ...actual,
    fetchMatchResults: (ids: number[]) => results(ids),
  };
});

import { POST as login } from "@/app/api/auth/login/route";
import { POST as autoSettle } from "@/app/api/settle/auto/route";
import { GET as archiveGet } from "@/app/api/slips/archive/route";
import { FootballDataError } from "@/src/lib/football-data";
import { resetRateLimits } from "@/src/lib/rate-limit";
import { archiveSlip, autoSettlePredictions, gradeArchivedSlips, getRecentSlips, type Sql } from "@/src/lib/settlement-service";
import { resetSharedCache } from "@/src/lib/shared-cache";
import type { Slip, SlipLeg } from "@/src/lib/slips";

const ORIGIN = "https://pitchedge.test";
const PASSWORD = "correct horse battery staple";

function req(path: string, init: { method?: string; cookie?: string; origin?: string | null; ip?: string; body?: string } = {}) {
  const headers = new Headers();
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  headers.set("cf-connecting-ip", init.ip ?? "203.0.113.7");
  if (init.body) {
    headers.set("content-type", "application/json");
    headers.set("content-length", String(init.body.length));
  }
  return new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body: init.body });
}

async function signIn(): Promise<string> {
  const res = await login(
    new Request(`${ORIGIN}/api/auth/login`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" },
      body: JSON.stringify({ password: PASSWORD }),
    })
  );
  expect(res.status).toBe(200);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const fixture = (id: number, status: string, home: number | null, away: number | null) => ({
  id,
  utcDate: "2026-12-17T15:00:00Z",
  status,
  score: { fullTime: { home, away } },
});

const pendingRow = (id: number, matchId: string | null, label: string, pick: string, odds = "1.80") => ({
  id, match_id: matchId, match_label: label, ai_assessment: pick, odds, stake_units: 1, kickoff: "2026-12-17T15:00:00Z",
});

beforeEach(() => {
  process.env.ADMIN_PASSWORD = PASSWORD;
  process.env.JWT_SECRET = "test-secret-that-is-definitely-longer-than-32-chars";
  process.env.DATABASE_URL = "postgres://fake";
  process.env.FOOTBALL_DATA_API_KEY = "test-key";
  Object.assign(db, { fail: null, pending: [], claimed: [], updates: [], inserted: true, existingSlip: null, archive: [] });
  results.mockReset();
  results.mockResolvedValue(new Map());
  resetRateLimits();
  resetSharedCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("POST /api/settle/auto — access control", () => {
  it("requires admin auth to be configured (503)", async () => {
    delete process.env.ADMIN_PASSWORD;
    const res = await autoSettle(req("/api/settle/auto", { method: "POST" }));
    expect(res.status).toBe(503);
    expect(results).not.toHaveBeenCalled();
  });

  it("rejects anonymous callers with 401 and cross-origin callers with 403", async () => {
    expect((await autoSettle(req("/api/settle/auto", { method: "POST" }))).status).toBe(401);
    const cookie = await signIn();
    expect((await autoSettle(req("/api/settle/auto", { method: "POST", cookie, origin: "https://evil.example" }))).status).toBe(403);
    expect((await autoSettle(req("/api/settle/auto", { method: "POST", cookie, origin: null }))).status).toBe(403);
    expect(results).not.toHaveBeenCalled();
  });

  it("is rate limited with 429 and Retry-After", async () => {
    const cookie = await signIn();
    let last: Response | null = null;
    for (let i = 0; i < 31; i++) last = await autoSettle(req("/api/settle/auto", { method: "POST", cookie, ip: "198.51.100.20" }));
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("rejects request bodies and explains missing configuration", async () => {
    const cookie = await signIn();
    expect((await autoSettle(req("/api/settle/auto", { method: "POST", cookie, body: "{}" }))).status).toBe(413);
    delete process.env.FOOTBALL_DATA_API_KEY;
    const res = await autoSettle(req("/api/settle/auto", { method: "POST", cookie }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/FOOTBALL_DATA_API_KEY/);
  });

  it("never leaks database or upstream error details", async () => {
    const cookie = await signIn();
    db.fail = Object.assign(new Error('relation "secret_table" password=hunter2'), { code: "XX000" });
    const res = await autoSettle(req("/api/settle/auto", { method: "POST", cookie }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/secret_table|hunter2|stack/i);

    db.fail = null;
    db.pending = [pendingRow(1, "fd-10", "Arsenal vs Chelsea", "Arsenal to win")];
    results.mockRejectedValue(new FootballDataError("football-data.org responded 500 token=abc", 500));
    const up = await autoSettle(req("/api/settle/auto", { method: "POST", cookie }));
    expect(up.status).toBe(502);
    expect(await up.text()).not.toMatch(/token=abc/);
  });
});

describe("POST /api/settle/auto — settlement", () => {
  it("settles finished picks, computes P/L server-side and reports the rest", async () => {
    const cookie = await signIn();
    db.pending = [
      pendingRow(1, "fd-10", "Arsenal vs Chelsea", "Arsenal to win", "2.00"),
      pendingRow(2, "fd-11", "Lyon vs PSG", "PSG win or draw", "1.40"),
      pendingRow(3, "fd-12", "Inter vs Milan", "Over 2.5 goals"),
      pendingRow(4, "fd-13", "Ajax vs PSV", "BTTS: Yes"),
      pendingRow(5, "fd-14", "Celtic vs Rangers", "Celtic to win"),
      pendingRow(6, "fd-15", "Porto vs Benfica", "Porto to win"),
      pendingRow(7, "demo-3", "Demo vs Demo", "Demo to win"),
      pendingRow(8, "fd-16", "Roma vs Lazio", "Correct score 2-1"),
    ];
    results.mockResolvedValue(
      new Map([
        [10, fixture(10, "FINISHED", 2, 0)],
        [11, fixture(11, "FINISHED", 1, 1)],
        [12, fixture(12, "FINISHED", 1, 0)],
        [13, fixture(13, "FINISHED", 2, 2)],
        [14, fixture(14, "CANCELLED", null, null)],
        [15, fixture(15, "IN_PLAY", 0, 0)],
      ])
    );
    const res = await autoSettle(req("/api/settle/auto", { method: "POST", cookie }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    const body = await res.json();
    expect(body).toMatchObject({ checked: 8, won: 3, lost: 1, void: 1, stillPending: 1 });
    expect(body.needsManual.map((n: { id: number }) => n.id)).toEqual([7, 8]);
    expect(results).toHaveBeenCalledWith([10, 11, 12, 13, 14, 15]);

    const byId = Object.fromEntries(body.settled.map((s: { id: number }) => [s.id, s]));
    expect(byId[1]).toMatchObject({ result: "WON", score: "2–0", netUnits: 1 });
    expect(byId[2]).toMatchObject({ result: "WON" });
    expect(byId[3]).toMatchObject({ result: "LOST", netUnits: -1 });
    expect(byId[4]).toMatchObject({ result: "WON" });
    expect(byId[5]).toMatchObject({ result: "VOID", netUnits: 0 });
    // Every update is guarded on PENDING so manual settlements are never overwritten.
    expect(db.updates.filter((u) => u.sql.includes("UPDATE predictions")).every((u) => u.sql.includes("result = 'PENDING'"))).toBe(true);
  });

  it("makes no upstream call when nothing is linked to a live fixture", async () => {
    const summary = await autoSettlePredictions({
      sql: fakeSql as Sql,
      fetchResults: results,
      now: () => new Date("2026-12-18T12:00:00Z"),
    });
    expect(summary.checked).toBe(0);
    expect(results).not.toHaveBeenCalled();
  });
});

/* ---------------- Slip archive ---------------- */

const leg = (matchId: string, market: SlipLeg["market"], kickoff = "2026-12-17T15:00:00Z"): SlipLeg => ({
  matchId, homeTeam: "A", awayTeam: "B", league: "L", leagueCode: "PL", kickoff, market,
  marketLabel: market, probability: 80, fairOdds: 1.25, confidence: 70, confidenceBadge: "High", reasoning: [],
});

const slip = (legs: SlipLeg[], kind: Slip["kind"] = "daily"): Slip & { generatedAt: string } => ({
  kind, key: kind === "daily" ? "2026-12-17" : "2026-W51", title: kind === "daily" ? "Daily Top-5 Slip" : "Safe Weekly Slip",
  windowLabel: "w", legs, combinedProbability: 40, combinedFairOdds: 2.5,
  risk: { variance: "Low", expectedLosingLegs: 1, legStdDev: 0.5, weakestLeg: 70, averageConfidence: 70 },
  notes: [], generatedAt: "2026-12-17T08:00:00Z",
});

describe("slip archive", () => {
  const now = () => new Date("2026-12-18T12:00:00Z");

  it("archives the first snapshot and serves the canonical one on conflict", async () => {
    const mine = slip([leg("fd-1", "HOME")]);
    expect(await archiveSlip(mine, { sql: fakeSql as Sql })).toBe(mine);

    db.inserted = false;
    const theirs = slip([leg("fd-2", "AWAY")]);
    db.existingSlip = { slip: theirs };
    expect((await archiveSlip(mine, { sql: fakeSql as Sql })).legs[0].matchId).toBe("fd-2");

    // Empty slips are never archived.
    const empty = slip([]);
    expect(await archiveSlip(empty, { sql: async () => { throw new Error("should not query"); } })).toBe(empty);
  });

  it("grades due legs in one upstream batch and stores the tally", async () => {
    db.claimed = [{ id: 7, slip: slip([leg("fd-1", "HOME"), leg("fd-2", "OVER_1_5"), leg("fd-3", "DC_X2", "2026-12-20T15:00:00Z")]), leg_results: [] }];
    results.mockResolvedValue(new Map([[1, fixture(1, "FINISHED", 1, 0)], [2, fixture(2, "FINISHED", 1, 1)]]));
    const out = await gradeArchivedSlips({ sql: fakeSql as Sql, fetchResults: results, now });
    expect(out).toEqual({ checked: 1, graded: 1 });
    expect(results).toHaveBeenCalledTimes(1);
    expect(results).toHaveBeenCalledWith([1, 2]); // the future fixture isn't requested
    const update = db.updates.find((u) => u.sql.includes("UPDATE slip_snapshots"))!;
    const grades = JSON.parse(String(update.values[0]));
    expect(grades.map((g: { result: string }) => g.result)).toEqual(["WON", "WON", "PENDING"]);
    expect(update.values.slice(1, 5)).toEqual([2, 0, 0, "PENDING"]);
  });

  it("does nothing upstream when no slip is due for a check", async () => {
    const out = await gradeArchivedSlips({ sql: fakeSql as Sql, fetchResults: results, now });
    expect(out).toEqual({ checked: 0, graded: 0 });
    expect(results).not.toHaveBeenCalled();
  });

  it("returns recent slips with hit counts even if grading fails", async () => {
    db.claimed = [{ id: 1, slip: slip([leg("fd-1", "HOME")]), leg_results: [] }];
    results.mockRejectedValue(new FootballDataError("down", 503));
    db.archive = [
      {
        id: 1, kind: "daily", period_key: "2026-12-17", generated_at: "2026-12-17T08:00:00Z", graded_at: "2026-12-17T20:00:00Z",
        slip: slip([leg("fd-1", "HOME"), leg("fd-2", "HOME"), leg("fd-3", "HOME"), leg("fd-4", "HOME"), leg("fd-5", "HOME")]),
        leg_results: [
          { result: "WON", finalScore: { home: 1, away: 0 } }, { result: "WON", finalScore: { home: 2, away: 0 } },
          { result: "WON", finalScore: { home: 3, away: 0 } }, { result: "WON", finalScore: { home: 1, away: 0 } },
          { result: "LOST", finalScore: { home: 0, away: 1 } },
        ],
      },
      { id: 2, kind: "weekly", period_key: "2026-W51", generated_at: "2026-12-14T08:00:00Z", graded_at: null, slip: slip([leg("fd-6", "DC_1X")], "weekly"), leg_results: [] },
    ];
    const res = await getRecentSlips({ sql: fakeSql as Sql, fetchResults: results, now });
    expect(res.slips).toHaveLength(2);
    expect(res.slips[0].tally).toMatchObject({ won: 4, lost: 1, status: "LOST" });
    expect(res.slips[1].tally.status).toBe("PENDING");
    expect(res.summary.daily).toMatchObject({ legsWon: 4, legsGraded: 5, legHitRate: 80 });
  });

  it("exposes the archive publicly without leaking errors", async () => {
    const ok = await archiveGet();
    expect(ok.status).toBe(200);
    expect((await ok.json()).configured).toBe(true);

    resetSharedCache();
    db.fail = Object.assign(new Error("connection string postgres://user:pass@host"), { code: "XX000" });
    const bad = await archiveGet();
    expect(bad.status).toBe(500);
    expect(await bad.text()).not.toMatch(/postgres:|pass@/);

    delete process.env.DATABASE_URL;
    const off = await archiveGet();
    expect((await off.json()).configured).toBe(false);
  });
});
