import { expectedTeamGoals } from "./prediction";
import type {
  FootballMatch,
  PlayerPosition,
  PlayerProjection,
  PlayerSeasonStats,
} from "../types/football";

/**
 * Player prop projections.
 *
 * Each player's season-to-date per-90 rates are shrunk toward a positional prior
 * (so a striker with one goal in 80 minutes isn't projected as a 1.1 goals/90 player),
 * scaled to expected minutes and to the team's expected goals in this fixture, and
 * converted to "at least one" probabilities with a Poisson model: P(X ≥ 1) = 1 − e^(−λ).
 */

/** League-average goals per team per match, used to scale for opponent strength. */
export const LEAGUE_AVG_TEAM_GOALS = 1.35;
/** League-average total cards per match, used to scale for the referee. */
export const LEAGUE_AVG_CARDS = 4.2;
/** Prior weight, in full matches (90 minutes each), of the positional baseline. */
const PRIOR_MATCHES = 4;
/** Probabilities are capped — a single match is never close to a certainty. */
const MAX_PROBABILITY = 0.8;

const POSITION_PRIORS: Record<PlayerPosition, { goals: number; assists: number; sot: number; cards: number }> = {
  Attacker: { goals: 0.32, assists: 0.13, sot: 0.95, cards: 0.1 },
  Midfielder: { goals: 0.12, assists: 0.13, sot: 0.42, cards: 0.18 },
  Defender: { goals: 0.04, assists: 0.06, sot: 0.15, cards: 0.2 },
  Goalkeeper: { goals: 0, assists: 0.005, sot: 0, cards: 0.04 },
};

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function normalizePosition(raw: string | null | undefined): PlayerPosition {
  const p = (raw ?? "").toLowerCase();
  if (p.startsWith("g")) return "Goalkeeper";
  if (p.startsWith("d")) return "Defender";
  if (p.startsWith("m")) return "Midfielder";
  return "Attacker";
}

/** Bayesian per-90 rate: (events + prior·k) / (90s played + k). */
export function shrunkPer90(events: number, minutes: number, prior: number, priorMatches = PRIOR_MATCHES): number {
  const nineties = Math.max(0, minutes) / 90;
  return (Math.max(0, events) + prior * priorMatches) / (nineties + priorMatches);
}

/** P(at least one event) for a Poisson rate λ. */
export function atLeastOne(lambda: number): number {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0;
  return 1 - Math.exp(-lambda);
}

/** Expected minutes from season usage: average minutes per appearance, discounted for rotation risk. */
export function expectedMinutes(stats: Pick<PlayerSeasonStats, "appearances" | "starts" | "minutes">): number {
  if (stats.appearances <= 0 || stats.minutes <= 0) return 0;
  const avg = Math.min(90, stats.minutes / stats.appearances);
  const startShare = stats.appearances > 0 ? clamp(stats.starts / stats.appearances, 0, 1) : 0;
  // Regular starters keep ~95% of their average; squad players are more likely to be benched.
  const availability = 0.8 + 0.15 * startShare;
  return Math.round(avg * availability);
}

export interface FixtureContext {
  /** The player's team's expected goals in this fixture. */
  teamExpectedGoals: number;
  /**
   * The team's season goals per game. A player's rates already reflect his own team's
   * attack, so fixtures are scaled relative to this (league average when unknown).
   */
  teamSeasonGoalsPerGame?: number | null;
  /** Referee's average cards per match, when known. */
  refereeAvgCards: number | null;
}

export interface ProjectionNumbers {
  expectedMinutes: number;
  anytimeGoal: number; // 0–1
  assist: number;
  card: number;
  shotsOnTargetExpected: number;
  shotOnTarget: number;
}

