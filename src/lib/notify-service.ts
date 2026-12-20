import "server-only";
import { getDb, isDatabaseConfigured } from "./db";
import type { Slip } from "./slips";
import { toArchivedSlip, type Sql } from "./settlement-service";
import { isoWeekKey, utcDateKey } from "./slips";
import { metered } from "./subrequest-meter";
import { LONG_RUN_BASE, normalized } from "./forecast-log";
import { score, type Outcome } from "./model-evaluation";
import {
  TelegramError,
  getTelegramConfig,
  sendTelegram,
  slipMessage,
  slipResultMessage,
  weeklySummaryMessage,
  type TelegramConfig,
  type WeeklySummary,
} from "./telegram";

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
  if (!rows.some((r) => r.kind === "daily" && r.period_key === dayKey)) summary.skipped.push("daily slip (not archived yet)");

  // Last ISO week's review, posted once (the first run after the week ends).
  const weekStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - ((now.getUTCDay() + 6) % 7) * 86_400_000;
  const prevStart = new Date(weekStart - 7 * 86_400_000);
  const prevWeek = isoWeekKey(prevStart);
  const summaryKey = `summary:weekly:${prevWeek}`;

  step("reading posted keys");
  const keys = [...due.map((d) => d.key), summaryKey];
  const done = new Set((await sql`SELECT key FROM notifications WHERE key = ANY(${keys})`).map((r) => String(r.key)));

  const results = due.filter((d) => d.key.startsWith("result:"));
  const slips = due.filter((d) => !d.key.startsWith("result:"));
  for (const d of results) if (!done.has(d.key)) await post(d.key, d.text);

  if (!done.has(summaryKey)) {
    step("building the weekly review");
    const summary = await weeklySummary(sql, prevWeek, prevStart, new Date(weekStart));
    if (summary) await post(summaryKey, weeklySummaryMessage(summary, deps.siteUrl));
  }
  for (const d of slips) if (!done.has(d.key)) await post(d.key, d.text);
  return summary;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Last week's numbers: graded forecasts with kickoff in [from, to), the week's daily slips
 * and its Safe Weekly slip. Null when there is nothing to report.
 */
async function weeklySummary(sql: Sql, week: string, from: Date, to: Date): Promise<WeeklySummary | null> {
  const forecasts = await sql`
    SELECT p_home, p_draw, p_away, outcome FROM forecast_log
    WHERE outcome IN ('home', 'draw', 'away') AND kickoff >= ${from.toISOString()} AND kickoff < ${to.toISOString()}
  `;
  const slips = await sql`
    SELECT kind, status, legs_won, legs_lost FROM slip_snapshots
    WHERE (kind = 'daily' AND period_key >= ${ymd(from)} AND period_key < ${ymd(to)})
       OR (kind = 'weekly' AND period_key = ${week})
  `;
  const records = forecasts.map((r) => ({
    p: normalized({ home: Number(r.p_home), draw: Number(r.p_draw), away: Number(r.p_away) }),
    outcome: String(r.outcome) as Outcome,
  }));
  const model = score(records);
  const naive = score(records.map(({ outcome }) => ({ p: LONG_RUN_BASE, outcome })));
  const daily = slips.filter((r) => r.kind === "daily" && r.status !== "PENDING");
  const weeklyRow = slips.find((r) => r.kind === "weekly");
  const summary: WeeklySummary = {
    week,
    from: ymd(from),
    to: ymd(new Date(to.getTime() - 86_400_000)),
    forecasts: records.length
      ? { n: model.n, favouriteWon: Math.round(model.accuracy * model.n), logLoss: model.logLoss, naiveLogLoss: naive.logLoss }
      : null,
    daily: {
      settled: daily.length,
      won: daily.filter((r) => r.status === "WON").length,
      legsWon: daily.reduce((n, r) => n + Number(r.legs_won ?? 0), 0),
      legsGraded: daily.reduce((n, r) => n + Number(r.legs_won ?? 0) + Number(r.legs_lost ?? 0), 0),
    },
    weekly: weeklyRow
      ? { status: String(weeklyRow.status), legsWon: Number(weeklyRow.legs_won ?? 0), legsGraded: Number(weeklyRow.legs_won ?? 0) + Number(weeklyRow.legs_lost ?? 0) }
      : null,
  };
  return summary.forecasts || summary.daily.settled || summary.weekly ? summary : null;
}
