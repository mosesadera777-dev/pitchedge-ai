import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_COOKIE_OPTIONS,
  SESSION_TTL_SECONDS,
  createSessionToken,
  getAuthConfig,
  timingSafeEqual,
} from "@/src/lib/auth";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, clientIp, hasOnlyKeys, isSameOrigin, jsonError, readJsonBody } from "@/src/lib/security";

const MAX_BODY_BYTES = 1024;
const MAX_PASSWORD_LENGTH = 256;

export async function POST(request: Request) {
  const config = getAuthConfig();
  if (!config) return jsonError(503, "Admin sign-in is not configured on this deployment.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-origin request rejected.");

  const limit = await rateLimit("login", clientIp(request));
  if (!limit.ok) {
    return jsonError(429, "Too many sign-in attempts. Try again shortly.", {
      "Retry-After": String(limit.retryAfter),
    });
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  const value = body.value;
  if (
    !hasOnlyKeys(value, ["password"]) ||
    typeof value.password !== "string" ||
    value.password.length === 0 ||
    value.password.length > MAX_PASSWORD_LENGTH
  ) {
    return jsonError(400, "Body must be { \"password\": string }.");
  }

  if (!(await timingSafeEqual(value.password, config.password))) {
    return jsonError(401, "Incorrect password.");
  }

  const token = await createSessionToken(config.secret);
  const res = NextResponse.json(
    { authenticated: true, expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString() },
    { headers: NO_STORE }
  );
  res.cookies.set(SESSION_COOKIE, token, { ...SESSION_COOKIE_OPTIONS, maxAge: SESSION_TTL_SECONDS });
  return res;
}
