import "server-only";
import { MIN_SECRET_LENGTH, timingSafeEqual } from "./auth";
import { rateLimit } from "./rate-limit";
import { clientIp, jsonError } from "./security";

/**
 * Guards endpoints called by the GitHub Actions jobs: `Authorization: Bearer $CRON_SECRET`
 * (32+ characters), rate-limited per IP. Returns an error response, or null when allowed.
 */
export async function requireCronSecret(request: Request, what = "Scheduled jobs"): Promise<Response | null> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) return jsonError(503, `${what} are not configured.`);

  const limit = await rateLimit("write", `cron:${clientIp(request)}`);
  if (!limit.ok) return jsonError(429, "Too many requests.", { "Retry-After": String(limit.retryAfter) });

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !(await timingSafeEqual(token, secret))) return jsonError(401, "Unauthorized.");
  return null;
}
