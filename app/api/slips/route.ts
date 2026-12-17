import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getSlips } from "@/src/lib/slips-service";

/** Public: the frozen Daily Top-5 and Safe Weekly slips. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const data = await getSlips({ forceDemo: searchParams.get("demo") === "1" });
  return NextResponse.json(data, {
    headers: data.source === "live" ? cdnCacheHeaders(600, 3600) : cdnCacheHeaders(60, 300),
  });
}
