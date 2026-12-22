/**
 * Inbound Telegram bot: parses webhook updates and builds replies for the bot's
 * commands. Pure apart from the injected data loaders, so it is fully unit-tested.
 *
 * Replies are returned in the webhook response body ("method": "sendMessage"), which
 * Telegram executes itself: one round trip, no extra outgoing request from the Worker.
 */
import type { LiveTrackRecord } from "./forecast-log";
import type { MatchesResponse } from "../types/football";
import type { Slip, SlipsResponse } from "./slips";
import { TELEGRAM_MAX, escapeHtml, slipMessage } from "./telegram";

export interface TelegramChat {
  id: number;
  type: string;
}

export interface TelegramMessage {
  message_id: number;
  chat: TelegramChat;
  text?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

/** Validates the parts of an update the bot uses; anything else is ignored. */
export function parseUpdate(value: unknown): TelegramUpdate | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.update_id !== "number") return null;
  const update: TelegramUpdate = { update_id: v.update_id };
  const m = v.message as Record<string, unknown> | undefined;
  if (m && typeof m === "object") {
    const chat = m.chat as Record<string, unknown> | undefined;
    if (typeof m.message_id === "number" && chat && typeof chat.id === "number" && typeof chat.type === "string") {
      update.message = {
        message_id: m.message_id,
        chat: { id: chat.id, type: chat.type },
        text: typeof m.text === "string" ? m.text.slice(0, 512) : undefined,
      };
    }
  }
  return update;
}

export const COMMANDS = [
  { command: "today", description: "Today's Top-5 slip" },
  { command: "weekly", description: "This week's Safe slip" },
  { command: "next", description: "Strongest signals in the next 48 hours" },
  { command: "record", description: "How the live forecasts have done" },
  { command: "help", description: "What this bot can do" },
] as const;

export type CommandName = (typeof COMMANDS)[number]["command"] | "start";
const KNOWN = new Set<string>(["start", ...COMMANDS.map((c) => c.command)]);

