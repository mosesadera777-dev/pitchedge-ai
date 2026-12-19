import { NextResponse, after } from "next/server";
import { logForecasts } from "@/src/lib/forecast-log-service";
import { cdnCacheHeaders } from "@/src/lib/http";
import { getMatches } from "@/src/lib/matches-service";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const data = await getMatches({ forceDemo: searchParams.get("demo") === "1" });

  // Forward test: record live pre-kickoff forecasts after the response is sent
  // (throttled to one write per 20 minutes; a no-op without DATABASE_URL).
  if (data.source === "live") {
    after(() =>
      logForecasts(data.matches).catch((err) => {
        console.error("[forecast-log] write failed:", err);
      })
    );
  }

  return NextResponse.json(data, {
    // Fixtures change slowly; let the CDN absorb traffic and protect the upstream rate limit.
    headers: data.source === "live" ? cdnCacheHeaders(300, 900) : cdnCacheHeaders(60, 300),
  });
}
