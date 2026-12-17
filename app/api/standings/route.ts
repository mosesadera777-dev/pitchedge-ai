import { NextResponse } from "next/server";
import { getDemoStandings } from "@/src/lib/demo-data";
import { FootballDataError, fetchStandings, getFootballDataKey } from "@/src/lib/football-data";
import { cdnCacheHeaders } from "@/src/lib/http";
import { isLeagueCode, leagueName } from "@/src/lib/leagues";
import type { StandingsResponse } from "@/src/types/football";

const CACHE = cdnCacheHeaders(900, 3600);

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const league = (searchParams.get("league") || "PL").toUpperCase();

  if (!isLeagueCode(league)) {
    return NextResponse.json({ error: `Unsupported league "${league}".` }, { status: 400 });
  }

  const demo = (): StandingsResponse => ({
    source: "demo",
    league,
    competition: leagueName(league),
    standings: getDemoStandings(league),
  });

  if (!getFootballDataKey() || searchParams.get("demo") === "1") {
    return NextResponse.json(demo(), { headers: CACHE });
  }

  try {
    const { competition, table } = await fetchStandings(league);
    const body: StandingsResponse = { source: "live", league, competition, standings: table };
    return NextResponse.json(body, { headers: CACHE });
  } catch (err) {
    const status = err instanceof FootballDataError ? err.status : 502;
    const message = err instanceof FootballDataError ? err.message : "Failed to fetch standings";
    console.error(`[standings] ${league}:`, err);
    return NextResponse.json(
      { ...demo(), standings: [], error: message } satisfies StandingsResponse,
      { status: status >= 500 || status === 429 ? 502 : status, headers: { "Cache-Control": "no-store" } }
    );
  }
}
