import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "@/src/lib/db";
import { FootballDataError, getFootballDataKey } from "@/src/lib/football-data";
import { NO_STORE, jsonError } from "@/src/lib/security";
import { autoSettlePredictions, gradeArchivedSlips, type Sql } from "@/src/lib/settlement-service";
import { guardWrite } from "@/src/lib/write-guard";

/**
 * Admin only: settles every pending tracked pick (and grades archived slips) from the
 * official football-data.org full-time scores. Same guard as every other write:
 * admin session + same-origin + rate limit. Takes no body.
 */
export async function POST(request: Request) {
  const denied = await guardWrite(request);
  if (denied) return denied;

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > 0) return jsonError(413, "This endpoint takes no request body.");

  if (!isDatabaseConfigured()) return jsonError(503, "Track record storage is not configured.");
  if (!getFootballDataKey()) {
    return jsonError(503, "Automatic settlement needs FOOTBALL_DATA_API_KEY. Settle manually instead.");
  }

  try {
    const sql = getDb() as unknown as Sql;
    const summary = await autoSettlePredictions({ sql });
    try {
      summary.slips = await gradeArchivedSlips({ sql }, { force: true });
    } catch (err) {
      // The slip archive is secondary: never fail a successful pick settlement over it.
      console.error("[settle] slip archive grading failed:", err);
    }
    return NextResponse.json(summary, { headers: NO_STORE });
  } catch (err) {
    console.error("[settle] auto-settlement failed:", err);
    if (err instanceof FootballDataError) {
      return err.status === 429
        ? jsonError(503, "football-data.org rate limit reached. Try again in a minute.", { "Retry-After": "60" })
        : jsonError(502, "Could not fetch official results right now. Try again later or settle manually.");
    }
    if (isSchemaMissingError(err)) {
      return jsonError(503, "Database schema is out of date. Run db/schema.sql against your database.");
    }
    return jsonError(500, "Automatic settlement failed.");
  }
}
