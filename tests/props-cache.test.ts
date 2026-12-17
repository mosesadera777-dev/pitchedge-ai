import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_FOOTBALL_BASE_URL,
  classifyErrors,
  createApiFootballClient,
  currentSeason,
  mergePlayerLists,
  normalizePlayerEntry,
  STATS_TTL_SECONDS,
  type RawPlayerEntry,
} from "@/src/lib/api-football";
import { createLayeredCache, kvLayer, memoryLayer, type CacheLayer, type KVLike } from "@/src/lib/edge-cache";

const HOUR = 3600_000;

function clock(start = Date.UTC(2026, 11, 17, 9, 0)) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function entry(id: number, team = "Manchester City", extra: Partial<NonNullable<RawPlayerEntry["statistics"]>[number]> = {}): RawPlayerEntry {
  return {
    player: { id, name: `Player ${id}` },
    statistics: [
      {
        team: { id: 50, name: team },
        league: { id: 39 },
        games: { appearences: 18, lineups: 17, minutes: 1500, position: "Attacker", rating: "7.21" },
        shots: { total: 50, on: 25 },
        goals: { total: 10, assists: 3 },
        cards: { yellow: 2, yellowred: 0, red: 0 },
        penalty: { scored: 2, missed: 0 },
        ...extra,
      },
    ],
  };
}

/** Fake API-Football: counts calls and lets each test script the responses. */
function fakeApi(opts: { remaining?: number; body?: (url: string) => unknown; status?: number } = {}) {
  const calls: Array<{ url: string; key: string | null }> = [];
  let remaining = opts.remaining ?? 90;
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, key: new Headers(init?.headers).get("x-apisports-key") });
    remaining -= 1;
    const body = opts.body?.(url) ?? { errors: [], results: 1, response: [entry(1), entry(2, "Arsenal")] };
    return new Response(JSON.stringify(body), {
      status: opts.status ?? 200,
      headers: { "content-type": "application/json", "x-ratelimit-requests-remaining": String(remaining), "x-ratelimit-requests-limit": "100" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("layered edge cache", () => {
  it("serves fresh entries without calling the loader again", async () => {
    const c = clock();
    const cache = createLayeredCache([memoryLayer(200, c.now)], c.now);
    const loader = vi.fn(async () => "v1");
    const opts = { ttlSeconds: 60, staleSeconds: 600 };
    expect((await cache.getOrLoad("k", opts, loader)).state).toBe("miss");
    c.advance(30_000);
    const hit = await cache.getOrLoad("k", opts, loader);
    expect(hit).toMatchObject({ value: "v1", state: "fresh" });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("refreshes after the TTL and serves stale data when the upstream fails", async () => {
    const c = clock();
    const cache = createLayeredCache([memoryLayer(200, c.now)], c.now);
    const opts = { ttlSeconds: 60, staleSeconds: 600 };
    await cache.getOrLoad("k", opts, async () => "v1");
    c.advance(120_000);
    const stale = await cache.getOrLoad("k", opts, async () => {
      throw new Error("upstream down");
    });
    expect(stale).toMatchObject({ value: "v1", state: "stale" });
    expect((await cache.getOrLoad("k", opts, async () => "v2")).value).toBe("v2");
  });

  it("propagates errors when there is nothing cached, and stops serving after the stale window", async () => {
    const c = clock();
    const cache = createLayeredCache([memoryLayer(200, c.now)], c.now);
    const fail = async () => {
      throw new Error("boom");
    };
    await expect(cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 120 }, fail)).rejects.toThrow("boom");
    await cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 120 }, async () => "v1");
    c.advance(10 * 60_000);
    await expect(cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 120 }, fail)).rejects.toThrow("boom");
  });

  it("de-duplicates concurrent loads of the same key", async () => {
    const cache = createLayeredCache([memoryLayer()]);
    let resolve!: (v: string) => void;
    const loader = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const a = cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 60 }, loader);
    const b = cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 60 }, loader);
    await new Promise((r) => setTimeout(r, 0));
    resolve("v");
    expect((await a).value).toBe("v");
    expect((await b).value).toBe("v");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reads through to slower layers (e.g. global KV) and back-fills faster ones", async () => {
    const store = new Map<string, string>();
    const kv: KVLike = {
      get: async (k) => (store.has(k) ? JSON.parse(store.get(k)!) : null),
      put: async (k, v) => void store.set(k, v),
    };
    const writer = createLayeredCache([memoryLayer(), kvLayer(kv)]);
    await writer.set("shared", { n: 1 }, 60, 600);
    expect(store.has("shared")).toBe(true);

    // A different isolate: empty memory, same KV.
    const mem = memoryLayer();
    const reader = createLayeredCache([mem, kvLayer(kv)]);
    const loader = vi.fn(async () => ({ n: 2 }));
    expect((await reader.getOrLoad("shared", { ttlSeconds: 60, staleSeconds: 600 }, loader)).value).toEqual({ n: 1 });
    expect(loader).not.toHaveBeenCalled();
    expect(await mem.get("shared")).not.toBeNull();
  });

  it("treats a failing cache layer as a miss instead of breaking the request", async () => {
    const broken: CacheLayer = { name: "broken", get: async () => null, set: async () => undefined };
    const kv = kvLayer({ get: async () => { throw new Error("kv down"); }, put: async () => { throw new Error("kv down"); } });
    const cache = createLayeredCache([broken, kv]);
    expect((await cache.getOrLoad("k", { ttlSeconds: 60, staleSeconds: 60 }, async () => 1)).value).toBe(1);
  });
});

