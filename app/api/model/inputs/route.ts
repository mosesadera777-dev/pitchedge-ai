import { NextResponse } from "next/server";
import { requireCronSecret } from "@/src/lib/cron-auth";
import { TABLE_COMPETITIONS } from "@/src/lib/leagues";
import { getBacktestInput } from "@/src/lib/model-service";
import { NO_STORE, jsonError } from "@/src/lib/security";

export const dynamic = "force-dynamic";

/**
 * For the scheduled backtest (scripts/backtest.ts): one league's season results with xG and
 * closing odds, served from the site's caches so the job needs no API key of its own.
 * `202 {pending:true}` while the results are still loading (retry shortly).
 */
export async function GET(request: Request) {
  const denied = await requireCronSecret(request, "Scheduled backtests");
  if (denied) return denied;
  const code = new URL(request.url).searchParams.get("league") ?? "";
  if (!TABLE_COMPETITIONS.some((l) => l.code === code)) return jsonError(400, "Unknown league.");
  try {
    const input = await getBacktestInput(code);
    if (!input) return NextResponse.json({ pending: true }, { status: 202, headers: NO_STORE });
    return NextResponse.json(input, { headers: NO_STORE });
  } catch (err) {
    console.error("[model] backtest input failed:", err);
    return jsonError(502, "Results are unavailable right now.");
  }
}
