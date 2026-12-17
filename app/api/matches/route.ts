import { NextResponse } from "next/server";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getMatches } from "@/src/lib/matches-service";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const data = await getMatches({ forceDemo: searchParams.get("demo") === "1" });

  return NextResponse.json(data, {
    // Fixtures change slowly; let the CDN absorb traffic and protect the upstream rate limit.
    headers: data.source === "live" ? cdnCacheHeaders(300, 900) : cdnCacheHeaders(60, 300),
  });
}
