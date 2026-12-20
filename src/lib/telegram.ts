/**
 * Telegram Bot API posts (free): the Daily Top-5 and Safe Weekly slips when they are
 * published, and each slip's graded result. Optional: needs TELEGRAM_BOT_TOKEN and
 * TELEGRAM_CHAT_ID (a channel such as "@pitchedge" or a numeric chat id). Server-only.
 */
import type { ArchivedSlip } from "./settlement";
import type { Slip } from "./slips";

export interface TelegramConfig {
  token: string;
  chatId: string;
}

const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
const CHAT_RE = /^(@[A-Za-z][A-Za-z0-9_]{4,31}|-?\d{5,20})$/;
export const TELEGRAM_MAX = 4096;

const unquote = (v: string | undefined) => v?.trim().replace(/^(["'])(.*)\1$/, "$2").trim() ?? "";

/** Accepts the bare token, or one pasted with a "bot" prefix or as part of an API URL. */
export function normalizeBotToken(raw: string | undefined): string | null {
  const v = unquote(raw);
  const m = v.match(/(?:^|\/|bot)(\d{5,15}:[A-Za-z0-9_-]{30,64})(?:\/|$)/);
  const token = m ? m[1] : v;
  return TOKEN_RE.test(token) ? token : null;
}

/** Accepts "@channel", "channel", "t.me/channel" links or a numeric id ("-100…"). */
export function normalizeChatId(raw: string | undefined): string | null {
  const v = unquote(raw).replace(/^https?:\/\//i, "").replace(/^(?:www\.)?(?:t|telegram)\.me\//i, "").replace(/\/+$/, "");
  if (/^-?\d{5,20}$/.test(v)) return v;
  const name = v.startsWith("@") ? v : `@${v}`;
  return CHAT_RE.test(name) ? name : null;
}

/** Which Telegram settings are missing or malformed (names only, never values). */
export function telegramConfigProblems(): string[] {
  const problems: string[] = [];
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_CHAT_ID;
  if (!token?.trim()) problems.push("TELEGRAM_BOT_TOKEN is not set");
  else if (!normalizeBotToken(token)) problems.push("TELEGRAM_BOT_TOKEN is not a bot token (expected 123456789:ABC…, as @BotFather gives it)");
  if (!chat?.trim()) problems.push("TELEGRAM_CHAT_ID is not set");
  else if (!normalizeChatId(chat)) problems.push("TELEGRAM_CHAT_ID is not a channel (@name) or numeric chat id (e.g. -1001234567890)");
  return problems;
}

export function getTelegramConfig(): TelegramConfig | null {
  const token = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = normalizeChatId(process.env.TELEGRAM_CHAT_ID);
  return token && chatId ? { token, chatId } : null;
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const DISCLAIMER = "<i>Statistical estimates, not betting advice. 18+. Gamble responsibly.</i>";
const kickoff = (iso: string) => `${iso.slice(5, 10).replace("-", "/")} ${iso.slice(11, 16)} UTC`;

export function slipMessage(slip: Slip, siteUrl: string): string {
  const lines = [`<b>${escapeHtml(slip.title)}</b> · ${escapeHtml(slip.windowLabel)}`, ""];
  slip.legs.forEach((l, i) => {
    lines.push(`${i + 1}. <b>${escapeHtml(l.homeTeam)} vs ${escapeHtml(l.awayTeam)}</b> (${escapeHtml(l.league)}, ${kickoff(l.kickoff)})`);
    lines.push(`    ${escapeHtml(l.marketLabel)} · ${l.probability}% · fair ${l.fairOdds.toFixed(2)}`);
  });
  lines.push("");
  lines.push(`Combined ${slip.combinedProbability}% · fair odds ${slip.combinedFairOdds.toFixed(2)} · variance ${slip.risk.variance}`);
  lines.push(`Details: ${escapeHtml(siteUrl)}/betslips`);
  lines.push(DISCLAIMER);
  return lines.join("\n").slice(0, TELEGRAM_MAX);
}

const ICON: Record<string, string> = { WON: "✅", LOST: "❌", VOID: "➖", PENDING: "⏳" };

export function slipResultMessage(slip: ArchivedSlip, siteUrl: string): string {
  const t = slip.tally;
  const head = t.status === "WON" ? "✅ Slip won" : t.status === "LOST" ? "❌ Slip lost" : "➖ Slip void";
  const lines = [`<b>${head}: ${escapeHtml(slip.title)}</b> (${escapeHtml(slip.key)})`, `${t.won}/${t.total - t.void} legs hit${t.void ? `, ${t.void} void` : ""}`, ""];
  for (const l of slip.legs) {
    const score = l.finalScore ? ` ${l.finalScore.home}-${l.finalScore.away}` : "";
    lines.push(`${ICON[l.result] ?? "•"} ${escapeHtml(l.homeTeam)} vs ${escapeHtml(l.awayTeam)}${score} — ${escapeHtml(l.marketLabel)}`);
  }
  lines.push("");
  lines.push(`Every slip, won or lost: ${escapeHtml(siteUrl)}/betslips`);
  lines.push(DISCLAIMER);
  return lines.join("\n").slice(0, TELEGRAM_MAX);
}

export interface WeeklySummary {
  /** ISO week, e.g. "2026-W51". */
  week: string;
  /** Monday of that week, YYYY-MM-DD (UTC). */
  from: string;
  /** Sunday of that week, YYYY-MM-DD (UTC). */
  to: string;
  forecasts: { n: number; favouriteWon: number; logLoss: number; naiveLogLoss: number } | null;
  daily: { settled: number; won: number; legsWon: number; legsGraded: number };
  weekly: { status: string; legsWon: number; legsGraded: number } | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1] ?? ""}`;
const share = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

/** Monday post: how last week's forecasts and slips did, good or bad. */
export function weeklySummaryMessage(s: WeeklySummary, siteUrl: string): string {
  const lines = [`<b>Week ${escapeHtml(s.week.slice(-2))} review</b> (${day(s.from)} to ${day(s.to)})`, ""];
  if (s.forecasts) {
    const f = s.forecasts;
    lines.push(`<b>Forecasts:</b> ${f.n} matches, favourite won ${share(f.favouriteWon, f.n)}`);
    lines.push(`Log-loss ${f.logLoss.toFixed(3)} vs ${f.naiveLogLoss.toFixed(3)} for a naive split (lower is better)`);
  }
  if (s.daily.settled) {
    lines.push(`<b>Daily slips:</b> ${s.daily.won} of ${s.daily.settled} won · legs ${s.daily.legsWon}/${s.daily.legsGraded} (${share(s.daily.legsWon, s.daily.legsGraded)})`);
  }
  if (s.weekly) {
    const verdict = s.weekly.status === "WON" ? "won" : s.weekly.status === "LOST" ? "lost" : s.weekly.status === "VOID" ? "void" : "still open";
    lines.push(`<b>Safe weekly slip:</b> ${verdict} (${s.weekly.legsWon}/${s.weekly.legsGraded} legs)`);
  }
  lines.push("");
  lines.push(`Full record: ${escapeHtml(siteUrl)}/history`);
  lines.push(DISCLAIMER);
  return lines.join("\n").slice(0, TELEGRAM_MAX);
}

export class TelegramError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Sends one HTML message. Throws TelegramError (without the token in the message) on failure. */
export async function sendTelegram(cfg: TelegramConfig, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new TelegramError("Telegram unreachable", 0);
  }
  if (!res.ok) {
    let description = "";
    try {
      description = String(((await res.json()) as { description?: unknown }).description ?? "").slice(0, 200);
    } catch {
      // ignore
    }
    throw new TelegramError(`Telegram HTTP ${res.status}${description ? `: ${description}` : ""}`, res.status);
  }
}
