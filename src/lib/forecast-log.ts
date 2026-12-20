/**
 * Forward-test log: every live prediction is recorded before kickoff (the latest pre-kickoff
 * forecast wins), with the context the model used, then graded from the official 90-minute
 * score. Unlike the backtest, these are real out-of-sample predictions made in advance.
 *
 * The stored context (rest days, Elo, scoreline, model decision) is also the labelled
 * history later model layers need before they can be validated.
 */
import { outcomeOf, reliability, score, type Outcome, type Probs, type Scores } from "./model-evaluation";
import { MODEL_VERSION } from "./prediction";
import type { FootballMatch } from "../types/football";

export interface ForecastRow {
  matchId: string;
  kickoff: string;
  home: string;
  away: string;
  leagueCode: string;
  league: string;
  model: "dixon-coles" | "ratings";
  modelVersion: string;
  /** Probabilities (0–1, sum 1) as forecast. */
  probs: Probs;
  /** The published pick, e.g. "Arsenal win" or "Arsenal or draw". */
  pick: string;
  confidence: number;
  /** What the model used: scoreline, rest days, Elo, adopted decision. */
  context: Record<string, unknown>;
}

/** Probabilities must be positive and sum to 1 before scoring. */
export function normalized(p: Probs): Probs {
  const floor = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const h = floor(p.home);
  const d = floor(p.draw);
  const a = floor(p.away);
  const s = h + d + a;
  return s > 0 ? { home: h / s, draw: d / s, away: a / s } : { home: 1 / 3, draw: 1 / 3, away: 1 / 3 };
}

/** Rows to log: live, scheduled fixtures that haven't kicked off. */
export function rowsFromMatches(matches: FootballMatch[], now: Date): ForecastRow[] {
  return matches
    .filter((m) => /^fd-\d+$/.test(m.id) && m.status === "scheduled" && Date.parse(m.kickoff) > now.getTime())
    .map((m) => ({
      matchId: m.id,
      kickoff: m.kickoff,
      home: m.homeTeam,
      away: m.awayTeam,
      leagueCode: m.leagueCode,
      league: m.league,
      model: m.model ?? "ratings",
      modelVersion: MODEL_VERSION,
      probs: normalized(m.features?.probs ?? { home: m.homeProbability / 100, draw: m.drawProbability / 100, away: m.awayProbability / 100 }),
      pick: m.recommendedPick,
      confidence: m.confidence,
      context: {
        ...(m.features ? { features: { ...m.features, probs: undefined } } : {}),
        ...(m.scoreline ? { scoreline: { homeGoals: m.scoreline.homeGoals, awayGoals: m.scoreline.awayGoals, over25: m.scoreline.over25, btts: m.scoreline.btts } } : {}),
        dataQuality: m.dataQuality,
        category: m.category,
      },
    }));
}

/* ---------------- Track record ---------------- */

export interface GradedForecast {
  matchId: string;
  kickoff: string;
  home: string;
  away: string;
  leagueCode: string;
  league: string;
  model: string;
  modelVersion: string;
  probs: Probs;
  pick: string;
  homeGoals: number;
  awayGoals: number;
  /** ClubElo's pre-match probabilities, when they were logged with the forecast. */
  clubElo?: Probs;
}

export interface LiveTrackRecordGroup {
  key: string;
  label: string;
  scores: Scores;
}

export interface LiveTrackRecord {
  configured: boolean;
  /** Set when the log can't be read (e.g. schema not applied). */
  reason?: string;
  generatedAt: string;
  /** Logged forecasts still waiting for a result. */
  pending: number;
  /** Graded forecasts in the window. */
  graded: number;
  since: string | null;
  overall: Scores | null;
  /** Same matches scored with the long-run 45/27/28 home/draw/away split, for comparison. */
  baseRate: Scores | null;
  /**
   * Head-to-head with ClubElo on the graded matches where its forecast was logged too
   * (both scored on exactly the same matches). Null until there are enough of them.
   */
  clubElo: { model: Scores; clubElo: Scores } | null;
  byLeague: LiveTrackRecordGroup[];
  byModel: LiveTrackRecordGroup[];
  reliability: ReturnType<typeof reliability>;
  recent: Array<{
    matchId: string;
    kickoff: string;
    label: string;
    league: string;
    probs: Probs;
    favourite: Outcome;
    score: string;
    outcome: Outcome;
    hit: boolean;
  }>;
}

