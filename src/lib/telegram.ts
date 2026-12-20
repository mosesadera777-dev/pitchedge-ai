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

export function getTelegramConfig(): TelegramConfig | null {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId || !TOKEN_RE.test(token) || !CHAT_RE.test(chatId)) return null;
  return { token, chatId };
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
