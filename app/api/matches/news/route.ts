import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, jsonError } from "@/src/lib/security";
import { getMatchNews } from "@/src/lib/team-news-service";

export const dynamic = "force-dynamic";

/**
 * Injuries/suspensions and (close to kickoff) confirmed lineups for one fixture, from
 * API-Football. Rate-limited and CDN-cached; upstream calls are capped per request and
 * shared-cached, so visitors can't drain the daily quota.
 */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^fd-\d{1,12}$/.test(id)) return jsonError(400, "Invalid match id.", NO_STORE);
  const limited = await rateLimit("analyze", clientIp(request));
  if (!limited.ok) return jsonError(429, "Too many requests — try again shortly.", { ...NO_STORE, "Retry-After": String(limited.retryAfter) });
  try {
    const result = await getMatchNews(id);
    const lineupsDone = result.status === "ok" && result.news.lineupsConfirmed;
    // Short cache while lineups may still appear; unavailable answers retry soon.
    const headers = result.status === "ok" ? cdnCacheHeaders(lineupsDone ? 1800 : 300, 900) : cdnCacheHeaders(60, 120);
    return NextResponse.json(result, { headers });
  } catch (err) {
    console.error("[team-news] request failed:", err);
    return jsonError(502, "Team news is unavailable right now.", NO_STORE);
  }
}
