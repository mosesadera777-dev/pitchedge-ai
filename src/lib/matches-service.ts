import "server-only";
import { getDemoMatches } from "./demo-data";
import {
  FootballDataError,
  fetchFixtures,
  getFootballDataKey,
  mapStatus,
  type RawFixture,
} from "./football-data";
import { TABLE_COMPETITION_CODES } from "./leagues";
import { predictMatch, strengthFromStanding } from "./prediction";
import { getCompetitionTables } from "./standings-service";
import type { FootballMatch, MatchesResponse, TeamStrength } from "../types/football";

const FIXTURE_WINDOW_DAYS = 7;
const MAX_FIXTURES = 60;

function toMatch(m: RawFixture, strengths: Map<number, TeamStrength>): FootballMatch {
  const homeName = m.homeTeam?.shortName || m.homeTeam?.name || "Home";
  const awayName = m.awayTeam?.shortName || m.awayTeam?.name || "Away";
  const home = m.homeTeam?.id ? strengths.get(m.homeTeam.id) : undefined;
  const away = m.awayTeam?.id ? strengths.get(m.awayTeam.id) : undefined;
  const prediction = predictMatch(homeName, awayName, home, away);
  const status = mapStatus(m.status);
  const referee = m.referees?.find((r) => r.type === "REFEREE") ?? m.referees?.[0];

  return {
    id: `fd-${m.id}`,
    homeTeam: homeName,
    awayTeam: awayName,
    homeTeamFull: m.homeTeam?.name || undefined,
    awayTeamFull: m.awayTeam?.name || undefined,
    homeCode: m.homeTeam?.tla || homeName.slice(0, 3).toUpperCase(),
    awayCode: m.awayTeam?.tla || awayName.slice(0, 3).toUpperCase(),
    league: m.competition?.name || "Other",
    leagueCode: m.competition?.code || "OTHER",
    kickoff: m.utcDate,
    status,
    score:
      status === "live" || status === "finished"
        ? { home: m.score?.fullTime?.home ?? null, away: m.score?.fullTime?.away ?? null }
        : undefined,
    ...prediction,
    homeStrength: home,
    awayStrength: away,
    refereeName: referee?.name || "TBA",
    refereeAvgCards: null,
    tacticalEdge:
      home && away
        ? `Table: #${home.position} (${home.ppg.toFixed(2)} PPG) vs #${away.position} (${away.ppg.toFixed(2)} PPG).`
        : "One or both teams have no current domestic table — prediction uses league-average priors.",
  };
}

function demoResponse(source: "demo" | "demo-fallback", reason?: string): MatchesResponse {
  return {
    source,
    reason,
    generatedAt: new Date().toISOString(),
    activeProviders: ["PitchEdge demo dataset"],
    matches: getDemoMatches(),
  };
}

export async function getMatches(options: { forceDemo?: boolean } = {}): Promise<MatchesResponse> {
  if (options.forceDemo) return demoResponse("demo", "Demo mode selected.");
  if (!getFootballDataKey()) {
    return demoResponse("demo", "FOOTBALL_DATA_API_KEY is not configured.");
  }

  try {
    const fixtures = await fetchFixtures(FIXTURE_WINDOW_DAYS);
    // Load the table of every competition that has fixtures this week (Eredivisie,
    // Primeira Liga, Championship… as well as the top five), not just the five
    // standings tabs — otherwise those fixtures fall back to league-average priors.
    const codes = [
      ...new Set(fixtures.map((f) => f.competition?.code).filter((c): c is string => Boolean(c && TABLE_COMPETITION_CODES.has(c)))),
    ];
    // A single failing table must not take down the fixture list.
    const tables = await Promise.all(codes.map((code) => getCompetitionTables(code)));

    const strengths = new Map<number, TeamStrength>();
    for (const t of tables) {
      for (const row of t?.table ?? []) strengths.set(row.team.id, strengthFromStanding(row));
    }

    const matches = fixtures
      .map((f) => toMatch(f, strengths))
      .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
      .slice(0, MAX_FIXTURES);

    return {
      source: "live",
      reason: matches.length === 0 ? `No fixtures in the next ${FIXTURE_WINDOW_DAYS} days.` : undefined,
      generatedAt: new Date().toISOString(),
      activeProviders: ["football-data.org"],
      matches,
    };
  } catch (err) {
    const reason =
      err instanceof FootballDataError ? err.message : "Live data provider unavailable.";
    console.error("[matches] live fetch failed:", err);
    return demoResponse("demo-fallback", `${reason.replace(/\.?$/, ".")} Showing demo data instead.`);
  }
}
