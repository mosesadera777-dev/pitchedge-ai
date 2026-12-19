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
import { edgeScore, fixtureModel, partialModel, type FixtureModel, type HeadToHead } from "./jackpot-model";
import { LEAGUES, TABLE_COMPETITIONS } from "./leagues";
import { getOddsApiClient, loadLiveOdds, type LeagueHint, type LiveOddsMatch } from "./live-odds-service";
import type { OddsApiClient } from "./odds-api";
import { getMatches } from "./matches-service";
import type { TeamNewsLoader } from "./team-news";
import { JACKPOT_NEWS_MAX_CALLS, NEWS_HORIZON_MS, newsLoader } from "./team-news-service";
import { teamNamesMatch } from "./player-props";
import { getSharedCache } from "./shared-cache";
import { utcDateKey } from "./slips";
import { getCompetitionTables } from "./standings-service";
import {
  createTeamResolver,
  getJackpotApiClient,
  seasonsFor,
  type LoadedTable,
  type LookupResult,
  type ResolvedTeam,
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
  /** The Odds API client; null disables live odds (default: from THE_ODDS_API_KEY in live mode). */
  odds?: OddsApiClient | null;
  /** Team-news loader; null disables it (default: API-Football in live mode). */
  news?: TeamNewsLoader | null;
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

/** No team data and no odds: uniform, i.e. explicitly unpriced (never shown as a forecast). */
const UNPRICED: Probs = { home: 1 / 3, draw: 1 / 3, away: 1 / 3 };

/** Market weight in the blend: live consensus of 3+ books is sharper than one pasted price. */
function marketWeight(source: "live" | "user", bookmakers: number): number {
  return source === "live" && bookmakers >= 3 ? 0.6 : 0.5;
}

function leagueHints(match: FootballMatch | undefined, ...teams: Array<LookupResult | null>): LeagueHint[] {
  const hints: LeagueHint[] = [];
  if (match) hints.push({ code: match.leagueCode, name: match.league });
  for (const t of teams) {
    if (!t?.team) continue;
    const p = t.team.profile;
    const code = TABLE_COMPETITIONS.find((l) => l.name === p.league && l.country === p.country)?.code;
    hints.push({ code, name: p.league, country: p.country });
  }
  return hints;
}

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

  // Pass 1: football-data.org tables only (free, no upstream calls).
  const found = (team: ResolvedTeam | null): LookupResult | null => (team ? { team } : null);
  const local = req.fixtures.map((f) => ({
    home: found(resolver.fromTables(f.home)),
    away: found(resolver.fromTables(f.away)),
    match: findMatch(matches.matches, f.home, f.away),
  }));

  // Pass 2: live 1X2 odds from The Odds API for fixtures without pasted odds (never in demo
  // mode), located from the fixture list, the teams' tables, or a lower-division search.
  const oddsClient = deps.odds !== undefined ? deps.odds : matches.source === "live" ? getOddsApiClient() : null;
  const needOdds = req.fixtures.map((f, i) => (f.odds ? null : i)).filter((i): i is number => i !== null);
  const liveOdds =
    matches.source === "live" || deps.odds
      ? await loadLiveOdds(
          needOdds.map((i) => ({
            home: req.fixtures[i].home,
            away: req.fixtures[i].away,
            leagues: leagueHints(local[i].match, local[i].home, local[i].away),
          })),
          oddsClient,
          now
        )
      : null;
  const liveFor: Array<LiveOddsMatch | null> = req.fixtures.map(() => null);
  needOdds.forEach((fixtureIndex, j) => (liveFor[fixtureIndex] = liveOdds?.matches[j] ?? null));

  // Pass 3: API-Football for teams the tables don't have. API-Football's free plan allows
  // 10 requests/minute, so legs with no market price are looked up first and may wait
  // (briefly) for a slot; legs the bookmakers already price only use slots that are free
  // right now. Nothing is sent that would hit the per-minute limit.
  const resolved: Array<{ home: LookupResult; away: LookupResult; match?: FootballMatch }> = local.map((l) => ({
    home: l.home ?? { team: null, gap: "" },
    away: l.away ?? { team: null, gap: "" },
    match: l.match,
  }));
  const priced = (i: number) => Boolean(req.fixtures[i].odds || liveFor[i]);
  const order = [...req.fixtures.keys()].sort((a, b) => Number(priced(a)) - Number(priced(b)) || a - b);
  for (const i of order) {
    const f = req.fixtures[i];
    const opts = { wait: !priced(i) };
    if (!local[i].home) resolved[i].home = await resolver.resolve(f.home, local[i].away?.team?.profile.country ?? null, opts);
    if (!local[i].away) resolved[i].away = await resolver.resolve(f.away, resolved[i].home.team?.profile.country ?? null, opts);
  }

  // Pass 4: head-to-head where both sides have API-Football ids, using spare slots only.
  const h2h: Array<HeadToHead | null> = [];
  for (const { home, away } of resolved) {
    const h = home.team?.apiFootballId;
    const a = away.team?.apiFootballId;
    h2h.push(h && a ? await resolver.headToHead(h, a) : null);
  }

  const gaps: string[] = [];
  const legs: JackpotLegInput[] = req.fixtures.map((f, i) => {
    const { home, away, match } = resolved[i];
    const live = liveFor[i];
    const userMarket = f.odds ? impliedFromOdds(f.odds) ?? undefined : undefined;
    const market = userMarket ?? live?.probs;
    const marketSource: "live" | "user" | undefined = userMarket ? "user" : live ? "live" : undefined;
    const marketOdds = userMarket && f.odds ? { home: f.odds[0], draw: f.odds[1], away: f.odds[2] } : live?.averageOdds;
    const bookmakers = marketSource === "live" ? live!.bookmakers : undefined;
    const dataGaps = [home, away].flatMap((r) => (r.team ? [] : [r.gap]));
    gaps.push(...dataGaps);
    const dataSources = [...new Set([home, away].flatMap((r) => (r.team ? [r.team.source] : [])))];
    const meetings = h2h[i];
    if (meetings) dataSources.push(`head-to-head: last ${meetings.played} meetings (API-Football)`);
    if (marketSource === "user") dataSources.push("your bookmaker odds");
    if (marketSource === "live") {
      dataSources.push(`The Odds API: live 1X2 from ${live!.bookmakers} bookmaker${live!.bookmakers === 1 ? "" : "s"} (${live!.sportTitle}${live!.stale ? ", cached" : ""})`);
    }

    let model: FixtureModel | null = null;
    if (home.team && away.team) model = fixtureModel(home.team.profile, away.team.profile, meetings ?? undefined);
    else if (home.team) model = partialModel(home.team.profile, "home", f.away);
    else if (away.team) model = partialModel(away.team.profile, "away", f.home);
    else if (match && match.dataQuality === "full") {
      // Matched a live fixture whose tables the model already had.
      model = { probs: pct(match), confidence: match.confidence, evidence: [], dataQuality: "full" };
    }

    const league =
      match?.league ??
      (home.team && away.team && home.team.profile.league === away.team.profile.league ? home.team.profile.league : home.team?.profile.league ?? away.team?.profile.league) ??
      live?.sportTitle;
    const base = {
      home: f.home,
      away: f.away,
      league,
      kickoff: match?.kickoff ?? live?.commenceTime,
      dataSources,
      dataGaps,
      ...(market ? { marketProbs: market, marketOdds, marketSource, bookmakers } : {}),
      ...(marketSource === "live" && live?.movement ? { marketMove: live.movement } : {}),
      ...(model?.expectedGoals ? { expectedGoals: model.expectedGoals } : {}),
    };

    if (model && market) {
      const w = marketWeight(marketSource!, bookmakers ?? 1);
      const agree = rankOutcomes(model.probs)[0] === rankOutcomes(market)[0];
      return {
        ...base,
        probs: {
          home: (1 - w) * model.probs.home + w * market.home,
          draw: (1 - w) * model.probs.draw + w * market.draw,
          away: (1 - w) * model.probs.away + w * market.away,
        },
        source: "blend",
        // Agreement between team data and the market raises confidence; disagreement lowers it.
        // A partial model (one team found) is lifted by the market, but stays below full data.
        confidence: Math.min(model.dataQuality === "full" ? 100 : 60, Math.max(model.confidence, model.dataQuality === "full" ? 0 : oddsConfidence(market) - 5) + (agree ? 5 : -5)),
        evidence: model.evidence,
      };
    }
    if (model) {
      return { ...base, probs: model.probs, source: model.dataQuality === "full" ? "model" : "partial", confidence: model.confidence, evidence: model.evidence };
    }
    if (market) return { ...base, probs: market, source: "odds", confidence: oddsConfidence(market) };
    return { ...base, probs: UNPRICED, source: "none", confidence: 1 };
  });

  // Pass 5: team news (injuries; lineups near kickoff) for legs kicking off within 3 days,
  // soonest first, within a small call cap that never waits for the per-minute window.
  // Information only: it is shown with the pick but never changes probabilities.
  const news = deps.news !== undefined ? deps.news : live ? newsLoader(JACKPOT_NEWS_MAX_CALLS, now) : null;
  let newsChecked = 0;
  if (news) {
    const soon = legs
      .map((l, i) => ({ i, t: l.kickoff ? Date.parse(l.kickoff) : NaN }))
      .filter(({ t }) => Number.isFinite(t) && t - now.getTime() <= NEWS_HORIZON_MS && t > now.getTime() - 2 * 3600_000)
      .sort((a, b) => a.t - b.t);
    for (const { i } of soon) {
      const r = await news.forMatch(legs[i].home, legs[i].away, legs[i].kickoff!);
      if (r.status === "ok") {
        legs[i] = { ...legs[i], news: r.news };
        newsChecked += 1;
      }
    }
  }

  const notes: string[] = [];
  const count = (s: ProbabilitySource) => legs.filter((l) => l.source === s).length;
  const full = count("model") + count("blend");
  notes.push(
    `${full}/${legs.length} legs priced from both teams' real data` +
      (count("partial") ? `, ${count("partial")} from one team's data` : "") +
      (count("odds") ? `, ${count("odds")} from odds only` : "") +
      (count("none") ? `, ${count("none")} with no data found` : "") +
      "."
  );
  const uniqueGaps = [...new Set(gaps)];
  if (uniqueGaps.length) notes.push(`Missing data: ${uniqueGaps.slice(0, 4).join("; ")}${uniqueGaps.length > 4 ? ` (+${uniqueGaps.length - 4} more)` : ""}.`);
  const deferred = resolver.deferredLookups?.() ?? 0;
  if (deferred) {
    notes.push(
      `${deferred} team lookup${deferred === 1 ? " was" : "s were"} deferred to stay within API-Football's 10 requests/minute free limit` +
        " (legs already priced by live odds are looked up last). Run the analysis again in a minute to add them from cache."
    );
  }
  const liveCount = legs.filter((l) => l.marketSource === "live").length;
  if (liveOdds && !liveOdds.unavailable && needOdds.length) {
    notes.push(`Live market odds (The Odds API) matched for ${liveCount}/${needOdds.length} leg${needOdds.length === 1 ? "" : "s"} without pasted odds.`);
  }
  if (liveOdds?.unavailable) notes.push(`Live odds off: ${liveOdds.unavailable}.`);
  if (liveOdds?.failures.length) notes.push(`Live odds gaps: ${liveOdds.failures.slice(0, 3).join("; ")}.`);
  if (count("none") > 0) {
    notes.push(`${count("none")} leg${count("none") === 1 ? " is" : "s are"} not priced (no team data or odds found). Add 1X2 odds after the team names (e.g. "Home vs Away 2.10 3.30 3.40") to price ${count("none") === 1 ? "it" : "them"}.`);
  }
  if (newsChecked) {
    notes.push(`Team news (API-Football injuries${legs.some((l) => l.news?.lineupsConfirmed) ? " and lineups" : ""}) checked for ${newsChecked} leg${newsChecked === 1 ? "" : "s"} kicking off within 3 days; it is shown for context and doesn't change the picks.`);
  }
  if (news && (news.deferred?.() ?? 0) > 0) {
    notes.push("Some team news was skipped to stay within API-Football's per-minute limit; run the analysis again in a minute to add it from cache.");
  }
  if (matches.source !== "live") notes.push("Demo mode: teams are matched against the demo tables only; no live lookups are made.");

  return {
    operator: req.operator,
    source: matches.source,
    analysis: analyzeJackpot(legs),
    notes,
  };
}
