/**
 * Per-fixture 1X2 model for the Jackpot Analyzer.
 *
 * Builds on the main match model (same rating curve) and adds what a single jackpot pick
 * needs: home-only / away-only records, recent form, head-to-head history and an explicit
 * data-quality score. Pure: the caller resolves team data from football-data.org or
 * API-Football and passes it in.
 */
import { HOME_ADVANTAGE, expectedTeamGoals, formPointsPerGame, probabilitiesFromDelta, teamRating } from "./prediction";
import type { StandingRow, TeamStrength } from "../types/football";

export type TeamDataProvider = "football-data.org" | "API-Football" | "demo";

/** A team's record in home-only or away-only games. */
export interface VenueSplit {
  played: number;
  won: number;
  draw: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
}

export interface TeamProfile {
  name: string;
  league: string;
  country?: string;
  provider: TeamDataProvider;
  overall: TeamStrength;
  /** Home-only record (used when this team is at home). */
  home?: VenueSplit;
  /** Away-only record (used when this team is away). */
  away?: VenueSplit;
}

/** Previous meetings, counted from the perspective of this fixture's home team. */
export interface HeadToHead {
  played: number;
  homeWins: number;
  draws: number;
  awayWins: number;
}

export interface Probs {
  home: number;
  draw: number;
  away: number;
}

export type Side = "home" | "draw" | "away" | "neutral";

/** One piece of evidence behind a pick, with the outcome it supports. */
export interface Evidence {
  favours: Side;
  text: string;
  /** Rough strength of the signal, 0–1, used to rank reasons. */
  weight: number;
}

export interface FixtureModel {
  probs: Probs;
  /** Expected goals per side (from scoring / conceding rates), when both teams have data. */
  expectedGoals?: { home: number; away: number };
  /** 1–100: statistical edge of the top outcome × quality of the data behind it. */
  confidence: number;
  evidence: Evidence[];
  dataQuality: "full" | "partial";
}

/** Below this many venue games the split is too noisy to use. */
export const MIN_VENUE_GAMES = 4;
/** Weight of the venue-specific rating when a split is usable. */
export const VENUE_WEIGHT = 0.35;
/** Minimum previous meetings before head-to-head is used, and its maximum weight. */
export const MIN_H2H_GAMES = 3;
export const MAX_H2H_WEIGHT = 0.15;
/** Ratings from different league tables aren't directly comparable: shrink the gap. */
export const CROSS_LEAGUE_SHRINK = 0.7;
/**
 * Weight of the goals-based (Poisson) 1X2 in the team model. The rating curve alone has a
 * near-constant draw rate; the scoreline model raises it for tight, low-scoring games and
 * lowers it for open ones, which is what draw-catching needs.
 */
export const POISSON_WEIGHT = 0.3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmt2 = (v: number) => v.toFixed(2);

export function venueFromStanding(row: StandingRow | undefined): VenueSplit | undefined {
  if (!row || row.playedGames <= 0) return undefined;
  return {
    played: row.playedGames,
    won: row.won,
    draw: row.draw,
    lost: row.lost,
    goalsFor: row.goalsFor,
    goalsAgainst: row.goalsAgainst,
  };
}

/** Rating from a venue split on the same scale as {@link teamRating}. */
export function venueRating(v: VenueSplit): number {
  const g = Math.max(1, v.played);
  return (v.won * 3 + v.draw) / g + 0.35 * ((v.goalsFor - v.goalsAgainst) / g);
}

const usable = (v: VenueSplit | undefined): v is VenueSplit => Boolean(v && v.played >= MIN_VENUE_GAMES);
const record = (v: VenueSplit) => `${v.won}W-${v.draw}D-${v.lost}L`;
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

/**
 * Home-advantage-adjusted rating gap. When both sides have usable venue splits, part of
 * the rating comes from them; those splits already contain home advantage, so the fixed
 * bonus is reduced by the same share to avoid counting it twice.
 */
export function ratingGap(home: TeamProfile, away: TeamProfile): { delta: number; venueUsed: boolean } {
  const homeVenue = home.home;
  const awayVenue = away.away;
  const venueUsed = usable(homeVenue) && usable(awayVenue);
  const h = venueUsed ? (1 - VENUE_WEIGHT) * teamRating(home.overall) + VENUE_WEIGHT * venueRating(homeVenue!) : teamRating(home.overall);
  const a = venueUsed ? (1 - VENUE_WEIGHT) * teamRating(away.overall) + VENUE_WEIGHT * venueRating(awayVenue!) : teamRating(away.overall);
  const advantage = venueUsed ? HOME_ADVANTAGE * (1 - VENUE_WEIGHT) : HOME_ADVANTAGE;
  let delta = h - a + advantage;
  if (home.league !== away.league) delta *= CROSS_LEAGUE_SHRINK;
  return { delta, venueUsed };
}

