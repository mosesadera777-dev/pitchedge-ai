import "server-only";
import { getDemoMatches } from "./demo-data";
import { findClubElo, getClubEloFixtures, type ClubEloFixture } from "./clubelo";
import { getSharedCache } from "./shared-cache";
import {
  FootballDataError,
  fetchFixtures,
  getFootballDataKey,
  mapStatus,
  type RawFixture,
} from "./football-data";
import { fixtureForecast, type LeagueModel } from "./forecast";
import { TABLE_COMPETITION_CODES } from "./leagues";
import { restBefore } from "./match-context";
import type { ModelDecision } from "./model-evaluation";
import { MIN_WEIGHTED_GAMES, getEnrichedResults, getLeagueModel, getLeagueResults, getModelDecision, getStoredLeagueModels } from "./model-service";
import { predictFromScoreline, predictMatch, strengthFromStanding } from "./prediction";
import { getCompetitionTables } from "./standings-service";
import type { FootballMatch, ForecastFeatures, MatchesResponse, TeamStrength } from "../types/football";
import type { SeasonResult } from "./football-data";

const FIXTURE_WINDOW_DAYS = 7;
const MAX_FIXTURES = 60;

/** Uncached season-results loads one /matches request may trigger (football-data.org: 10/min). */
const RESULTS_LOADS_PER_REQUEST = 2;

interface ModelContext {
  model: LeagueModel;
  decision: ModelDecision;
  results: SeasonResult[];
  /** Every fixture in the window (all competitions), for rest days. */
  schedule: Array<{ date: string; homeId?: number; awayId?: number }>;
}

/** Dixon-Coles (+ rest, Elo, calibration as adopted) when both teams have enough games in the fit. */
function scorelinePrediction(m: RawFixture, homeName: string, awayName: string, ctx: ModelContext | undefined, home?: TeamStrength, away?: TeamStrength) {
  const h = m.homeTeam?.id;
  const a = m.awayTeam?.id;
  if (!ctx || !h || !a) return null;
  const { fit } = ctx.model;
  if ((fit.weightedGames[h] ?? 0) < MIN_WEIGHTED_GAMES || (fit.weightedGames[a] ?? 0) < MIN_WEIGHTED_GAMES) return null;
  const rest = {
    home: restBefore(h, m.utcDate, ctx.results, ctx.schedule),
    away: restBefore(a, m.utcDate, ctx.results, ctx.schedule),
  };
  const f = fixtureForecast(ctx.model, ctx.decision, h, a, rest, { home: homeName, away: awayName });
  if (!f) return null;
  const features: ForecastFeatures = {
    probs: f.probs,
    homeRest: rest.home === null ? null : Number(rest.home.toFixed(2)),
    awayRest: rest.away === null ? null : Number(rest.away.toFixed(2)),
    eloDiff: Math.round(f.eloDiff),
    eloWeight: ctx.decision.elo.weight,
    xgWeight: ctx.decision.xg?.weight ?? 0,
    restAdjusted: f.restAdjusted,
    calibrated: Boolean(ctx.decision.calibration.adopted),
  };
  const prediction = predictFromScoreline(
    homeName,
    awayName,
    {
      ...f.scoreline,
      probs: f.probs,
      homeAttack: fit.attack[h],
      homeDefence: fit.defence[h],
      awayAttack: fit.attack[a],
      awayDefence: fit.defence[a],
      homeAdvantage: fit.homeAdvantage,
      calibrated: Boolean(ctx.decision.calibration.adopted),
      context: f.context,
    },
    home,
    away
  );
  return { ...prediction, features };
}

/** Attaches ClubElo's forecast as a second opinion (and to the logged features). */
function withClubElo(m: FootballMatch, fixtures: ClubEloFixture[]): FootballMatch {
  if (!fixtures.length || m.status === "finished") return m;
  const p = findClubElo(fixtures, {
    leagueCode: m.leagueCode,
    kickoff: m.kickoff,
    home: [m.homeTeamFull, m.homeTeam].filter((n): n is string => Boolean(n)),
    away: [m.awayTeamFull, m.awayTeam].filter((n): n is string => Boolean(n)),
  });
  if (!p) return m;
  const clubElo = { home: Number(p.home.toFixed(4)), draw: Number(p.draw.toFixed(4)), away: Number(p.away.toFixed(4)) };
  return { ...m, clubElo, ...(m.features ? { features: { ...m.features, clubElo } } : {}) };
}

