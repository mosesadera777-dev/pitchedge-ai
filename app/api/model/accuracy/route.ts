import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getModelReport } from "@/src/lib/model-service";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, jsonError } from "@/src/lib/security";

export const dynamic = "force-dynamic";

/**
 * Public walk-forward backtest of the Dixon-Coles model (log-loss, Brier score, accuracy)
 * against the previous ratings model and naive base rates, per league. Computed daily by
 * the "Model backtest" workflow and stored; this only reads it.
 */
export async function GET(request: Request) {
  const limited = await rateLimit("analyze", clientIp(request));
  if (!limited.ok) return jsonError(429, "Too many requests — try again shortly.", { ...NO_STORE, "Retry-After": String(limited.retryAfter) });
  try {
    const report = await getModelReport();
    const headers = report.source === "live" ? cdnCacheHeaders(1800, 6 * 3600) : cdnCacheHeaders(300, 600);
    return NextResponse.json(report, { headers });
  } catch (err) {
    console.error("[model] accuracy report failed:", err);
    return jsonError(502, "Model accuracy is unavailable right now.", NO_STORE);
  }
}