export function projectPlayer(stats: PlayerSeasonStats, ctx: FixtureContext): ProjectionNumbers {
  const prior = POSITION_PRIORS[stats.position];
  const mins = expectedMinutes(stats);
  const share = mins / 90;
  const baseline = ctx.teamSeasonGoalsPerGame && ctx.teamSeasonGoalsPerGame > 0 ? ctx.teamSeasonGoalsPerGame : LEAGUE_AVG_TEAM_GOALS;
  const attack = clamp(ctx.teamExpectedGoals / baseline, 0.6, 1.5);
  const referee =
    ctx.refereeAvgCards && ctx.refereeAvgCards > 0 ? clamp(ctx.refereeAvgCards / LEAGUE_AVG_CARDS, 0.7, 1.4) : 1;

  const goals90 = shrunkPer90(stats.goals, stats.minutes, prior.goals);
  const assists90 = shrunkPer90(stats.assists, stats.minutes, prior.assists);
  // Bookings: a straight red counts like a yellow for "shown a card" markets.
  const cards90 = shrunkPer90(stats.yellowCards + stats.redCards, stats.minutes, prior.cards);
  // When the provider omits shots, approximate them from goals (≈ 2.6 shots on target per goal).
  const sotEvents = stats.shotsOnTarget ?? stats.goals * 2.6;
  const sot90 = shrunkPer90(sotEvents, stats.minutes, prior.sot);

  const penaltyBoost = stats.penaltyTaker ? 0.06 : 0; // ≈ 0.25 pens/match × 0.78 conversion × share
  const goalLambda = (goals90 * attack + penaltyBoost) * share;
  const sotMean = sot90 * attack * share;

  return {
    expectedMinutes: mins,
    anytimeGoal: Math.min(MAX_PROBABILITY, atLeastOne(goalLambda)),
    assist: Math.min(MAX_PROBABILITY, atLeastOne(assists90 * attack * share)),
    card: Math.min(MAX_PROBABILITY, atLeastOne(cards90 * referee * share)),
    shotsOnTargetExpected: sotMean,
    shotOnTarget: Math.min(0.95, atLeastOne(sotMean)),
  };
}

/* ---------------- Team-name matching across providers ---------------- */

const STOP_WORDS = new Set([
  "fc", "cf", "afc", "ac", "sc", "ssc", "as", "ss", "us", "ogc", "rc", "rcd", "club", "de", "del", "la",
  "calcio", "sv", "vfb", "vfl", "tsg", "fsv", "bc", "sad", "cd", "ud", "sd", "ca", "1", "football", "the",
  // "Albacete Balompié", "Real Betis Balompié": the suffix only means "football club".
  "balompie",
]);

/**
 * Suffixes that some providers drop ("Colchester United" / "Colchester", "Fleetwood Town" /
 * "Fleetwood"). Only used for whole-name equality via {@link teamNameCore}, never for
 * containment, so "Manchester United" can't match "Manchester City".
 */
const CLUB_SUFFIXES = new Set(["united", "utd", "town"]);
/** Cities with two clubs where one drops a suffix (Dundee FC / Dundee United): no core matching. */
const AMBIGUOUS_CORES = new Set(["dundee", "sheffield", "manchester"]);

/** Canonical names for clubs whose names differ entirely between providers. */
const ALIASES: Record<string, string> = {
  "internazionale milano": "inter",
  internazionale: "inter",
  "inter milan": "inter",
  "wolverhampton wanderers": "wolves",
  "olympique lyonnais": "lyon",
  "stade rennais": "rennes",
  "paris saint germain": "psg",
  "man city": "manchester city",
  "man united": "manchester united",
  "man utd": "manchester united",
  "nottm forest": "nottingham forest",
  "spurs": "tottenham",
  "bayern munchen": "bayern munich",
  "fc bayern": "bayern munich",
  "atletico": "atletico madrid",
  "atleti": "atletico madrid",
  "gladbach": "borussia monchengladbach",
  "m gladbach": "borussia monchengladbach",
};

export function normalizeTeamName(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t) && !/^\d+$/.test(t))
    .join(" ");
  return ALIASES[base] ?? base;
}

export const isClubSuffix = (word: string) => CLUB_SUFFIXES.has(word.toLowerCase());

