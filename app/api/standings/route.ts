import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const league = searchParams.get("league") || "PL";
  const fdKey = process.env.FOOTBALL_DATA_API_KEY;

  if (!fdKey) {
    return NextResponse.json({ standings: [], source: "demo" });
  }

  try {
    const host = "api.football-data.org";
    const res = await fetch(`https://${host}/v4/competitions/${league}/standings`, {
      headers: { "X-Auth-Token": fdKey },
      next: { revalidate: 3600 },
    });

    if (!res.ok) {
      return NextResponse.json({ standings: [], error: "League unavailable" });
    }

    const data = await res.json();
    const table = data.standings?.[0]?.table || [];

    return NextResponse.json({
      source: "live",
      competition: data.competition?.name || league,
      standings: table,
    });
  } catch {
    return NextResponse.json({ standings: [], error: "Failed to fetch standings" });
  }
}
