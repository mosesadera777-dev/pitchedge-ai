import { NextResponse } from "next/server";
import { getLiveTrackRecord } from "@/src/lib/forecast-log-service";
import { cdnCacheHeaders } from "@/src/lib/http";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, jsonError } from "@/src/lib/security";
import { getSharedCache } from "@/src/lib/shared-cache";

export const dynamic = "force-dynamic";

const CACHE_KEY = "model:track-record:v1";
const TTL_SECONDS = 600;

/**
 * Public live track record: forecasts logged before kickoff and graded from official
 * scores. Shared-cached, so the database and football-data.org are touched at most once
 * per 10 minutes per cache scope however many visitors read it.
 */
export async function GET(request: Request) {
  const limited = await rateLimit("analyze", clientIp(request));
  if (!limited.ok) return jsonError(429, "Too many requests — try again shortly.", { ...NO_STORE, "Retry-After": String(limited.retryAfter) });
  try {
    const { value } = await getSharedCache().getOrLoad(CACHE_KEY, { ttlSeconds: TTL_SECONDS, staleSeconds: 6 * 3600 }, () => getLiveTrackRecord());
    return NextResponse.json(value, { headers: cdnCacheHeaders(TTL_SECONDS, 3600) });
  } catch (err) {
    console.error("[forecast-log] track record failed:", err);
    return jsonError(502, "The live track record is unavailable right now.", NO_STORE);
  }
}