describe("API-Football client: quota, caching and fallback", () => {
  let c: ReturnType<typeof clock>;
  beforeEach(() => {
    c = clock();
  });
  const make = (api: ReturnType<typeof fakeApi>, extra: { key?: string; minuteBudget?: number } = {}) =>
    createApiFootballClient({
      key: "key" in extra ? extra.key : "test-key",
      cache: createLayeredCache([memoryLayer(200, c.now)], c.now),
      fetchImpl: api.fetchImpl,
      now: c.now,
      minuteBudget: extra.minuteBudget,
    });

  it("calls the v3 endpoint with the x-apisports-key header and normalises players", async () => {
    const api = fakeApi();
    const [pl] = await make(api).leagueStats(["PL"], 2026);
    expect(api.calls).toHaveLength(3); // scorers, cards, assists
    expect(api.calls[0].url).toBe(`${API_FOOTBALL_BASE_URL}/players/topscorers?league=39&season=2026`);
    expect(api.calls.every((x) => x.key === "test-key")).toBe(true);
    expect(pl.players.map((p) => p.id)).toEqual(["af-1", "af-2"]); // merged, de-duplicated
    expect(pl.players[0]).toMatchObject({ goals: 10, shotsOnTarget: 25, starts: 17, penaltyTaker: true, rating: 7.21 });
  });

  it("caches leaderboards for 12 hours: repeat traffic makes zero upstream calls", async () => {
    const api = fakeApi();
    const client = make(api);
    await client.leagueStats(["PL", "PD"], 2026);
    expect(api.calls).toHaveLength(6);
    for (let i = 0; i < 50; i++) await client.leagueStats(["PL", "PD"], 2026);
    c.advance(STATS_TTL_SECONDS * 1000 - 60_000);
    await client.leagueStats(["PL", "PD"], 2026);
    expect(api.calls).toHaveLength(6);
    c.advance(2 * 60_000);
    await client.leagueStats(["PL", "PD"], 2026);
    expect(api.calls).toHaveLength(12);
  });

  it("stops calling once the daily quota reserve is reached, until UTC midnight", async () => {
    const api = fakeApi({ remaining: 12 }); // after two calls, 10 remain (= reserve)
    const client = make(api);
    const [first] = await client.leagueStats(["PL"], 2026);
    expect(api.calls).toHaveLength(2);
    expect(first.errors).toContain("quota");
    await client.leagueStats(["PD", "SA"], 2026);
    expect(api.calls).toHaveLength(2); // guarded: no further upstream requests today
    c.advance(24 * HOUR);
    await client.leagueStats(["PD"], 2026);
    expect(api.calls.length).toBeGreaterThan(2); // new day, new quota
  });

  it("treats an in-body 'request limit' error as quota exhausted and serves stale data", async () => {
    let exhausted = false;
    const api = fakeApi({
      body: () => (exhausted ? { errors: { requests: "You have reached the request limit for the day" }, response: [] } : undefined),
    });
    const client = make(api);
    await client.leagueStats(["PL"], 2026);
    exhausted = true;
    c.advance(13 * HOUR); // cache is now stale
    const [pl] = await client.leagueStats(["PL"], 2026);
    expect(pl.players).toHaveLength(2); // stale data, page keeps working
    expect(pl.stale).toBe(true);
    const callsAfterQuota = api.calls.length;
    await client.leagueStats(["PD"], 2026);
    expect(api.calls.length).toBe(callsAfterQuota); // quota flag blocks new calls
  });

  it("backs off after a plan restriction instead of retrying on every request", async () => {
    const api = fakeApi({ body: () => ({ errors: { plan: "Free plans do not have access to this season, try from 2022 to 2024." }, response: [] }) });
    const client = make(api);
    const [pl] = await client.leagueStats(["PL"], 2026);
    expect(pl.errors).toEqual(["plan", "plan", "plan"]);
    expect(pl.players).toHaveLength(0);
    for (let i = 0; i < 20; i++) await client.leagueStats(["PL"], 2026);
    expect(api.calls).toHaveLength(3);
  });

  it("respects the per-minute budget and loads remaining leagues later", async () => {
    const api = fakeApi();
    const client = make(api, { minuteBudget: 4 });
    const results = await client.leagueStats(["PL", "PD", "SA"], 2026);
    expect(api.calls).toHaveLength(4);
    // Highest-priority board (top scorers) is fetched for every league first.
    expect(api.calls.slice(0, 3).every((x) => x.url.includes("/topscorers"))).toBe(true);
    expect(results.every((r) => r.players.length > 0)).toBe(true);
    c.advance(61_000);
    await client.leagueStats(["PL", "PD", "SA"], 2026);
    expect(api.calls).toHaveLength(8);
  });

  it("fails fast without a key and never calls upstream", async () => {
    const api = fakeApi();
    const [pl] = await make(api, { key: undefined }).leagueStats(["PL"], 2026);
    expect(pl.errors[0]).toBe("config");
    expect(api.calls).toHaveLength(0);
  });

  it("maps HTTP errors and network failures without throwing out of leagueStats", async () => {
    const unauthorized = fakeApi({ status: 401 });
    expect((await make(unauthorized).leagueStats(["PL"], 2026))[0].errors[0]).toBe("auth");
    const down = { fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch, calls: [] };
    expect((await make(down).leagueStats(["PL"], 2026))[0].errors[0]).toBe("upstream");
  });
});