/** Blends in head-to-head results (Laplace-smoothed), weighted by how many meetings there were. */
export function applyHeadToHead(p: Probs, h2h: HeadToHead | undefined): Probs {
  if (!h2h || h2h.played < MIN_H2H_GAMES) return p;
  const w = Math.min(MAX_H2H_WEIGHT, h2h.played * 0.015);
  const n = h2h.played + 3;
  const emp = { home: (h2h.homeWins + 1) / n, draw: (h2h.draws + 1) / n, away: (h2h.awayWins + 1) / n };
  return {
    home: (1 - w) * p.home + w * emp.home,
    draw: (1 - w) * p.draw + w * emp.draw,
    away: (1 - w) * p.away + w * emp.away,
  };
}

/** Decisiveness of a split (same shape as the main model's confidence), before data quality. */
export function edgeScore(p: Probs): number {
  const s = [p.home, p.draw, p.away].map((v) => v * 100).sort((a, b) => b - a);
  return 35 + s[0] * 0.45 + (s[0] - s[1]) * 0.35;
}

function buildEvidence(home: TeamProfile, away: TeamProfile, venueUsed: boolean, h2h?: HeadToHead): Evidence[] {
  const ev: Evidence[] = [];
  const side = (diff: number, threshold: number): Side => (Math.abs(diff) < threshold ? "draw" : diff > 0 ? "home" : "away");
  const H = home.overall;
  const A = away.overall;

  const ppgDiff = H.ppg - A.ppg;
  ev.push({
    favours: side(ppgDiff, 0.2),
    text:
      home.league === away.league
        ? `Table: ${home.name} ${ordinal(H.position)} (${fmt2(H.ppg)} pts/game) vs ${away.name} ${ordinal(A.position)} (${fmt2(A.ppg)})`
        : `Season form: ${home.name} ${fmt2(H.ppg)} pts/game in ${home.league} vs ${away.name} ${fmt2(A.ppg)} in ${away.league}`,
    weight: clamp(Math.abs(ppgDiff) / 1.2, 0, 1),
  });

  if (venueUsed) {
    const hv = home.home!;
    const av = away.away!;
    const diff = venueRating(hv) - venueRating(av);
    ev.push({
      favours: side(diff, 0.35),
      text: `Venue split: ${home.name} ${record(hv)} at home vs ${away.name} ${record(av)} away`,
      weight: clamp(Math.abs(diff) / 1.5, 0, 1),
    });
  }

  const gdH = H.gfPerGame - H.gaPerGame;
  const gdA = A.gfPerGame - A.gaPerGame;
  ev.push({
    favours: side(gdH - gdA, 0.3),
    text: `Goals per game: ${home.name} ${fmt2(H.gfPerGame)} scored / ${fmt2(H.gaPerGame)} conceded vs ${away.name} ${fmt2(A.gfPerGame)} / ${fmt2(A.gaPerGame)}`,
    weight: clamp(Math.abs(gdH - gdA) / 1.5, 0, 1),
  });

  const fh = formPointsPerGame(H.form);
  const fa = formPointsPerGame(A.form);
  if (fh !== null && fa !== null) {
    ev.push({
      favours: side(fh - fa, 0.5),
      text: `Last ${Math.min(H.form.length, A.form.length)} games: ${home.name} ${H.form.join("")} vs ${away.name} ${A.form.join("")}`,
      weight: clamp(Math.abs(fh - fa) / 2, 0, 1),
    });
  }

  if (h2h && h2h.played >= MIN_H2H_GAMES) {
    const top = Math.max(h2h.homeWins, h2h.draws, h2h.awayWins);
    const favours: Side = top === h2h.draws ? "draw" : top === h2h.homeWins ? "home" : "away";
    ev.push({
      favours,
      text: `Head-to-head (last ${h2h.played}): ${home.name} ${h2h.homeWins} wins, ${h2h.draws} draws, ${away.name} ${h2h.awayWins} wins`,
      weight: clamp(top / h2h.played - 0.33, 0, 1) * 0.8,
    });
  }

  ev.push({ favours: "home", text: `${home.name} at home: the model adds a home-advantage bonus`, weight: 0.15 });
  if (home.league !== away.league) {
    ev.push({ favours: "neutral", text: `Teams from different leagues (${home.league} / ${away.league}) — ratings are less comparable`, weight: 0 });
  }
  return ev;
}