/** Normalised name without trailing club suffixes ("colchester united" → "colchester"). */
export function teamNameCore(name: string): string {
  const words = normalizeTeamName(name).split(" ").filter(Boolean);
  while (words.length > 1 && CLUB_SUFFIXES.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

/** True when two names only differ by a club suffix ("Fleetwood Town" / "Fleetwood"). */
export function teamCoresMatch(a: string, b: string): boolean {
  const x = teamNameCore(a);
  return x.length >= 4 && x === teamNameCore(b) && !AMBIGUOUS_CORES.has(x);
}

/** True when two provider names refer to the same club. */
export function teamNamesMatch(a: string, b: string): boolean {
  const x = normalizeTeamName(a);
  const y = normalizeTeamName(b);
  if (!x || !y) return false;
  if (x === y || teamCoresMatch(a, b)) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // A bare city shared by two clubs ("Dundee" vs "Dundee United") is never a containment match.
  if (AMBIGUOUS_CORES.has(short)) return false;
  // Whole-word containment only ("brighton" ⊂ "brighton hove albion"), never substrings.
  return short.length >= 4 && ` ${long} `.includes(` ${short} `);
}

/* ---------------- Fixture-level projections ---------------- */

const MIN_MINUTES = 270; // ignore players with under three full matches of data
const MAX_PER_TEAM = 8;

function teamCandidates(match: FootballMatch, side: "home" | "away") {
  return side === "home"
    ? [match.homeTeamFull, match.homeTeam].filter((n): n is string => Boolean(n))
    : [match.awayTeamFull, match.awayTeam].filter((n): n is string => Boolean(n));
}

function buildNotes(stats: PlayerSeasonStats, p: ProjectionNumbers, refereeAvgCards: number | null): string[] {
  const notes: string[] = [];
  if (stats.penaltyTaker) notes.push("Takes penalties");
  if (stats.starts > 0 && stats.starts / Math.max(1, stats.appearances) < 0.6) notes.push("Rotation risk");
  if (refereeAvgCards && refereeAvgCards >= 4.8 && p.card >= 0.2) notes.push(`Strict referee (${refereeAvgCards.toFixed(1)} cards/match)`);
  if (stats.minutes < 600) notes.push("Small sample");
  return notes;
}

/**
 * Projects every eligible player for each scheduled fixture. `statsByLeague` maps a
 * league code to the season stats available for it.
 */
export function projectFixtures(
  matches: FootballMatch[],
  statsByLeague: Map<string, PlayerSeasonStats[]>
): PlayerProjection[] {
  const out: PlayerProjection[] = [];
  for (const match of matches) {
    if (match.status !== "scheduled") continue;
    const pool = statsByLeague.get(match.leagueCode);
    if (!pool?.length) continue;
    const xg = expectedTeamGoals(match.homeStrength, match.awayStrength);

    for (const side of ["home", "away"] as const) {
      const names = teamCandidates(match, side);
      const squad = pool
        .filter((s) => s.minutes >= MIN_MINUTES && names.some((n) => teamNamesMatch(n, s.teamName)))
        .map((s) => {
          const own = side === "home" ? match.homeStrength : match.awayStrength;
          const ctx: FixtureContext = {
            teamExpectedGoals: side === "home" ? xg.home : xg.away,
            teamSeasonGoalsPerGame: own?.gfPerGame ?? null,
            refereeAvgCards: match.refereeAvgCards,
          };
          return { stats: s, p: projectPlayer(s, ctx) };
        })
        .sort((a, b) => b.p.anytimeGoal + b.p.card - (a.p.anytimeGoal + a.p.card))
        .slice(0, MAX_PER_TEAM);

      for (const { stats, p } of squad) {
        const nineties = Math.max(stats.minutes / 90, 1e-9);
        out.push({
          key: `${match.id}:${stats.id}`,
          playerId: stats.id,
          name: stats.name,
          team: side === "home" ? match.homeTeam : match.awayTeam,
          teamCode: side === "home" ? match.homeCode : match.awayCode,
          position: stats.position,
          matchId: match.id,
          opponent: side === "home" ? match.awayTeam : match.homeTeam,
          isHome: side === "home",
          kickoff: match.kickoff,
          leagueCode: match.leagueCode,
          expectedMinutes: p.expectedMinutes,
          anytimeGoal: Math.round(p.anytimeGoal * 100),
          assist: Math.round(p.assist * 100),
          card: Math.round(p.card * 100),
          shotsOnTargetExpected: Number(p.shotsOnTargetExpected.toFixed(2)),
          shotOnTarget: Math.round(p.shotOnTarget * 100),
          form: {
            appearances: stats.appearances,
            starts: stats.starts,
            avgMinutes: stats.appearances > 0 ? Math.round(stats.minutes / stats.appearances) : 0,
            goalsPer90: Number((stats.goals / nineties).toFixed(2)),
            assistsPer90: Number((stats.assists / nineties).toFixed(2)),
            rating: stats.rating,
          },
          notes: buildNotes(stats, p, match.refereeAvgCards),
        });
      }
    }
  }
  return out.sort((a, b) => a.kickoff.localeCompare(b.kickoff) || b.anytimeGoal - a.anytimeGoal);
}

/* ---------------- Demo squads ---------------- */

const DEMO_ROLES: Array<{ role: string; position: PlayerPosition; goals: number; assists: number; sot: number; cards: number; pens?: boolean; startShare: number }> = [
  { role: "Striker", position: "Attacker", goals: 0.55, assists: 0.12, sot: 1.3, cards: 0.08, pens: true, startShare: 0.95 },
  { role: "Winger", position: "Attacker", goals: 0.3, assists: 0.25, sot: 0.9, cards: 0.1, startShare: 0.85 },
  { role: "Attacking Mid", position: "Midfielder", goals: 0.2, assists: 0.28, sot: 0.6, cards: 0.12, startShare: 0.9 },
  { role: "Holding Mid", position: "Midfielder", goals: 0.05, assists: 0.07, sot: 0.2, cards: 0.3, startShare: 0.9 },
  { role: "Centre-Back", position: "Defender", goals: 0.06, assists: 0.03, sot: 0.15, cards: 0.24, startShare: 0.95 },
  { role: "Full-Back", position: "Defender", goals: 0.03, assists: 0.12, sot: 0.12, cards: 0.2, startShare: 0.7 },
];

/**
 * Synthetic, clearly-labelled role players for demo fixtures ("MCI Striker"), scaled by
 * the team's attacking output so stronger sides project higher. No real players are
 * named in demo data.
 */
export function demoSquadStats(match: FootballMatch): PlayerSeasonStats[] {
  const out: PlayerSeasonStats[] = [];
  for (const side of ["home", "away"] as const) {
    const code = side === "home" ? match.homeCode : match.awayCode;
    const teamName = side === "home" ? match.homeTeamFull ?? match.homeTeam : match.awayTeamFull ?? match.awayTeam;
    const strength = side === "home" ? match.homeStrength : match.awayStrength;
    const played = strength?.played ?? 16;
    const attack = strength ? clamp(strength.gfPerGame / LEAGUE_AVG_TEAM_GOALS, 0.6, 1.6) : 1;
    DEMO_ROLES.forEach((r, i) => {
      const starts = Math.round(played * r.startShare);
      const appearances = Math.min(played, starts + 2);
      const minutes = starts * 84 + (appearances - starts) * 20;
      const nineties = minutes / 90;
      out.push({
        id: `demo-${code}-${i}`,
        name: `${code} ${r.role}`,
        teamName,
        position: r.position,
        appearances,
        starts,
        minutes,
        goals: Math.round(r.goals * attack * nineties),
        assists: Math.round(r.assists * attack * nineties),
        shotsOnTarget: Math.round(r.sot * attack * nineties),
        yellowCards: Math.round(r.cards * nineties),
        redCards: 0,
        rating: Number((6.6 + attack * 0.35 + (r.position === "Attacker" ? 0.1 : 0)).toFixed(2)),
        penaltyTaker: Boolean(r.pens),
      });
    });
  }
  return out;
}

export function demoStatsByLeague(matches: FootballMatch[]): Map<string, PlayerSeasonStats[]> {
  const byLeague = new Map<string, Map<string, PlayerSeasonStats>>();
  for (const m of matches) {
    const players = byLeague.get(m.leagueCode) ?? new Map<string, PlayerSeasonStats>();
    for (const s of demoSquadStats(m)) players.set(s.id, s); // a team may appear in several fixtures
    byLeague.set(m.leagueCode, players);
  }
  return new Map([...byLeague].map(([code, players]) => [code, [...players.values()]]));
}
