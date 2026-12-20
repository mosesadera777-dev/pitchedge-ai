import { captureError } from "@/src/lib/sentry";
import { rateLimit } from "@/src/lib/rate-limit";
import { clientIp, hasOnlyKeys, isSameOrigin, jsonError, readJsonBody } from "@/src/lib/security";

const MAX_BODY_BYTES = 8 * 1024;

/**
 * Relays a browser rendering error to Sentry (so the DSN never ships to the browser and
 * ad blockers don't drop it). Same-origin only, rate-limited, size-capped; a no-op
 * without SENTRY_DSN. Always answers 204.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return jsonError(403, "Cross-origin request rejected.");
  const limit = await rateLimit("report", clientIp(request));
  if (!limit.ok) return new Response(null, { status: 204 });

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) return body.response;
  const v = body.value;
  if (!hasOnlyKeys(v, ["name", "message", "stack", "path", "digest"])) return jsonError(400, "Invalid request body.");
  const str = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : undefined);
  const message = str(v.message, 1000);
  if (!message) return jsonError(400, "Invalid request body.");

  if (process.env.SENTRY_DSN) {
    const err = new Error(message);
    err.name = str(v.name, 80) || "Error";
    err.stack = str(v.stack, 6000) ?? `${err.name}: ${message}`;
    const digest = str(v.digest, 40);
    captureError(err, { source: "client", path: str(v.path, 200), ...(digest ? { tag: `[digest ${digest}]` } : {}) });
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
