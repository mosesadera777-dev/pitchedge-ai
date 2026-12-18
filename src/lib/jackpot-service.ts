import "server-only";
import { getDemoStandings } from "./demo-data";
import { getFootballDataKey } from "./football-data";
import {
  analyzeJackpot,
  impliedFromOdds,
  rankOutcomes,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type JackpotLegInput,
  type ProbabilitySource,
  type Probs,
} from "./jackpot";
import { edgeScore, fixtureModel, partialModel, type FixtureModel } from "./jackpot-model";
import { LEAGUES, TABLE_COMPETITIONS } from "./leagues";
import { getMatches } from "./matches-service";
import { teamNamesMatch } from "./player-props";
import { HOME_ADVANTAGE, probabilitiesFromDelta } from "./prediction";
import { getSharedCache } from "./shared-cache";
import { utcDateKey } from "./slips";
import { getCompetitionTables } from "./standings-service";
import {
  createTeamResolver,
  getJackpotApiClient,
  seasonsFor,
  type LoadedTable,
  type LookupResult,
  type TeamResolver,
} from "./team-data-service";
import type { DataSource, FootballMatch } from "../types/football";

/* ---------------- Slate ---------------- */

export interface SlateFixture {
  home: string;
  away: string;
  league: string;
  kickoff: string;
}

export interface SlateResponse {
  source: DataSource;
  reason?: string;
  key: string;
  windowLabel: string;
  fixtures: SlateFixture[];
}

/** Friday 00:00 UTC of the current (Fri–Mon) or next weekend. */
export function weekendStart(now: Date): Date {
  const day = now.getUTCDay(); // 0 Sun … 6 Sat
  const offset = day === 5 || day === 6 ? -(day - 5) : day === 0 ? -2 : day === 1 ? -3 : 5 - day;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
}

/**
 * Weekend jackpot slate: scheduled fixtures from Friday to Monday, topped up from the
 * rest of the next 7 days if the weekend is short, in kickoff order.
 */
export function buildSlate(matches: FootballMatch[], size: number, now: Date): { key: string; windowLabel: string; fixtures: SlateFixture[] } {
  const start = weekendStart(now);
  const end = new Date(start.getTime() + 4 * 86_400_000);
  const upcoming = matches
    .filter((m) => m.status === "scheduled" && new Date(m.kickoff).getTime() > now.getTime())
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id));
  const inWeekend = upcoming.filter((m) => {
    const t = new Date(m.kickoff).getTime();
    return t >= start.getTime() && t < end.getTime();
  });
  const rest = upcoming.filter((m) => !inWeekend.includes(m) && new Date(m.kickoff).getTime() <= now.getTime() + 7 * 86_400_000);
  const chosen = [...inWeekend, ...rest]
    .slice(0, size)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id));
  return {
    key: `${utcDateKey(start)}:${size}`,
    windowLabel: `Weekend of ${utcDateKey(start)}${rest.some((m) => chosen.includes(m)) ? " (topped up from the next 7 days)" : ""}`,
    fixtures: chosen.map((m) => ({ home: m.homeTeam, away: m.awayTeam, league: m.league, kickoff: m.kickoff })),
  };
}

export async function getSlate(size: number, options: { forceDemo?: boolean } = {}): Promise<SlateResponse> {
  const now = new Date();
  const matches = await getMatches({ forceDemo: options.forceDemo });
  const build = () => buildSlate(matches.matches, size, now);
  if (matches.source !== "live") return { source: matches.source, reason: matches.reason, ...build() };

  // Deterministic per weekend and size; refreshed every 6 h to pick up rescheduled games.
  const cache = getSharedCache();
  const key = `jackpot-slate:v1:${utcDateKey(weekendStart(now))}:${size}`;
  const hit = await cache.getOrLoad(key, { ttlSeconds: 6 * 3600, staleSeconds: 6 * 3600 }, async () => build());
  return { source: "live", ...hit.value };
}

/* ---------------- Analysis ---------------- */

export interface AnalyzeDeps {
  getMatches?: typeof getMatches;
  /** League tables to search before API-Football (default: live football-data.org or demo). */
  loadTables?: (live: boolean) => Promise<LoadedTable[]>;
  /** Override the resolver (tests). */
  resolver?: TeamResolver;
  now?: () => Date;
}

const pct = (p: { homeProbability: number; drawProbability: number; awayProbability: number }): Probs => ({
  home: p.homeProbability / 100,
  draw: p.drawProbability / 100,
  away: p.awayProbability / 100,
});

/** Confidence for odds-only legs: decisiveness of the market's split, capped lower than full-data legs. */
function oddsConfidence(p: Probs): number {
  return Math.round(Math.min(70, Math.max(5, edgeScore(p) * 0.85)));
}

function findMatch(matches: FootballMatch[], home: string, away: string): FootballMatch | undefined {
  const names = (m: FootballMatch, side: "home" | "away") =>
    side === "home" ? [m.homeTeam, m.homeTeamFull ?? ""] : [m.awayTeam, m.awayTeamFull ?? ""];
  return matches.find(
    (m) =>
      m.status === "scheduled" &&
      names(m, "home").some((n) => n && teamNamesMatch(n, home)) &&
      names(m, "away").some((n) => n && teamNamesMatch(n, away))
  );
}

