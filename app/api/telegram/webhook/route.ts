import { NextResponse } from "next/server";
import { timingSafeEqual } from "@/src/lib/auth";
import { getCachedLiveTrackRecord } from "@/src/lib/forecast-log-service";
import { getMatches } from "@/src/lib/matches-service";
import { rateLimit } from "@/src/lib/rate-limit";
import { NO_STORE, jsonError, readJsonBody } from "@/src/lib/security";
import { siteUrlFromRequest } from "@/src/lib/site";
import { getSlips } from "@/src/lib/slips-service";
import { normalizeBotToken } from "@/src/lib/telegram";
import { FALLBACK_REPLY, parseUpdate, replyFor, sendMessageBody, webhookSecret } from "@/src/lib/telegram-bot";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;
/** Telegram retries non-2xx responses, so anything we chose to ignore still gets 200. */
const ok = (body: unknown = { ok: true }) => NextResponse.json(body, { headers: NO_STORE });

/**
 * Telegram webhook (registered by /api/telegram/setup). Authenticated by the secret
 * Telegram echoes in X-Telegram-Bot-Api-Secret-Token; replies in the response body.
 */
export async function POST(request: Request) {
  const token = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!token) return jsonError(503, "The Telegram bot is not configured.");

  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!given || !(await timingSafeEqual(given, await webhookSecret(token)))) return jsonError(401, "Unauthorized.");

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) {
    console.error("[telegram-bot] unreadable update");
    return ok();
  }
  const update = parseUpdate(body.value);
  const message = update?.message;
  if (!update || !message) return ok();

  const limit = await rateLimit("bot", `chat:${message.chat.id}`);
  if (!limit.ok) return ok();

  const siteUrl = siteUrlFromRequest(request);
  const started = Date.now();
  try {
    const text = await replyFor(message, {
      siteUrl,
      getSlips: () => getSlips(),
      getMatches: () => getMatches(),
      getTrackRecord: () => getCachedLiveTrackRecord(),
    }, process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "").trim() || undefined);
    if (!text) return ok();
    return ok(sendMessageBody(message.chat.id, text, message.chat.type === "private" ? undefined : message.message_id));
  } catch (err) {
    // Log the update id and command only: never the chat's message text.
    const command = message.text?.match(/^\/\w+/)?.[0] ?? "(text)";
    console.error(`[telegram-bot] update ${update.update_id} ${command} failed after ${Date.now() - started} ms:`, err);
    return ok(sendMessageBody(message.chat.id, `${FALLBACK_REPLY}\n${siteUrl}`));
  }
}
