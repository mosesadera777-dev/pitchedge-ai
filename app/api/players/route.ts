import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getPlayerProps } from "@/src/lib/props-service";

/** Public, read-only player prop projections for upcoming fixtures. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const data = await getPlayerProps({ forceDemo: searchParams.get("demo") === "1" });

  return NextResponse.json(data, {
    // Upstream stats are cached for 12 h server-side; the CDN absorbs repeat traffic on top.
    headers: data.source === "live" ? cdnCacheHeaders(900, 3600) : cdnCacheHeaders(120, 600),
  });
}
