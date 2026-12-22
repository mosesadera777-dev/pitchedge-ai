import { NextResponse } from "next/server";
import { requireCronSecret } from "@/src/lib/cron-auth";
import { NO_STORE, jsonError } from "@/src/lib/security";
import { siteUrlFromRequest } from "@/src/lib/site";
import { normalizeBotToken } from "@/src/lib/telegram";
import { COMMANDS, webhookSecret } from "@/src/lib/telegram-bot";

export const dynamic = "force-dynamic";

interface TelegramResult<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

async function call<T>(token: string, method: string, payload?: unknown): Promise<TelegramResult<T>> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as TelegramResult<T>;
    return { ok: Boolean(body.ok), result: body.result, description: String(body.description ?? (res.ok ? "" : `HTTP ${res.status}`)).slice(0, 200) };
  } catch {
    return { ok: false, description: "Telegram unreachable" };
  }
}

/**
 * Registers the bot's webhook and command menu (idempotent). Called by CI after each
 * deploy with `Authorization: Bearer $CRON_SECRET`; returns Telegram's webhook status.
 */
export async function POST(request: Request) {
  const denied = await requireCronSecret(request, "Telegram setup");
  if (denied) return denied;
  const token = normalizeBotToken(process.env.TELEGRAM_BOT_TOKEN);
  if (!token) return jsonError(503, "TELEGRAM_BOT_TOKEN is not set or not a bot token.");

  const siteUrl = siteUrlFromRequest(request);
  if (!siteUrl.startsWith("https://")) return jsonError(400, "Telegram webhooks need an https site URL.");
  const url = `${siteUrl}/api/telegram/webhook`;

  const me = await call<{ username?: string }>(token, "getMe");
  const hook = await call<boolean>(token, "setWebhook", {
    url,
    secret_token: await webhookSecret(token),
    allowed_updates: ["message"],
    max_connections: 10,
  });
  const commands = await call<boolean>(token, "setMyCommands", { commands: COMMANDS });
  const info = await call<{ url?: string; pending_update_count?: number; last_error_message?: string; last_error_date?: number }>(token, "getWebhookInfo");

  const summary = {
    bot: me.result?.username ? `@${me.result.username}` : null,
    webhook: hook.ok ? "set" : `failed: ${hook.description}`,
    commands: commands.ok ? "set" : `failed: ${commands.description}`,
    url: info.result?.url ?? null,
    pending: info.result?.pending_update_count ?? null,
    lastError: info.result?.last_error_message ?? null,
  };
  if (!hook.ok) console.error("[telegram-bot] setWebhook failed:", hook.description);
  return NextResponse.json(summary, { status: hook.ok ? 200 : 502, headers: NO_STORE });
}
