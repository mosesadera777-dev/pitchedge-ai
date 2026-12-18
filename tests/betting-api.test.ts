import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("not on Cloudflare");
  },
}));

import { POST as analyze } from "@/app/api/jackpots/analyze/route";
import { GET as slate } from "@/app/api/jackpots/slate/route";
import { GET as slips } from "@/app/api/slips/route";
import { getDemoMatches } from "@/src/lib/demo-data";
import { createLayeredCache, memoryLayer } from "@/src/lib/edge-cache";
import { weekendStart, buildSlate } from "@/src/lib/jackpot-service";
import { resetRateLimits } from "@/src/lib/rate-limit";
import { getSlips } from "@/src/lib/slips-service";
import type { MatchesResponse } from "@/src/types/football";

const ORIGIN = "https://pitchedge.test";

function post(body: unknown, init: { origin?: string | null; contentType?: string; raw?: string; ip?: string } = {}) {
  const headers = new Headers({ "cf-connecting-ip": init.ip ?? "198.51.100.9" });
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  headers.set("content-type", init.contentType ?? "application/json");
  return new Request(`${ORIGIN}/api/jackpots/analyze`, { method: "POST", headers, body: init.raw ?? JSON.stringify(body) });
}

const fixtures = [
  { home: "Man City", away: "Brentford" },
  { home: "Tottenham", away: "Aston Villa", odds: [2.6, 3.5, 2.6] },
  { home: "Unknown FC", away: "Nowhere United" },
  { home: "Mystery Town", away: "Odds City", odds: [1.8, 3.6, 4.5] },
];

beforeEach(() => {
  resetRateLimits();
  delete process.env.FOOTBALL_DATA_API_KEY;
});

