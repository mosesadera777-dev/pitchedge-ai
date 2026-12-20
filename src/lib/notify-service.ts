import "server-only";
import { getDb, isDatabaseConfigured } from "./db";
import type { Slip } from "./slips";
import { toArchivedSlip, type Sql } from "./settlement-service";
import { isoWeekKey, utcDateKey } from "./slips";
import { metered } from "./subrequest-meter";
import { TelegramError, getTelegramConfig, sendTelegram, slipMessage, slipResultMessage, type TelegramConfig } from "./telegram";

/** Graded slips older than this are never announced (e.g. on first setup). */
const RESULT_LOOKBACK_HOURS = 48;
/** At most this many posts per run, so a backlog can't flood the channel. */
export const MAX_POSTS_PER_RUN = 4;

export interface NotifyDeps {
  sql?: Sql;
  telegram?: TelegramConfig | null;
  siteUrl: string;
  now?: Date;
  fetchImpl?: typeof fetch;
}

/** A failed run, tagged with the step it failed in (for a diagnosable but value-free error). */
export class NotifyRunError extends Error {
  constructor(
    readonly stage: string,
    readonly cause: unknown,
    /** Outgoing requests made before the failure, by category (no URLs). */
    readonly subrequests?: string
  ) {
    super(`Notification run failed while ${stage}`);
  }
  /**
   * For a database error without a Postgres code, the driver's transport category:
   * "connection failed" or "HTTP <status>". Never the message text (it can hold SQL).
   */
  get transport(): string | undefined {
    const message = this.cause instanceof Error ? this.cause.message : "";
    if (/^Error connecting to database/.test(message)) {
      // The network error underneath (e.g. "TypeError: Network connection lost."): no SQL,
      // but redact hosts and anything URL- or secret-shaped to be safe.
      const source = (this.cause as { sourceError?: unknown }).sourceError;
      const detail = source instanceof Error ? `${source.name}: ${source.message}` : "";
      const safe = detail
        .replace(/[a-z]+:\/\/\S+/gi, "[url]")
        .replace(/\b[a-z0-9-]+(\.[a-z0-9-]+)+\.(tech|com|net|io|dev|cloud)\b/gi, "[host]")
        .replace(/\b(password|token|key|secret)\S*/gi, "[redacted]")
        .slice(0, 120);
      return safe ? `connection failed (${safe})` : "connection failed";
    }
    const status = message.match(/^Server error \(HTTP status (\d{3})\)/)?.[1];
    return status ? `HTTP ${status}` : undefined;
  }

  /** Postgres error code (e.g. "42P01"), if the cause was a database error. */
  get dbCode(): string | undefined {
    const code = (this.cause as { code?: unknown } | null)?.code;
    return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
  }
}

export interface NotifySummary {
  posted: string[];
  skipped: string[];
  failed: string[];
  /** Telegram's reason for each failed post (never contains the token). */
  errors: string[];
}

/**
 * Posts what is due to Telegram, once each: the current Daily Top-5 and Safe Weekly
 * slips (as archived, i.e. live data only) and the result of every slip graded in the last 48 h. Each post
 * is claimed in `notifications` first and released if Telegram refuses it.
 */
export async function runTelegramNotifications(deps: NotifyDeps): Promise<NotifySummary> {
  let stage = "starting";
  return metered(async (meter) => {
    try {
      return await run(deps, (next) => {
        stage = next;
      });
    } catch (err) {
      throw new NotifyRunError(stage, err, meter.describe());
    }
  });
}

