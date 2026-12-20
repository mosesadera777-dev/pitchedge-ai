import { NextResponse } from "next/server";
import { requireCronSecret } from "@/src/lib/cron-auth";
import { isDatabaseConfigured, isSchemaMissingError } from "@/src/lib/db";
import { NotifyRunError, runTelegramNotifications } from "@/src/lib/notify-service";
import { NO_STORE, jsonError } from "@/src/lib/security";
import { getSiteUrl } from "@/src/lib/site";
import { getTelegramConfig, telegramConfigProblems } from "@/src/lib/telegram";

/**
 * Scheduled Telegram posts, called by the GitHub Actions "notify" workflow with
 * `Authorization: Bearer $CRON_SECRET`. Not for browsers: no cookies, no body. Posts
 * each slip and each graded result at most once (see notify-service).
 */
export async function POST(request: Request) {
  const denied = await requireCronSecret(request, "Scheduled notifications");
  if (denied) return denied;

  if (Number(request.headers.get("content-length") ?? 0) > 0) return jsonError(413, "This endpoint takes no request body.");
  const telegram = getTelegramConfig();
  if (!telegram) return jsonError(503, `Telegram is not configured: ${telegramConfigProblems().join("; ")}.`);
  if (!isDatabaseConfigured()) return jsonError(503, "Telegram posts need DATABASE_URL (to avoid duplicates).");

  try {
    const summary = await runTelegramNotifications({ telegram, siteUrl: await getSiteUrl() });
    return NextResponse.json(summary, { headers: NO_STORE });
  } catch (err) {
    const cause = err instanceof NotifyRunError ? err.cause : err;
    console.error("[telegram] notification run failed:", cause);
    if (isSchemaMissingError(cause)) return jsonError(503, "Run db/schema.sql to create the notifications table.");
    // Caller is the cron job (bearer secret), so name the failing step and error type,
    // but never the message: it could contain SQL or data.
    if (err instanceof NotifyRunError) {
      const name = cause instanceof Error ? cause.name : "unknown error";
      const kind = err.dbCode ? `database error ${err.dbCode}` : err.transport ? `${name}: ${err.transport}` : name;
      return jsonError(500, `Notification run failed while ${err.stage} (${kind}) after ${err.subrequests ?? "an unknown number of subrequests"}.`);
    }
    return jsonError(500, "Notification run failed.");
  }
}
