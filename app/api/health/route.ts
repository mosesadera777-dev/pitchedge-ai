import { NextResponse } from "next/server";
import { MODEL_VERSION } from "@/src/lib/prediction";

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
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