async function run(deps: NotifyDeps, step: (stage: string) => void): Promise<NotifySummary> {
  const telegram = deps.telegram === undefined ? getTelegramConfig() : deps.telegram;
  if (!telegram) throw new Error("Telegram is not configured");
  if (!deps.sql && !isDatabaseConfigured()) throw new Error("Database is not configured");
  const sql = deps.sql ?? (getDb() as unknown as Sql);
  const now = deps.now ?? new Date();
  const summary: NotifySummary = { posted: [], skipped: [], failed: [], errors: [] };

  const post = async (key: string, text: string) => {
    if (summary.posted.length + summary.failed.length >= MAX_POSTS_PER_RUN) {
      summary.skipped.push(key);
      return;
    }
    step("claiming a post in the notifications table");
    const claim = () => sql`INSERT INTO notifications (key) VALUES (${key}) ON CONFLICT (key) DO NOTHING RETURNING key`;
    let claimed;
    try {
      claimed = await claim();
    } catch (err) {
      // One retry for a dropped connection (the statement is idempotent).
      if (!(err instanceof Error && /^Error connecting to database/.test(err.message))) throw err;
      await new Promise((r) => setTimeout(r, 500));
      claimed = await claim();
    }
    if (claimed.length === 0) return; // already posted
    step("sending to Telegram");
    try {
      await sendTelegram(telegram, text, deps.fetchImpl);
      summary.posted.push(key);
    } catch (err) {
      await sql`DELETE FROM notifications WHERE key = ${key}`;
      console.error("[telegram] post failed:", err);
      summary.failed.push(key);
      if (err instanceof TelegramError && !summary.errors.includes(err.message)) summary.errors.push(err.message);
    }
  };

  // The table is new in v0.14; create it here so Telegram works without re-running
  // db/schema.sql (same definition, idempotent).
  step("creating the notifications table");
  await sql`
    CREATE TABLE IF NOT EXISTS notifications (
      key        TEXT        PRIMARY KEY,
      channel    TEXT        NOT NULL DEFAULT 'telegram',
      sent_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;

  // One read for everything that may be due: results graded in the last 48 h and the
  // current day's / week's archived slips. Grading and building the slips happen in their
  // own requests (GET /api/slips/archive and /api/slips, called by the workflow first), so
  // this run stays far below the Workers per-invocation subrequest limit.
  step("reading archived slips");
  const since = new Date(now.getTime() - RESULT_LOOKBACK_HOURS * 3600_000).toISOString();
  const dayKey = utcDateKey(now);
  const weekKey = isoWeekKey(now);
  const rows = await sql`
    SELECT id, kind, period_key, slip, leg_results, generated_at, graded_at, status
    FROM slip_snapshots
    WHERE (status <> 'PENDING' AND graded_at >= ${since})
       OR (kind = 'daily' AND period_key = ${dayKey})
       OR (kind = 'weekly' AND period_key = ${weekKey})
    ORDER BY graded_at ASC NULLS LAST, kind ASC
    LIMIT 12
  `;

  step("formatting posts");
  const due: { key: string; text: string }[] = [];
  for (const r of rows) {
    const s = toArchivedSlip(r);
    if (!s) continue;
    const current = (s.kind === "daily" && s.key === dayKey) || (s.kind === "weekly" && s.key === weekKey);
    if (current && r.status === "PENDING") {
      const slip = r.slip as Slip;
      if (slip.legs.length) due.push({ key: `slip:${s.kind}:${s.key}`, text: slipMessage(slip, deps.siteUrl) });
    } else if (r.status !== "PENDING" && r.graded_at && new Date(r.graded_at as string).getTime() >= Date.parse(since)) {
      due.push({ key: `result:${s.kind}:${s.key}`, text: slipResultMessage(s, deps.siteUrl) });
    }
  }
  // Results first: they are time-sensitive and short.
  due.sort((a, b) => Number(b.key.startsWith("result:")) - Number(a.key.startsWith("result:")));
  if (!rows.some((r) => r.kind === "daily" && r.period_key === dayKey)) summary.skipped.push("daily slip (not archived yet)");

  if (due.length) {
    step("reading posted keys");
    const keys = due.map((d) => d.key);
    const done = new Set((await sql`SELECT key FROM notifications WHERE key = ANY(${keys})`).map((r) => String(r.key)));
    for (const d of due) if (!done.has(d.key)) await post(d.key, d.text);
  }
  return summary;
}
