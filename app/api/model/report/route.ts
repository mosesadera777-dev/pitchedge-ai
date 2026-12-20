import { NextResponse } from "next/server";
import { requireCronSecret } from "@/src/lib/cron-auth";
import { isDatabaseConfigured } from "@/src/lib/db";
import { isReportPayload, isStoredLeagueModels } from "@/src/lib/model-report";
import { saveModelReport } from "@/src/lib/model-service";
import { NO_STORE, jsonError } from "@/src/lib/security";

export const dynamic = "force-dynamic";

const MAX_BYTES = 1_000_000;

/** Stores the report and model decision produced by the scheduled backtest. */
export async function POST(request: Request) {
  const denied = await requireCronSecret(request, "Scheduled backtests");
  if (denied) return denied;
  if (!isDatabaseConfigured()) return jsonError(503, "Backtest reports need DATABASE_URL.");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BYTES) return jsonError(413, "Report too large.");
  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return jsonError(413, "Report too large.");
    body = JSON.parse(text);
  } catch {
    return jsonError(400, "Invalid JSON.");
  }
  if (!isReportPayload(body)) return jsonError(400, "Not a backtest report.");
  const models = (body as { models?: unknown }).models;
  if (models !== undefined && !isStoredLeagueModels(models)) return jsonError(400, "Invalid league models.");
  try {
    await saveModelReport(body.report, body.decision, models);
    return NextResponse.json({ saved: true, leagues: body.report.leagues.length }, { headers: NO_STORE });
  } catch (err) {
    console.error("[model] saving report failed:", err);
    return jsonError(500, "The report could not be saved.");
  }
}
