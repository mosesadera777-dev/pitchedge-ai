import { NextResponse } from "next/server";
import { getDb, isDatabaseConfigured, isSchemaMissingError } from "@/src/lib/db";
import { cdnCacheHeaders } from "@/src/lib/http";
import { jsonError } from "@/src/lib/security";
import { summarizeArchive, type RecentSlipsResponse } from "@/src/lib/settlement";
import { getRecentSlips, type Sql } from "@/src/lib/settlement-service";
import { getSharedCache } from "@/src/lib/shared-cache";

const CACHE_KEY = "slips:archive:v1";
const TTL_SECONDS = 120;

/**
 * Public: recently archived Daily and Weekly slips with graded legs. Served from the
 * shared cache, so the database (and, for due grading, football-data.org) is touched at
 * most once per {@link TTL_SECONDS} per cache scope however many visitors read it.
 */
export async function GET() {
  if (!isDatabaseConfigured()) {
    const empty: RecentSlipsResponse = {
      configured: false,
      generatedAt: new Date().toISOString(),
      slips: [],
      summary: { daily: summarizeArchive([]), weekly: summarizeArchive([]) },
    };
    return NextResponse.json(empty, { headers: cdnCacheHeaders(300, 3600) });
  }
  try {
    const { value } = await getSharedCache().getOrLoad(
      CACHE_KEY,
      { ttlSeconds: TTL_SECONDS, staleSeconds: 3600 },
      () => getRecentSlips({ sql: getDb() as unknown as Sql })
    );
    return NextResponse.json(value, { headers: cdnCacheHeaders(TTL_SECONDS, 600) });
  } catch (err) {
    console.error("[slips-archive] load failed:", err);
    if (isSchemaMissingError(err)) {
      return jsonError(503, "Slip archive is not set up yet. Run db/schema.sql against your database.");
    }
    return jsonError(500, "Failed to load the slip archive.");
  }
}
