import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Fixed-window rate limiting.
 *
 * On Cloudflare Workers it uses the native Rate Limiting bindings declared in
 * wrangler.jsonc (shared across a location). Elsewhere — and as a fallback — it uses an
 * in-memory window per server instance / isolate, which is best-effort only.
 */

export type RateLimitBucket = "login" | "write" | "analyze" | "report" | "bot";

const LIMITS: Record<RateLimitBucket, { limit: number; windowSeconds: number; binding: string }> = {
  login: { limit: 5, windowSeconds: 60, binding: "LOGIN_RATE_LIMITER" },
  write: { limit: 30, windowSeconds: 60, binding: "WRITE_RATE_LIMITER" },
  // Public jackpot analysis: shares the write limiter's namespace with its own keys.
  analyze: { limit: 30, windowSeconds: 60, binding: "WRITE_RATE_LIMITER" },
  // Browser error reports (Sentry relay): same namespace, own keys.
  report: { limit: 10, windowSeconds: 60, binding: "WRITE_RATE_LIMITER" },
  // Telegram bot commands, keyed per chat: same namespace, own keys.
  bot: { limit: 20, windowSeconds: 60, binding: "WRITE_RATE_LIMITER" },
};

interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface RateLimitResult {
  ok: boolean;
  retryAfter: number; // seconds
}

const windows = new Map<string, { count: number; resetAt: number }>();
const MAX_TRACKED_KEYS = 10_000;

function memoryLimit(bucket: RateLimitBucket, key: string, now = Date.now()): RateLimitResult {
  const { limit, windowSeconds } = LIMITS[bucket];
  const id = `${bucket}:${key}`;
  let entry = windows.get(id);
  if (!entry || entry.resetAt <= now) {
    if (windows.size >= MAX_TRACKED_KEYS) {
      for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
      if (windows.size >= MAX_TRACKED_KEYS) windows.clear();
    }
    entry = { count: 0, resetAt: now + windowSeconds * 1000 };
    windows.set(id, entry);
  }
  entry.count += 1;
  return {
    ok: entry.count <= limit,
    retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
  };
}

function cloudflareBinding(bucket: RateLimitBucket): RateLimitBinding | null {
  try {
    const env = getCloudflareContext().env as unknown as Record<string, unknown>;
    const binding = env[LIMITS[bucket].binding] as RateLimitBinding | undefined;
    return binding && typeof binding.limit === "function" ? binding : null;
  } catch {
    return null; // not running on Workers
  }
}

export async function rateLimit(bucket: RateLimitBucket, key: string): Promise<RateLimitResult> {
  const binding = cloudflareBinding(bucket);
  if (binding) {
    try {
      const { success } = await binding.limit({ key: `${bucket}:${key}` });
      return { ok: success, retryAfter: LIMITS[bucket].windowSeconds };
    } catch (err) {
      console.error("[rate-limit] binding failed, using in-memory fallback", err);
    }
  }
  return memoryLimit(bucket, key);
}

/** Test helper. */
export function resetRateLimits() {
  windows.clear();
}