describe("API-Football parsing", () => {
  it("classifies error envelopes", () => {
    expect(classifyErrors([])).toBeNull();
    expect(classifyErrors(undefined)).toBeNull();
    expect(classifyErrors({ requests: "You have reached the request limit for the day" })?.kind).toBe("quota");
    expect(classifyErrors({ rateLimit: "Too many requests. Your rate limit is 10 requests per minute." })?.kind).toBe("rate");
    expect(classifyErrors({ plan: "Free plans do not have access to this season" })?.kind).toBe("plan");
    expect(classifyErrors({ token: "Error/Missing application key." })?.kind).toBe("auth");
  });

  it("rejects malformed entries and clamps bad numbers", () => {
    expect(normalizePlayerEntry({}, 39)).toBeNull();
    expect(normalizePlayerEntry({ player: { id: 1, name: "X" }, statistics: [] }, 39)).toBeNull();
    const p = normalizePlayerEntry(entry(3, "Arsenal", { goals: { total: -4, assists: null }, shots: { on: -2 } }), 39)!;
    expect(p).toMatchObject({ goals: 0, assists: 0, shotsOnTarget: 0, teamName: "Arsenal" });
    const noShots = normalizePlayerEntry(entry(4, "Arsenal", { shots: {} }), 39)!;
    expect(noShots.shotsOnTarget).toBeNull();
  });

  it("merges leaderboards by player id", () => {
    const a = normalizePlayerEntry(entry(1), 39)!;
    const b = normalizePlayerEntry(entry(2), 39)!;
    expect(mergePlayerLists([[a], [a, b]]).map((p) => p.id)).toEqual(["af-1", "af-2"]);
  });

  it("derives the season start year", () => {
    expect(currentSeason(new Date("2026-12-17T00:00:00Z"), undefined)).toBe(2026);
    expect(currentSeason(new Date("2027-03-01T00:00:00Z"), undefined)).toBe(2026);
    expect(currentSeason(new Date("2027-08-01T00:00:00Z"), undefined)).toBe(2027);
    expect(currentSeason(new Date("2027-03-01T00:00:00Z"), "2024")).toBe(2024);
    expect(currentSeason(new Date("2027-03-01T00:00:00Z"), "abc")).toBe(2026);
  });
});
