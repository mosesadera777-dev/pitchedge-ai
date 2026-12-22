import { NextResponse } from "next/server";
import { TRACK_RECORD_TTL_SECONDS, getCachedLiveTrackRecord } from "@/src/lib/forecast-log-service";
import { cdnCacheHeaders } from "@/src/lib/http";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, jsonError } from "@/src/lib/security";

export const dynamic = "force-dynamic";

/**
 * Public live track record: forecasts logged before kickoff and graded from official
 * scores. Shared-cached, so the database and football-data.org are touched at most once
 * per 10 minutes per cache scope however many visitors read it.
 */
export async function GET(request: Request) {
  const limited = await rateLimit("analyze", clientIp(request));
  if (!limited.ok) return jsonError(429, "Too many requests — try again shortly.", { ...NO_STORE, "Retry-After": String(limited.retryAfter) });
  try {
    const value = await getCachedLiveTrackRecord();
    return NextResponse.json(value, { headers: cdnCacheHeaders(TRACK_RECORD_TTL_SECONDS, 3600) });
  } catch (err) {
    console.error("[forecast-log] track record failed:", err);
    return jsonError(502, "The live track record is unavailable right now.", NO_STORE);
  }
}