describe("POST /api/jackpots/analyze", () => {
  it("analyses a slate and resolves each leg's probability source", async () => {
    const res = await analyze(post({ operator: "SportPesa Mega Jackpot", fixtures, doubles: 1, demo: true }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.operator).toBe("SportPesa Mega Jackpot");
    expect(body.analysis.legs.map((l: { source: string }) => l.source)).toEqual(["model", "blend", "none", "odds"]);
    // Exactly one pick per leg; legacy `doubles` is ignored.
    for (const l of body.analysis.legs) expect(["1", "X", "2"]).toContain(l.pick);
    expect(body.analysis.legs[0]).toMatchObject({ pick: "1", pickLabel: "Man City" });
    expect(body.analysis.summary).not.toHaveProperty("doublesUsed");
    expect(body.notes[0]).toMatch(/2\/4 legs priced from both teams' real data, 1 from your odds only, 1 with no data found/);
  });

  it("rejects cross-origin requests (no third-party quota abuse)", async () => {
    expect((await analyze(post({ fixtures }, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await analyze(post({ fixtures }, { origin: null }))).status).toBe(403);
  });

  it("enforces content type, size and schema", async () => {
    expect((await analyze(post({ fixtures }, { contentType: "text/plain" }))).status).toBe(415);
    expect((await analyze(post(null, { raw: JSON.stringify({ fixtures, pad: "x".repeat(20_000) }) }))).status).toBe(413);
    expect((await analyze(post(null, { raw: "{not json" }))).status).toBe(400);
    const bad = await analyze(post({ fixtures, admin: true }));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("Invalid request body.");
  });

  it("rate-limits each client", async () => {
    for (let i = 0; i < 30; i++) expect((await analyze(post({ fixtures: fixtures.slice(0, 1), demo: true }, { ip: "203.0.113.50" }))).status).toBe(200);
    const limited = await analyze(post({ fixtures: fixtures.slice(0, 1), demo: true }, { ip: "203.0.113.50" }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    // Other clients are unaffected.
    expect((await analyze(post({ fixtures: fixtures.slice(0, 1), demo: true }, { ip: "203.0.113.51" }))).status).toBe(200);
  });
});

describe("GET /api/jackpots/slate", () => {
  it("validates size", async () => {
    for (const size of ["4", "21", "abc", "13.5", "-1", "999"]) {
      expect((await slate(new Request(`${ORIGIN}/api/jackpots/slate?size=${size}`))).status).toBe(400);
    }
  });

  it("returns a public, cacheable slate", async () => {
    const res = await slate(new Request(`${ORIGIN}/api/jackpots/slate?size=13&demo=1`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/public/);
    const body = await res.json();
    expect(body.fixtures.length).toBeGreaterThan(0);
    expect(body.fixtures.length).toBeLessThanOrEqual(13);
  });

  it("finds the current or next Friday–Monday weekend", () => {
    expect(weekendStart(new Date("2026-12-17T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-18"); // Thu → Fri
    expect(weekendStart(new Date("2026-12-19T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-18"); // Sat
    expect(weekendStart(new Date("2026-12-21T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-18"); // Mon
    expect(weekendStart(new Date("2026-12-22T10:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-25"); // Tue
  });

  it("builds the slate in kickoff order from upcoming fixtures only", () => {
    const now = new Date("2026-12-17T10:00:00Z");
    const s = buildSlate(getDemoMatches(now), 13, now);
    const times = s.fixtures.map((f) => f.kickoff);
    expect([...times].sort()).toEqual(times);
    expect(times.every((t) => new Date(t).getTime() > now.getTime())).toBe(true);
  });
});

describe("slips", () => {
  it("GET /api/slips serves both slips publicly", async () => {
    const res = await slips(new Request(`${ORIGIN}/api/slips`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/public, max-age=0, s-maxage=/);
    const body = await res.json();
    expect(body.source).toBe("demo");
    expect(body.daily.title).toBe("Daily Top-5 Slip");
    expect(body.weekly.title).toBe("Safe Weekly Slip");
  });

  it("freezes live slips per day and week so every visitor sees the same selections", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    let calls = 0;
    const live = (shift: number): MatchesResponse => ({
      source: "live",
      generatedAt: "",
      activeProviders: [],
      matches: getDemoMatches(new Date("2026-12-17T10:00:00Z")).map((m) => ({
        ...m,
        // Shift probabilities on later calls: a frozen slip must not change.
        homeProbability: Math.max(5, m.homeProbability - shift),
        awayProbability: Math.min(90, m.awayProbability + shift),
      })),
    });
    const deps = (shift: number, iso: string) => ({
      cache,
      now: () => new Date(iso),
      getMatches: async () => {
        calls++;
        return live(shift);
      },
    });
    const first = await getSlips({}, deps(0, "2026-12-17T10:00:00Z"));
    const second = await getSlips({}, deps(20, "2026-12-17T15:00:00Z"));
    expect(second.daily).toEqual(first.daily);
    expect(second.weekly).toEqual(first.weekly);
    expect(calls).toBe(1); // second request served entirely from the frozen cache
    const nextDay = await getSlips({}, deps(20, "2026-12-18T09:00:00Z"));
    expect(nextDay.daily.key).toBe("2026-12-18");
    expect(nextDay.weekly).toEqual(first.weekly); // same ISO week
  });

  it("archives each live slip once and serves the archive's canonical snapshot", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const archived: string[] = [];
    const deps = {
      cache,
      now: () => new Date("2026-12-17T10:00:00Z"),
      getMatches: async (): Promise<MatchesResponse> => ({
        source: "live", generatedAt: "", activeProviders: [], matches: getDemoMatches(new Date("2026-12-17T10:00:00Z")),
      }),
      // Simulate another instance having archived a different daily slip first.
      archive: async <T extends { kind: string; title: string }>(slip: T) => {
        archived.push(slip.kind);
        return slip.kind === "daily" ? { ...slip, title: "Archived first" } : slip;
      },
    };
    const first = await getSlips({}, deps);
    expect(first.daily.title).toBe("Archived first");
    const second = await getSlips({}, deps);
    expect(second.daily.title).toBe("Archived first");
    expect(archived.sort()).toEqual(["daily", "weekly"]); // once per period, not per request
  });

  it("never freezes demo or fallback slips", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    const demo = getDemoMatches(new Date("2026-12-17T10:00:00Z"));
    const res = await getSlips({}, {
      cache,
      now: () => new Date("2026-12-17T10:00:00Z"),
      getMatches: async () => ({ source: "demo-fallback", reason: "Upstream down.", generatedAt: "", activeProviders: [], matches: demo }),
    });
    expect(res.source).toBe("demo-fallback");
    expect(await cache.get("slips:v1:daily:2026-12-17")).toBeNull();
  });
});