/** "/today@PitchEdgeBot extra" → "today". Null for non-commands or another bot's command. */
export function parseCommand(text: string | undefined, botUsername?: string): CommandName | "unknown" | null {
  const m = text?.trim().match(/^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]{3,64}))?(?:\s|$)/);
  if (!m) return null;
  if (m[2] && botUsername && m[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  const name = m[1].toLowerCase();
  return KNOWN.has(name) ? (name as CommandName) : "unknown";
}

export interface BotDeps {
  siteUrl: string;
  getSlips: () => Promise<SlipsResponse>;
  getMatches: () => Promise<MatchesResponse>;
  getTrackRecord: () => Promise<LiveTrackRecord>;
  now?: () => Date;
}

const DISCLAIMER = "<i>Statistical estimates, not betting advice. 18+.</i>";

export function helpMessage(siteUrl: string): string {
  return [
    "<b>PitchEdge</b> · football probabilities",
    "",
    ...COMMANDS.map((c) => `/${c.command} · ${escapeHtml(c.description)}`),
    "",
    `Everything else is on the site: ${escapeHtml(siteUrl)}`,
    DISCLAIMER,
  ].join("\n");
}

function slipReply(slip: Slip | undefined, source: SlipsResponse["source"], siteUrl: string, label: string): string {
  if (source !== "live") {
    return `Live fixture data is unavailable right now, so there is no ${label} to show. Try again in a few minutes.\n${escapeHtml(siteUrl)}/betslips`;
  }
  if (!slip || slip.legs.length === 0) {
    return `No ${label} yet: there are not enough qualifying fixtures in its window.\n${escapeHtml(siteUrl)}/betslips`;
  }
  return slipMessage(slip, siteUrl);
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function nextReply(data: MatchesResponse, now: Date, siteUrl: string): string {
  if (data.source !== "live") return `Live fixture data is unavailable right now. Try again in a few minutes.\n${escapeHtml(siteUrl)}`;
  const horizon = now.getTime() + 48 * 3600_000;
  const picks = data.matches
    .filter((m) => m.status === "scheduled" && Date.parse(m.kickoff) <= horizon && Date.parse(m.kickoff) > now.getTime())
    .filter((m) => m.category === "safe" || m.category === "value")
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
  if (picks.length === 0) return `No strong signals in the next 48 hours.\nAll fixtures: ${escapeHtml(siteUrl)}`;
  const lines = ["<b>Strongest signals, next 48 hours</b>", ""];
  for (const m of picks) {
    const when = `${m.kickoff.slice(5, 10).replace("-", "/")} ${m.kickoff.slice(11, 16)} UTC`;
    lines.push(`<b>${escapeHtml(m.homeTeam)} vs ${escapeHtml(m.awayTeam)}</b> (${escapeHtml(m.league)}, ${when})`);
    lines.push(`    ${escapeHtml(m.recommendedPick)} · ${m.confidence}% confidence`);
  }
  lines.push("", `All fixtures: ${escapeHtml(siteUrl)}`, DISCLAIMER);
  return lines.join("\n");
}

function recordReply(r: LiveTrackRecord, siteUrl: string): string {
  if (!r.configured || r.reason) return `The track record is not available right now.\n${escapeHtml(siteUrl)}/history`;
  if (!r.overall || !r.baseRate) {
    return `Forecasts are being logged; ${r.pending} waiting for results. Scores appear once matches finish.\n${escapeHtml(siteUrl)}/history`;
  }
  const lines = [
    "<b>Live track record</b>",
    `${r.overall.n} matches graded since ${escapeHtml((r.since ?? "").slice(0, 10))}`,
    "",
    `Favourite won: ${pct(r.overall.accuracy)}`,
    `Log-loss: ${r.overall.logLoss.toFixed(3)} (naive split ${r.baseRate.logLoss.toFixed(3)}, lower is better)`,
  ];
  if (r.clubElo) lines.push(`Against ClubElo: ${r.clubElo.model.logLoss.toFixed(3)} vs ${r.clubElo.clubElo.logLoss.toFixed(3)}`);
  lines.push(`Waiting for results: ${r.pending}`, "", `Full record: ${escapeHtml(siteUrl)}/history`);
  return lines.join("\n");
}

export const FALLBACK_REPLY = "Something went wrong on our side. Please try again in a minute.";

/**
 * The reply text for one message, or null when the bot should stay quiet (non-command
 * chatter in a group, or another bot's command).
 */
export async function replyFor(message: TelegramMessage, deps: BotDeps, botUsername?: string): Promise<string | null> {
  const command = parseCommand(message.text, botUsername);
  const isPrivate = message.chat.type === "private";
  if (command === null) return isPrivate ? `Send /help to see what I can do.` : null;
  const site = deps.siteUrl;
  switch (command) {
    case "start":
    case "help":
      return helpMessage(site);
    case "today": {
      const s = await deps.getSlips();
      return slipReply(s.daily, s.source, site, "daily slip");
    }
    case "weekly": {
      const s = await deps.getSlips();
      return slipReply(s.weekly, s.source, site, "weekly slip");
    }
    case "next":
      return nextReply(await deps.getMatches(), (deps.now ?? (() => new Date()))(), site);
    case "record":
      return recordReply(await deps.getTrackRecord(), site);
    default:
      return `Unknown command. Send /help for the list.`;
  }
}

/** The webhook response body that makes Telegram send `text` to the chat. */
export function sendMessageBody(chatId: number, text: string, replyTo?: number) {
  return {
    method: "sendMessage",
    chat_id: chatId,
    text: text.slice(0, TELEGRAM_MAX),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  };
}

/**
 * The secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token, derived from the bot
 * token (HMAC-SHA256), so no extra secret has to be configured. Only [A-Za-z0-9_-].
 */
export async function webhookSecret(token: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("pitchedge:telegram-webhook:v1")));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
