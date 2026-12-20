import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { MODEL_VERSION } from "./prediction";

/**
 * Minimal Sentry reporter (no SDK: one `fetch` to the envelope endpoint), so it runs on
 * Workers without bundling @sentry/*. A no-op unless SENTRY_DSN is set.
 *
 * Privacy: sends only the error type, message, stack, route path (no query string) and
 * method. Never cookies, headers, IP addresses or request bodies.
 */

export interface ParsedDsn {
  envelopeUrl: string;
  publicKey: string;
  dsn: string;
}

export function parseDsn(raw: string | undefined | null): ParsedDsn | null {
  if (!raw?.trim()) return null;
  try {
    const u = new URL(raw.trim());
    const projectId = u.pathname.replace(/^\/+|\/+$/g, "");
    if (u.protocol !== "https:" || !u.username || !/^\d+$/.test(projectId)) return null;
    return { envelopeUrl: `https://${u.host}/api/${projectId}/envelope/`, publicKey: u.username, dsn: raw.trim() };
  } catch {
    return null;
  }
}

export interface ErrorContext {
  /** Route path, e.g. "/api/matches". A query string is stripped. */
  path?: string;
  method?: string;
  /** Where it came from, e.g. "request", "console", "client". */
  source?: string;
  /** Short free-form tag such as "[jackpots]". */
  tag?: string;
}

const MAX_MESSAGE = 1000;
const MAX_FRAMES = 40;

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Removes anything that looks like a secret or an email from free text. */
export function scrub(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(postgres(?:ql)?|mysql|redis):\/\/[^\s"']+/gi, "$1://[redacted]")
    .replace(/\b(bearer|token|key|secret|password|apikey|api_key)(["'\s:=]+)[^\s"',&]+/gi, "$1$2[redacted]")
    .replace(/\bbot\d{6,}:[A-Za-z0-9_-]{20,}/g, "bot[redacted]");
}

function frames(stack: string | undefined) {
  if (!stack) return undefined;
  const out: Array<{ function?: string; filename?: string; lineno?: number; colno?: number }> = [];
  for (const line of stack.split("\n").slice(1)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    out.push({ function: m[1] ?? "?", filename: m[2].replace(/^.*\/(\.open-next|\.next)\//, "$1/"), lineno: Number(m[3]), colno: Number(m[4]) });
    if (out.length >= MAX_FRAMES) break;
  }
  // Sentry expects the oldest frame first.
  return out.length ? { frames: out.reverse() } : undefined;
}

/** Builds the envelope body for one error event. Pure, for tests. */
export function buildEnvelope(err: unknown, ctx: ErrorContext, dsn: ParsedDsn, now = new Date()): string {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Non-error thrown");
  const eventId = randomHex(16);
  const path = ctx.path?.split("?")[0]?.slice(0, 200);
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: "javascript",
    level: "error",
    environment: process.env.NODE_ENV === "production" ? "production" : "development",
    release: `pitchedge-ai@model-${MODEL_VERSION}`,
    ...(path ? { transaction: path } : {}),
    tags: {
      source: ctx.source ?? "server",
      ...(ctx.method ? { method: ctx.method } : {}),
      ...(ctx.tag ? { area: ctx.tag.slice(0, 40) } : {}),
    },
    exception: {
      values: [
        {
          type: e.name || "Error",
          value: scrub(`${ctx.tag ? `${ctx.tag} ` : ""}${e.message}`).slice(0, MAX_MESSAGE),
          ...(frames(e.stack) ? { stacktrace: frames(e.stack) } : {}),
        },
      ],
    },
  };
  return [
    JSON.stringify({ event_id: eventId, sent_at: now.toISOString(), dsn: dsn.dsn }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
}

/** Keeps a burst of identical errors from spending the Sentry quota. */
const recent = new Map<string, number>();
const DEDUPE_MS = 60_000;

function shouldSend(err: unknown, ctx: ErrorContext, now: number): boolean {
  // Keyed on the error alone: Next logs an unhandled error that onRequestError also reports.
  void ctx;
  const key = (err instanceof Error ? `${err.name}:${err.message}` : String(err)).slice(0, 300);
  const last = recent.get(key);
  if (last && now - last < DEDUPE_MS) return false;
  if (recent.size > 500) recent.clear();
  recent.set(key, now);
  return true;
}

/** Sends the event; resolves (never rejects) within 3 s. */
export async function sendToSentry(err: unknown, ctx: ErrorContext = {}, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const dsn = parseDsn(process.env.SENTRY_DSN);
  if (!dsn || !shouldSend(err, ctx, Date.now())) return false;
  try {
    const res = await fetchImpl(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=pitchedge-ai/1.0`,
      },
      body: buildEnvelope(err, ctx, dsn),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false; // reporting must never cause errors of its own
  }
}

/**
 * Reports an error without delaying the response: on Workers the send is handed to
 * `waitUntil`, elsewhere it runs in the background.
 */
export function captureError(err: unknown, ctx: ErrorContext = {}): void {
  if (!process.env.SENTRY_DSN) return;
  const p = sendToSentry(err, ctx);
  try {
    getCloudflareContext().ctx.waitUntil(p);
  } catch {
    void p;
  }
}

/** Test helper. */
export function resetSentryDedupe() {
  recent.clear();
}
