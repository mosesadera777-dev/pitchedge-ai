import { NextResponse } from "next/server";
import { MODEL_VERSION } from "@/src/lib/prediction";
import { getTelegramConfig } from "@/src/lib/telegram";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      timestamp: new Date().toISOString(),
      modelVersion: MODEL_VERSION,
      services: {
        footballData: Boolean(process.env.FOOTBALL_DATA_API_KEY?.trim()),
        database: Boolean(process.env.DATABASE_URL?.trim()),
        apiFootball: Boolean(process.env.API_FOOTBALL_KEY?.trim()),
        oddsApi: Boolean(process.env.THE_ODDS_API_KEY?.trim()),
        turnstile: Boolean(process.env.TURNSTILE_SITE_KEY?.trim() && process.env.TURNSTILE_SECRET_KEY?.trim()),
        sentry: Boolean(process.env.SENTRY_DSN?.trim()),
        // Valid values, not just present ones.
        telegram: getTelegramConfig() !== null,
        webAnalytics: Boolean(process.env.CF_WEB_ANALYTICS_TOKEN?.trim()),
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
