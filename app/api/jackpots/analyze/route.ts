import { NextResponse } from "next/server";
import { parseAnalyzeRequest } from "@/src/lib/jackpot";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, isSameOrigin, jsonError, readJsonBody } from "@/src/lib/security";

const MAX_BODY_BYTES = 16 * 1024;

/**
 * Public jackpot analysis. No sign-in needed, but: same-origin only (no third-party
 * sites driving our quota), per-IP rate limited, size-capped and strictly validated.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Cross-origin request rejected.");

  const limit = await rateLimit("analyze", clientIp(request));
  if (!limit.ok) {
    return jsonError(429, "Too many analyses. Please wait a moment.", { "Retry-After": String(limit.retryAfter) });
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  const parsed = parseAnalyzeRequest(body.value);
  if (!parsed.ok) return jsonError(400, parsed.error);

  try {
    const result = await analyzeRequest(parsed.value);
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    console.error("[jackpots] analysis failed:", err);
    return jsonError(500, "Analysis failed. Please try again.");
  }
}