/** P(goals = k) for a Poisson mean. */
function poisson(lambda: number, k: number): number {
  let p = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) p *= lambda / i;
  return p;
}

/** 1X2 from independent Poisson scorelines (0–10 goals each side), normalised. */
export function poisson1x2(homeGoals: number, awayGoals: number): Probs {
  let home = 0;
  let draw = 0;
  let away = 0;
  for (let h = 0; h <= 10; h++) {
    const ph = poisson(homeGoals, h);
    for (let a = 0; a <= 10; a++) {
      const p = ph * poisson(awayGoals, a);
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
    }
  }
  const sum = home + draw + away;
  return { home: home / sum, draw: draw / sum, away: away / sum };
}

/** Full-data model: both teams resolved. */
export function fixtureModel(home: TeamProfile, away: TeamProfile, h2h?: HeadToHead): FixtureModel {
  const { delta, venueUsed } = ratingGap(home, away);
  const xg = expectedTeamGoals(home.overall, away.overall);
  const rating = probabilitiesFromDelta(delta);
  const goals = poisson1x2(xg.home, xg.away);
  const mixed = {
    home: (1 - POISSON_WEIGHT) * rating.home + POISSON_WEIGHT * goals.home,
    draw: (1 - POISSON_WEIGHT) * rating.draw + POISSON_WEIGHT * goals.draw,
    away: (1 - POISSON_WEIGHT) * rating.away + POISSON_WEIGHT * goals.away,
  };
  const probs = applyHeadToHead(mixed, h2h);

  let confidence = edgeScore(probs);
  const sample = Math.min(home.overall.played, away.overall.played);
  if (sample < 5) confidence *= 0.75;
  else if (sample < 10) confidence *= 0.9;
  if (!venueUsed) confidence -= 4;
  if (home.overall.form.length === 0 || away.overall.form.length === 0) confidence -= 3;
  if (h2h && h2h.played >= MIN_H2H_GAMES) confidence += 2;
  if (home.league !== away.league) confidence *= 0.75;

  const evidence = buildEvidence(home, away, venueUsed, h2h);
  const total = xg.home + xg.away;
  if (total <= 2.4) {
    evidence.push({
      favours: "draw",
      text: `Low-scoring profile: about ${total.toFixed(1)} goals expected (${home.name} ${xg.home.toFixed(1)}, ${away.name} ${xg.away.toFixed(1)})`,
      weight: clamp((2.6 - total) / 1.2, 0.1, 0.8),
    });
  }

  return {
    probs,
    expectedGoals: { home: Number(xg.home.toFixed(2)), away: Number(xg.away.toFixed(2)) },
    confidence: Math.round(clamp(confidence, 1, 100)),
    evidence,
    dataQuality: "full",
  };
}

/** League-average opponent, used when only one side could be found. */
export const AVERAGE_TEAM: TeamStrength = { position: 0, played: 0, ppg: 1.37, gfPerGame: 1.35, gaPerGame: 1.35, form: [] };

/**
 * Only one team resolved: rate it against a league-average opponent from its own league.
 * Better than a flat prior, but clearly lower confidence.
 */
export function partialModel(known: TeamProfile, knownSide: "home" | "away", unknownName: string): FixtureModel {
  const filler: TeamProfile = { name: unknownName, league: known.league, provider: known.provider, overall: AVERAGE_TEAM };
  const [home, away] = knownSide === "home" ? [known, filler] : [filler, known];
  const { delta } = ratingGap({ ...home, home: undefined, away: undefined }, { ...away, home: undefined, away: undefined });
  const probs = probabilitiesFromDelta(delta);
  const k = known.overall;
  return {
    probs,
    confidence: Math.round(clamp(edgeScore(probs) * 0.55, 1, 45)),
    evidence: [
      {
        favours: teamRating(k) > teamRating(AVERAGE_TEAM) + 0.2 ? knownSide : teamRating(k) < teamRating(AVERAGE_TEAM) - 0.2 ? (knownSide === "home" ? "away" : "home") : "draw",
        text: `${known.name}: ${ordinal(k.position)} in ${known.league}, ${fmt2(k.ppg)} pts/game${k.form.length ? `, form ${k.form.join("")}` : ""}`,
        weight: 0.6,
      },
      { favours: "neutral", text: `No data found for ${unknownName} — rated as an average ${known.league} side`, weight: 0 },
      { favours: "home", text: "Home-advantage bonus applied", weight: 0.15 },
    ],
    dataQuality: "partial",
  };
}
