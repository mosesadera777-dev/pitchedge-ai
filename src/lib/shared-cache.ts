import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createLayeredCache, kvLayer, memoryLayer, workersCacheLayer, type KVLike, type LayeredCache } from "./edge-cache";

/**
 * Process-wide layered cache: memory → Cloudflare Cache API (per location) → optional
 * global KV (`PROPS_CACHE` binding). Used for API-Football stats and generated slips.
 */
const memory = memoryLayer(400);
let cache: LayeredCache | null = null;

function optionalKv(): KVLike | null {
  try {
    const env = getCloudflareContext().env as unknown as Record<string, unknown>;
    return (env.PROPS_CACHE as KVLike | undefined) ?? null;
  } catch {
    return null; // not running on Workers
  }
}

export function getSharedCache(): LayeredCache {
  cache ??= createLayeredCache([memory, workersCacheLayer(), kvLayer(optionalKv())]);
  return cache;
}

/** Test helper. */
export function resetSharedCache() {
  memory.clear();
  cache = null;
}
