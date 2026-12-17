import "server-only";
import { getDemoStandings } from "./demo-data";
import { fetchStandings, getFootballDataKey } from "./football-data";
import {
  analyzeJackpot,
  impliedFromOdds,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type JackpotLegInput,
  type Probs,
} from "./jackpot";
import { LEAGUES } from "./leagues";
import { getMatches } from "./matches-service";
import { teamNamesMatch } from "./player-props";
import { predictMatch, strengthFromStanding } from "./prediction";
import { getSharedCache } from "./shared-cache";
import { utcDateKey } from "./slips";
import type { DataSource, FootballMatch, StandingRow, TeamStrength } from "../types/football";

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


const pct = (p: { homeProbability: number; drawProbability: number; awayProbability: number }): Probs => ({
  home: p.homeProbability / 100,
  draw: p.drawProbability / 100,
  away: p.awayProbability / 100,
});

/** Confidence for odds-only legs: same shape as the model's decisiveness score. */
function oddsConfidence(p: Probs): number {
  const s = [p.home, p.draw, p.away].map((v) => v * 100).sort((a, b) => b - a);
  return Math.round(Math.min(90, Math.max(10, 35 + s[0] * 0.45 + (s[0] - s[1]) * 0.35)));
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

async function loadTables(live: boolean): Promise<Array<{ league: string; rows: StandingRow[] }>> {
  return Promise.all(
    LEAGUES.map(async (l) => ({
      league: l.name,
      rows: live ? await fetchStandings(l.code).then((r) => r.table).catch(() => []) : getDemoStandings(l.code),
    }))
  );
}

function findTeam(tables: Array<{ league: string; rows: StandingRow[] }>, name: string): { league: string; strength: TeamStrength } | null {
  for (const t of tables) {
    const row = t.rows.find((r) => teamNamesMatch(r.team.name, name) || teamNamesMatch(r.team.shortName, name));
    if (row) return { league: t.league, strength: strengthFromStanding(row) };
  }
  return null;
}

export async function analyzeRequest(req: AnalyzeRequest): Promise<AnalyzeResponse> {
  const matches = await getMatches({ forceDemo: req.demo });
  const live = matches.source === "live" && Boolean(getFootballDataKey());
  let tables: Array<{ league: string; rows: StandingRow[] }> | null = null;
  let priors = 0;

  const legs: JackpotLegInput[] = [];
  for (const f of req.fixtures) {
    const market = f.odds ? impliedFromOdds(f.odds) ?? undefined : undefined;
    let model: { probs: Probs; confidence: number; league?: string; kickoff?: string } | null = null;

    const m = findMatch(matches.matches, f.home, f.away);
    if (m) {
      model = { probs: pct(m), confidence: m.confidence, league: m.league, kickoff: m.kickoff };
    } else {
      tables ??= await loadTables(live);
      const h = findTeam(tables, f.home);
      const a = findTeam(tables, f.away);
      if (h && a) {
        const p = predictMatch(f.home, f.away, h.strength, a.strength);
        // Cross-league pairings are less reliable: ratings come from different tables.
        const confidence = h.league === a.league ? p.confidence : Math.round(p.confidence * 0.7);
        model = { probs: pct(p), confidence, league: h.league === a.league ? h.league : undefined };
      }
    }

    if (model && market) {
      const blended = {
        home: (model.probs.home + market.home) / 2,
        draw: (model.probs.draw + market.draw) / 2,
        away: (model.probs.away + market.away) / 2,
      };
      legs.push({ home: f.home, away: f.away, probs: blended, source: "blend", confidence: model.confidence, league: model.league, kickoff: model.kickoff, marketProbs: market });
    } else if (model) {
      legs.push({ home: f.home, away: f.away, probs: model.probs, source: "model", confidence: model.confidence, league: model.league, kickoff: model.kickoff });
    } else if (market) {
      legs.push({ home: f.home, away: f.away, probs: market, source: "odds", confidence: oddsConfidence(market), marketProbs: market });
    } else {
      priors++;
      const p = predictMatch(f.home, f.away);
      legs.push({ home: f.home, away: f.away, probs: pct(p), source: "prior", confidence: p.confidence });
    }
  }

  const notes: string[] = [];
  if (priors > 0) {
    notes.push(
      `${priors} fixture${priors === 1 ? "" : "s"} could not be matched to a supported league and ${priors === 1 ? "has" : "have"} no odds — league-average priors used. Add 1X2 odds after the team names (e.g. "Home vs Away 2.10 3.30 3.40") for a better read.`
    );
  }
  if (matches.source !== "live") notes.push("Fixture data is in demo mode, so model probabilities come from the demo dataset.");

  return {
    operator: req.operator,
    source: matches.source,
    analysis: analyzeJackpot(legs, { maxDoubles: req.maxDoubles, maxTriples: req.maxTriples }),
    notes,
  };
}
