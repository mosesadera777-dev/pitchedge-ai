import { NextResponse } from "next/server";
import { parseAnalyzeRequest } from "@/src/lib/jackpot";
import { analyzeRequest } from "@/src/lib/jackpot-service";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, isSameOrigin, jsonError, readJsonBody } from "@/src/lib/security";
import { checkHuman, getTurnstileConfig } from "@/src/lib/turnstile";

const MAX_BODY_BYTES = 16 * 1024;

/**
 * Public jackpot analysis. No sign-in needed, but: same-origin only (no third-party
 * sites driving our quota), per-IP rate limited, size-capped and strictly validated.
 * With Turnstile configured, live analyses also need a solved bot check (or the signed
 * pass cookie it leaves); demo analyses spend no quota and skip it.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Cross-origin request rejected.");

  const ip = clientIp(request);
  const limit = await rateLimit("analyze", ip);
  if (!limit.ok) {
    return jsonError(429, "Too many analyses. Please wait a moment.", { "Retry-After": String(limit.retryAfter) });
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  const parsed = parseAnalyzeRequest(body.value);
  if (!parsed.ok) return jsonError(400, parsed.error);

  const headers: Record<string, string> = { ...NO_STORE };
  const turnstile = getTurnstileConfig();
  if (turnstile && !parsed.value.demo) {
    const human = await checkHuman(request, parsed.value.turnstileToken, ip, turnstile);
    if (!human.ok) {
      return NextResponse.json(
        { error: "Please complete the quick human check, then analyze again.", challenge: true },
        { status: 403, headers: NO_STORE }
      );
    }
    if (human.setCookie) headers["Set-Cookie"] = human.setCookie;
  }

  try {
    const { turnstileToken: _token, ...analysis } = parsed.value;
    const result = await analyzeRequest(analysis);
    return NextResponse.json(result, { headers });
  } catch (err) {
    console.error("[jackpots] analysis failed:", err);
    return jsonError(500, "Analysis failed. Please try again.");
  }
}