/** Every football-data.org table (shared-cached), or the demo tables in demo mode. */
async function defaultTables(live: boolean): Promise<LoadedTable[]> {
  if (!live) {
    return LEAGUES.map((l) => ({
      code: l.code,
      name: l.name,
      country: l.country,
      tables: { competition: l.name, table: getDemoStandings(l.code), home: [], away: [] },
    }));
  }
  const loaded = await Promise.all(
    TABLE_COMPETITIONS.map(async (l) => {
      const tables = await getCompetitionTables(l.code);
      return tables ? { code: l.code, name: l.name, country: l.country, tables } : null;
    })
  );
  return loaded.filter((t): t is LoadedTable => t !== null);
}

/** Baseline with no data at all: home advantage is the only signal. */
const NO_DATA_PROBS = probabilitiesFromDelta(HOME_ADVANTAGE);

export async function analyzeRequest(req: AnalyzeRequest, deps: AnalyzeDeps = {}): Promise<AnalyzeResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const matches = await (deps.getMatches ?? getMatches)({ forceDemo: req.demo });
  const live = matches.source === "live" && Boolean(getFootballDataKey());
  const tables = await (deps.loadTables ?? defaultTables)(live);
  const resolver =
    deps.resolver ??
    createTeamResolver({
      tables,
      api: live ? getJackpotApiClient() : null,
      offlineReason: live ? undefined : "not in the demo tables (demo mode makes no live lookups)",
      cache: getSharedCache(),
      ...seasonsFor(now),
    });

  // Pass 1: resolve every team (football-data.org tables, then API-Football).
  const resolved: Array<{ home: LookupResult; away: LookupResult; match?: FootballMatch }> = [];
  for (const f of req.fixtures) {
    const home = await resolver.resolve(f.home);
    const away = await resolver.resolve(f.away, home.team?.profile.country ?? null);
    resolved.push({ home, away, match: findMatch(matches.matches, f.home, f.away) });
  }

  // Pass 2: head-to-head where both sides have API-Football ids, while budget remains.
  const h2h = await Promise.all(
    resolved.map(async ({ home, away }) => {
      const h = home.team?.apiFootballId;
      const a = away.team?.apiFootballId;
      return h && a ? resolver.headToHead(h, a) : null;
    })
  );

  const gaps: string[] = [];
  const legs: JackpotLegInput[] = req.fixtures.map((f, i) => {
    const { home, away, match } = resolved[i];
    const market = f.odds ? impliedFromOdds(f.odds) ?? undefined : undefined;
    const dataGaps = [home, away].flatMap((r) => (r.team ? [] : [r.gap]));
    gaps.push(...dataGaps);
    const dataSources = [...new Set([home, away].flatMap((r) => (r.team ? [r.team.source] : [])))];
    const meetings = h2h[i];
    if (meetings) dataSources.push(`head-to-head: last ${meetings.played} meetings (API-Football)`);
    if (market) dataSources.push("your bookmaker odds");

    let model: FixtureModel | null = null;
    if (home.team && away.team) model = fixtureModel(home.team.profile, away.team.profile, meetings ?? undefined);
    else if (home.team) model = partialModel(home.team.profile, "home", f.away);
    else if (away.team) model = partialModel(away.team.profile, "away", f.home);
    else if (match && match.dataQuality === "full") {
      // Matched a live fixture whose tables the model already had.
      model = { probs: pct(match), confidence: match.confidence, evidence: [], dataQuality: "full" };
    }

    const league = match?.league ?? (home.team && away.team && home.team.profile.league === away.team.profile.league ? home.team.profile.league : home.team?.profile.league ?? away.team?.profile.league);
    const base = { home: f.home, away: f.away, league, kickoff: match?.kickoff, dataSources, dataGaps };

    if (model && market) {
      return {
        ...base,
        probs: {
          home: (model.probs.home + market.home) / 2,
          draw: (model.probs.draw + market.draw) / 2,
          away: (model.probs.away + market.away) / 2,
        },
        source: "blend",
        // Agreement between the model and the market raises confidence a little.
        confidence: Math.min(100, model.confidence + (rankOutcomes(model.probs)[0] === rankOutcomes(market)[0] ? 5 : -5)),
        marketProbs: market,
        evidence: model.evidence,
      };
    }
    if (model) {
      return { ...base, probs: model.probs, source: model.dataQuality === "full" ? "model" : "partial", confidence: model.confidence, evidence: model.evidence };
    }
    if (market) return { ...base, probs: market, source: "odds", confidence: oddsConfidence(market), marketProbs: market };
    return { ...base, probs: NO_DATA_PROBS, source: "none", confidence: 5 };
  });

  const notes: string[] = [];
  const count = (s: ProbabilitySource) => legs.filter((l) => l.source === s).length;
  const full = count("model") + count("blend");
  notes.push(
    `${full}/${legs.length} legs priced from both teams' real data` +
      (count("partial") ? `, ${count("partial")} from one team's data` : "") +
      (count("odds") ? `, ${count("odds")} from your odds only` : "") +
      (count("none") ? `, ${count("none")} with no data found` : "") +
      "."
  );
  const uniqueGaps = [...new Set(gaps)];
  if (uniqueGaps.length) notes.push(`Missing data: ${uniqueGaps.slice(0, 4).join("; ")}${uniqueGaps.length > 4 ? ` (+${uniqueGaps.length - 4} more)` : ""}.`);
  if (count("none") + count("partial") > 0) {
    notes.push('Adding 1X2 odds after the team names (e.g. "Home vs Away 2.10 3.30 3.40") sharpens legs with missing data.');
  }
  if (matches.source !== "live") notes.push("Demo mode: teams are matched against the demo tables only; no live lookups are made.");

  return {
    operator: req.operator,
    source: matches.source,
    analysis: analyzeJackpot(legs),
    notes,
  };
}
