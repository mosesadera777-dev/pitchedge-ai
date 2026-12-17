import "server-only";
import { NextResponse } from "next/server";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** JSON error with no internals: never pass raw exception messages here. */
export function jsonError(status: number, error: string, headers: Record<string, string> = {}) {
  return NextResponse.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

export function clientIp(request: Request): string {
  const h = request.headers;
  return (
    h.get("cf-connecting-ip") ||
    h.get("x-real-ip") ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function allowedOrigins(request: Request): Set<string> {
  const url = new URL(request.url);
  const origins = new Set<string>([url.origin]);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (host) {
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    origins.add(`${proto}://${host}`);
  }
  for (const o of (process.env.ALLOWED_ORIGINS ?? "").split(",")) {
    const trimmed = o.trim();
    if (trimmed) origins.add(trimmed.replace(/\/$/, ""));
  }
  return origins;
}

/**
 * CSRF defence for state-changing requests: the browser-supplied Origin must match this
 * site. Requests without Origin are accepted only when Fetch Metadata says same-origin.
 * Anything else (cross-site, or no provenance at all) is rejected — fail closed.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) return origin !== "null" && allowedOrigins(request).has(origin);
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export type BodyResult = { ok: true; value: unknown } | { ok: false; response: Response };

/**
 * Reads a JSON body with a hard byte limit enforced while streaming, so an oversized
 * or chunked payload is rejected without buffering it all.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyResult> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;|$)/i.test(contentType)) {
    return { ok: false, response: jsonError(415, "Content-Type must be application/json.") };
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, response: jsonError(413, `Payload exceeds ${maxBytes} bytes.`) };
  }
  if (!request.body) return { ok: false, response: jsonError(400, "Request body is required.") };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return { ok: false, response: jsonError(413, `Payload exceeds ${maxBytes} bytes.`) };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, response: jsonError(400, "Malformed JSON body.") };
  }
}

/** True when `value` is a plain object whose keys are all in `allowed`. */
export function hasOnlyKeys(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.keys(value).every((k) => allowed.includes(k));
}
