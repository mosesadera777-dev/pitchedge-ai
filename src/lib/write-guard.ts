import "server-only";
import { getAuthConfig, isAuthenticated } from "./auth";
import { rateLimit } from "./rate-limit";
import { clientIp, isSameOrigin, jsonError } from "./security";

/**
 * Checks every state-changing API request must pass, in order:
 * auth configured → same-origin (CSRF) → valid admin session → rate limit.
 * Returns an error Response to send, or null when the request may proceed.
 */
export async function guardWrite(request: Request): Promise<Response | null> {
  const config = getAuthConfig();
  if (!config) {
    return jsonError(503, "Admin access is not configured. Set ADMIN_PASSWORD and JWT_SECRET.");
  }
  if (!isSameOrigin(request)) return jsonError(403, "Cross-origin request rejected.");
  if (!(await isAuthenticated(request, config))) return jsonError(401, "Sign in required.");

  const limit = await rateLimit("write", clientIp(request));
  if (!limit.ok) {
    return jsonError(429, "Too many requests. Please slow down.", { "Retry-After": String(limit.retryAfter) });
  }
  return null;
}
