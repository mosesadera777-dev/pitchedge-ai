import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    services: {
      footballData: Boolean(process.env.FOOTBALL_DATA_API_KEY),
      bigBallsData: Boolean(process.env.BIGBALLSDATA_API_KEY),
      apiFootball: Boolean(process.env.API_FOOTBALL_KEY),
      neonDatabase: Boolean(process.env.DATABASE_URL),
    },
  });
}