function toMatch(m: RawFixture, strengths: Map<number, TeamStrength>, ctx?: ModelContext): FootballMatch {
  const homeName = m.homeTeam?.shortName || m.homeTeam?.name || "Home";
  const awayName = m.awayTeam?.shortName || m.awayTeam?.name || "Away";
  const home = m.homeTeam?.id ? strengths.get(m.homeTeam.id) : undefined;
  const away = m.awayTeam?.id ? strengths.get(m.awayTeam.id) : undefined;
  const prediction =
    scorelinePrediction(m, homeName, awayName, ctx, home, away) ?? { ...predictMatch(homeName, awayName, home, away), model: "ratings" as const };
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
    const res = await getSharedCache().getOrLoad(LIVE_MATCHES_KEY, { ttlSeconds: LIVE_TTL_SECONDS, staleSeconds: LIVE_STALE_SECONDS }, loadLiveMatches);
    if (res.state !== "stale") return res.value;
    const minutes = Math.max(1, Math.round((Date.now() - res.storedAt) / 60_000));
    return { ...res.value, reason: `Live data is delayed; showing fixtures from ${minutes} min ago.` };
  } catch (err) {
    const reason =
      err instanceof FootballDataError ? err.message : "Live data provider unavailable.";
    console.error("[matches] live fetch failed:", err);
    return demoResponse("demo-fallback", `${reason.replace(/\.?$/, ".")} Showing demo data instead.`);
  }
}

/** Shared across instances, so every caller (matches, slips, players, jackpots, bot) reuses one fetch. */
const LIVE_MATCHES_KEY = "matches:live:v1";
const LIVE_TTL_SECONDS = 4 * 60;
/** On an upstream failure (e.g. football-data.org's 10/min limit), serve the last live list for this long. */
const LIVE_STALE_SECONDS = 6 * 3600;

async function loadLiveMatches(): Promise<MatchesResponse> {
  {
    const fixtures = await fetchFixtures(FIXTURE_WINDOW_DAYS);
    // Started now so a slow ClubElo overlaps the tables/model work (never throws).
    const clubEloPending = getClubEloFixtures({ cache: getSharedCache() });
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

    // League models from cached season results; leagues not loaded yet use the ratings model.
    const budget = { remaining: RESULTS_LOADS_PER_REQUEST };
    const decision = await getModelDecision();
    const schedule = fixtures.map((f) => ({ date: f.utcDate, homeId: f.homeTeam?.id, awayId: f.awayTeam?.id }));
    const contexts = new Map<string, ModelContext>();
    // Fits made by the daily job when available; otherwise fitted here (memoised per instance).
    const stored = await getStoredLeagueModels();
    for (const code of codes) {
      const results = await getLeagueResults(code, budget);
      const fitted = stored?.[code]?.model ?? null;
      const enriched = results && !fitted ? await getEnrichedResults(code, results) : null;
      const model = fitted ?? (enriched ? getLeagueModel(code, enriched.results, new Date(), decision.xg?.weight ?? 0) : null);
      if (results && model) contexts.set(code, { model, decision, results, schedule });
    }

    const clubElo = await clubEloPending;
    const matches = fixtures
      .map((f) => withClubElo(toMatch(f, strengths, contexts.get(f.competition?.code ?? "")), clubElo))
      .sort((a, b) => a.kickoff.localeCompare(b.kickoff))
      .slice(0, MAX_FIXTURES);

    return {
      source: "live",
      reason: matches.length === 0 ? `No fixtures in the next ${FIXTURE_WINDOW_DAYS} days.` : undefined,
      generatedAt: new Date().toISOString(),
      activeProviders: ["football-data.org", ...(matches.some((m) => m.clubElo) ? ["ClubElo"] : [])],
      matches,
    };
  }
}
