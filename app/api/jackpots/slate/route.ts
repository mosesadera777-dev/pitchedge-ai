import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getSlate } from "@/src/lib/jackpot-service";
import { jsonError } from "@/src/lib/security";

const MIN_SLATE = 5;
const MAX_SLATE = 20;

/** Public: a weekend jackpot slate built from upcoming fixtures. `?size=13..17` (5–20 accepted). */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const raw = searchParams.get("size") ?? "13";
  const size = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
  if (!(size >= MIN_SLATE && size <= MAX_SLATE)) return jsonError(400, `size must be between ${MIN_SLATE} and ${MAX_SLATE}.`);

  const data = await getSlate(size, { forceDemo: searchParams.get("demo") === "1" });
  return NextResponse.json(data, {
    headers: data.source === "live" ? cdnCacheHeaders(600, 3600) : cdnCacheHeaders(60, 300),
  });
}