/** Long-run European top-flight split, the naive benchmark. */
export const LONG_RUN_BASE: Probs = { home: 0.45, draw: 0.27, away: 0.28 };
/** Groups smaller than this aren't shown separately (too noisy). */
export const MIN_GROUP = 20;

const favouriteOf = (p: Probs): Outcome => (p.home >= p.draw && p.home >= p.away ? "home" : p.away >= p.draw ? "away" : "draw");

export function emptyLiveTrackRecord(configured: boolean, reason?: string): LiveTrackRecord {
  return { configured, reason, generatedAt: new Date().toISOString(), pending: 0, graded: 0, since: null, overall: null, baseRate: null, clubElo: null, byLeague: [], byModel: [], reliability: [], recent: [] };
}

function validProbs(p: Probs): boolean {
  return [p.home, p.draw, p.away].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0) && p.home + p.draw + p.away > 0.5;
}

export function buildLiveTrackRecord(rows: GradedForecast[], pending: number, now: Date): LiveTrackRecord {
  const scored = rows.map((r) => ({ r, p: normalized(r.probs), outcome: outcomeOf({ homeGoals: r.homeGoals, awayGoals: r.awayGoals }) }));
  if (scored.length === 0) return { ...emptyLiveTrackRecord(true), pending, generatedAt: now.toISOString() };
  const group = (keyOf: (r: GradedForecast) => string, labelOf: (r: GradedForecast) => string): LiveTrackRecordGroup[] => {
    const m = new Map<string, typeof scored>();
    for (const s of scored) m.set(keyOf(s.r), [...(m.get(keyOf(s.r)) ?? []), s]);
    return [...m.entries()]
      .filter(([, v]) => v.length >= MIN_GROUP)
      .map(([key, v]) => ({ key, label: labelOf(v[0].r), scores: score(v.map(({ p, outcome }) => ({ p, outcome }))) }))
      .sort((a, b) => b.scores.n - a.scores.n);
  };
  const byDate = [...scored].sort((a, b) => b.r.kickoff.localeCompare(a.r.kickoff));
  const withElo = scored.filter((s) => s.r.clubElo && validProbs(s.r.clubElo));
  return {
    configured: true,
    generatedAt: now.toISOString(),
    pending,
    graded: scored.length,
    since: byDate[byDate.length - 1].r.kickoff,
    overall: score(scored.map(({ p, outcome }) => ({ p, outcome }))),
    baseRate: score(scored.map(({ outcome }) => ({ p: LONG_RUN_BASE, outcome }))),
    clubElo:
      withElo.length >= MIN_GROUP
        ? {
            model: score(withElo.map(({ p, outcome }) => ({ p, outcome }))),
            clubElo: score(withElo.map(({ r, outcome }) => ({ p: normalized(r.clubElo!), outcome }))),
          }
        : null,
    byLeague: group((r) => r.leagueCode, (r) => r.league),
    byModel: group((r) => `${r.model} ${r.modelVersion}`, (r) => `${r.model === "dixon-coles" ? "Dixon-Coles" : "Ratings"} v${r.modelVersion}`),
    reliability: reliability(scored.map(({ p, outcome }) => ({ p, outcome }))),
    recent: byDate.slice(0, 20).map(({ r, p, outcome }) => ({
      matchId: r.matchId,
      kickoff: r.kickoff,
      label: `${r.home} vs ${r.away}`,
      league: r.league,
      probs: p,
      favourite: favouriteOf(p),
      score: `${r.homeGoals}-${r.awayGoals}`,
      outcome,
      hit: favouriteOf(p) === outcome,
    })),
  };
}
