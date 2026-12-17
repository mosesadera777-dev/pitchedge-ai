/**
 * Layered cache for expensive upstream data (e.g. API-Football's 100 requests/day).
 *
 * Read order: in-memory → Cloudflare Cache API (per data centre) → optional KV (global).
 * Entries are fresh for `ttlSeconds`, then kept as *stale* until `staleSeconds` so the
 * site can keep serving data when the upstream fails or its quota is exhausted.
 * Concurrent misses for the same key share one upstream call.
 */

export interface CacheEntry<T> {
  value: T;
  storedAt: number; // epoch ms
  freshUntil: number;
  staleUntil: number;
}

/** A storage backend. All methods must swallow their own errors. */
export interface CacheLayer {
  name: string;
  get(key: string): Promise<CacheEntry<unknown> | null>;
  set(key: string, entry: CacheEntry<unknown>, ttlSeconds: number): Promise<void>;
}

export type CacheState = "fresh" | "stale" | "miss";

export interface CachedResult<T> {
  value: T;
  state: CacheState; // "miss" = loaded from upstream just now
  storedAt: number;
}

/* ---------------- Layers ---------------- */

export function memoryLayer(maxEntries = 200, now: () => number = Date.now): CacheLayer & { clear(): void } {
  const map = new Map<string, CacheEntry<unknown>>();
  return {
    name: "memory",
    async get(key) {
      const e = map.get(key);
      if (!e) return null;
      if (e.staleUntil <= now()) {
        map.delete(key);
        return null;
      }
      return e;
    },
    async set(key, entry) {
      if (map.size >= maxEntries && !map.has(key)) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, entry);
    },
    clear: () => map.clear(),
  };
}

const CACHE_ORIGIN = "https://pitchedge-cache.internal/";

interface WorkersCacheStorage {
  default: {
    match(req: Request): Promise<Response | undefined>;
    put(req: Request, res: Response): Promise<void>;
  };
}

/** Cloudflare Cache API (`caches.default`). Absent on Node.js — returns null there. */
export function workersCacheLayer(): CacheLayer | null {
  const storage = (globalThis as { caches?: Partial<WorkersCacheStorage> }).caches;
  const cache = storage?.default;
  if (!cache || typeof cache.match !== "function") return null;
  const toRequest = (key: string) => new Request(CACHE_ORIGIN + encodeURIComponent(key));
  return {
    name: "cache-api",
    async get(key) {
      try {
        const res = await cache.match(toRequest(key));
        return res ? ((await res.json()) as CacheEntry<unknown>) : null;
      } catch {
        return null;
      }
    },
    async set(key, entry, ttlSeconds) {
      try {
        await cache.put(
          toRequest(key),
          new Response(JSON.stringify(entry), {
            headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttlSeconds}` },
          })
        );
      } catch {
        /* cache writes are best-effort */
      }
    },
  };
}

export interface KVLike {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/** Workers KV namespace: global, eventually consistent. */
export function kvLayer(kv: KVLike | null | undefined): CacheLayer | null {
  if (!kv || typeof kv.get !== "function") return null;
  return {
    name: "kv",
    async get(key) {
      try {
        return ((await kv.get(key, "json")) as CacheEntry<unknown> | null) ?? null;
      } catch {
        return null;
      }
    },
    async set(key, entry, ttlSeconds) {
      try {
        // KV requires a TTL of at least 60 seconds.
        await kv.put(key, JSON.stringify(entry), { expirationTtl: Math.max(60, ttlSeconds) });
      } catch {
        /* best-effort */
      }
    },
  };
}

/* ---------------- Cache ---------------- */

export interface LayeredCache {
  get<T>(key: string): Promise<CacheEntry<T> | null>;
  set<T>(key: string, value: T, ttlSeconds: number, staleSeconds: number): Promise<CacheEntry<T>>;
  /**
   * Returns a fresh cached value, or loads it. If loading throws and a stale value
   * exists, the stale value is returned instead; otherwise the error propagates.
   */
  getOrLoad<T>(
    key: string,
    opts: { ttlSeconds: number; staleSeconds: number },
    loader: () => Promise<T>
  ): Promise<CachedResult<T>>;
}

export function createLayeredCache(layers: Array<CacheLayer | null>, now: () => number = Date.now): LayeredCache {
  const active = layers.filter((l): l is CacheLayer => l !== null);
  const inflight = new Map<string, Promise<CachedResult<unknown>>>();

  async function get<T>(key: string): Promise<CacheEntry<T> | null> {
    for (let i = 0; i < active.length; i++) {
      const entry = await active[i].get(key);
      if (entry && entry.staleUntil > now()) {
        // Back-fill faster layers so the next read is cheaper.
        const remaining = Math.ceil((entry.staleUntil - now()) / 1000);
        await Promise.all(active.slice(0, i).map((l) => l.set(key, entry, remaining)));
        return entry as CacheEntry<T>;
      }
    }
    return null;
  }

  async function set<T>(key: string, value: T, ttlSeconds: number, staleSeconds: number): Promise<CacheEntry<T>> {
    const t = now();
    const entry: CacheEntry<T> = {
      value,
      storedAt: t,
      freshUntil: t + ttlSeconds * 1000,
      staleUntil: t + Math.max(staleSeconds, ttlSeconds) * 1000,
    };
    await Promise.all(active.map((l) => l.set(key, entry, Math.max(staleSeconds, ttlSeconds))));
    return entry;
  }

  async function getOrLoad<T>(
    key: string,
    opts: { ttlSeconds: number; staleSeconds: number },
    loader: () => Promise<T>
  ): Promise<CachedResult<T>> {
    const existing = await get<T>(key);
    if (existing && existing.freshUntil > now()) {
      return { value: existing.value, state: "fresh", storedAt: existing.storedAt };
    }
    const pending = inflight.get(key);
    if (pending) return pending as Promise<CachedResult<T>>;

    const run = (async (): Promise<CachedResult<T>> => {
      try {
        const value = await loader();
        const entry = await set(key, value, opts.ttlSeconds, opts.staleSeconds);
        return { value, state: "miss", storedAt: entry.storedAt };
      } catch (err) {
        if (existing) return { value: existing.value, state: "stale", storedAt: existing.storedAt };
        throw err;
      }
    })();
    inflight.set(key, run);
    try {
      return await run;
    } finally {
      inflight.delete(key);
    }
  }

  return { get, set, getOrLoad };
}
