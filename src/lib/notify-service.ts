import "server-only";
import { getDb, isDatabaseConfigured } from "./db";
import type { ArchivedSlip } from "./settlement";
import { gradeArchivedSlips, toArchivedSlip, type Sql } from "./settlement-service";
import { getSlips } from "./slips-service";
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
  loadSlips?: typeof getSlips;
  grade?: typeof gradeArchivedSlips;
}

/** A failed run, tagged with the step it failed in (for a diagnosable but value-free error). */
export class NotifyRunError extends Error {
  constructor(
    readonly stage: string,
    readonly cause: unknown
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
 * slips (live data only) and the result of every slip graded in the last 48 h. Each post
 * is claimed in `notifications` first and released if Telegram refuses it.
 */
export async function runTelegramNotifications(deps: NotifyDeps): Promise<NotifySummary> {
  let stage = "starting";
  try {
    return await run(deps, (next) => {
      stage = next;
    });
  } catch (err) {
    throw new NotifyRunError(stage, err);
  }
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

  // 1. Results first: they are time-sensitive and short.
  step("grading slips");
  try {
    await (deps.grade ?? gradeArchivedSlips)({ sql });
  } catch (err) {
    console.error("[telegram] slip grading failed:", err);
  }
  step("reading graded slips");
  const since = new Date(now.getTime() - RESULT_LOOKBACK_HOURS * 3600_000).toISOString();
  const graded = await sql`
    SELECT id, kind, period_key, slip, leg_results, generated_at, graded_at
    FROM slip_snapshots
    WHERE status <> 'PENDING' AND graded_at >= ${since}
    ORDER BY graded_at ASC
    LIMIT 10
  `;
  step("formatting slip results");
  for (const s of graded.map((r) => toArchivedSlip(r)).filter((x): x is ArchivedSlip => x !== null)) {
    await post(`result:${s.kind}:${s.key}`, slipResultMessage(s, deps.siteUrl));
  }

  // 2. Today's and this week's slips, live data only.
  step("loading today's slips");
  const slips = await (deps.loadSlips ?? getSlips)({}, { now: () => now });
  if (slips.source === "live") {
    for (const slip of [slips.daily, slips.weekly]) {
      if (slip.legs.length) await post(`slip:${slip.kind}:${slip.key}`, slipMessage(slip, deps.siteUrl));
    }
  } else {
    summary.skipped.push("slips (not live data)");
  }
  return summary;
}
