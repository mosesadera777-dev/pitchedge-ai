import "server-only";
import type { LayeredCache } from "./edge-cache";
import { isDatabaseConfigured } from "./db";
import { getMatches } from "./matches-service";
import { archiveSlip } from "./settlement-service";
import { getSharedCache } from "./shared-cache";
import {
  buildDailySlip,
  buildWeeklySlip,
  isoWeekKey,
  secondsUntilDayEnd,
  secondsUntilWeekEnd,
  utcDateKey,
  type Slip,
  type SlipsResponse,
} from "./slips";

export type { SlipsResponse };


export interface SlipsDeps {
  getMatches?: typeof getMatches;
  cache?: LayeredCache;
  now?: () => Date;
  /** Persists a freshly generated live slip and returns the canonical snapshot. */
  archive?: (slip: Slip & { generatedAt: string }) => Promise<Slip & { generatedAt: string }>;
}

/** Archive to Postgres when configured; never let a storage problem break slip delivery. */
async function defaultArchive(slip: Slip & { generatedAt: string }) {
  if (!isDatabaseConfigured()) return slip;
  try {
    return await archiveSlip(slip);
  } catch (err) {
    console.error("[slips] archiving snapshot failed:", err);
    return slip;
  }
}

/**
 * Daily and weekly slips, frozen per UTC date / ISO week once generated from live data,
 * so every visitor sees the same selections and fixtures are fetched at most once per
 * fixture-cache window. Demo and fallback slips are never frozen, so live data takes
 * over as soon as it is available.
 */
export async function getSlips(options: { forceDemo?: boolean } = {}, deps: SlipsDeps = {}): Promise<SlipsResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const cache = deps.cache ?? getSharedCache();
  const loadMatches = deps.getMatches ?? getMatches;
  const archive = deps.archive ?? defaultArchive;

  // Fast path: both live slips already frozen for this day/week → no fixture lookup at all.
  const dailyKey = `slips:v1:daily:${utcDateKey(now)}`;
  const weeklyKey = `slips:v1:weekly:${isoWeekKey(now)}`;
  if (!options.forceDemo) {
    const [d, w] = await Promise.all([
      cache.get<Slip & { generatedAt: string }>(dailyKey),
      cache.get<Slip & { generatedAt: string }>(weeklyKey),
    ]);
    if (d && w) return { source: "live", generatedAt: now.toISOString(), daily: d.value, weekly: w.value };
  }

  const matches = await loadMatches({ forceDemo: options.forceDemo });
  const stamp = now.toISOString();
  if (matches.source !== "live") {
    return {
      source: matches.source,
      reason: matches.reason,
      generatedAt: stamp,
      daily: { ...buildDailySlip(matches.matches, now), generatedAt: stamp },
      weekly: { ...buildWeeklySlip(matches.matches, now), generatedAt: stamp },
    };
  }

  const freeze = async (key: string, ttl: number, build: () => Slip) => {
    const existing = await cache.get<Slip & { generatedAt: string }>(key);
    if (existing) return existing.value;
    // The archive is the source of truth across instances: if another instance archived
    // this day's / week's slip first, serve that snapshot instead of a fresh build.
    const slip = await archive({ ...build(), generatedAt: stamp });
    await cache.set(key, slip, ttl, ttl);
    return slip;
  };
  const [daily, weekly] = await Promise.all([
    freeze(dailyKey, secondsUntilDayEnd(now), () => buildDailySlip(matches.matches, now)),
    freeze(weeklyKey, secondsUntilWeekEnd(now), () => buildWeeklySlip(matches.matches, now)),
  ]);
  return { source: "live", reason: matches.reason, generatedAt: stamp, daily, weekly };
}
