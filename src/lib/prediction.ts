import type {
  FormResult,
  ScorelineSummary,
  KeyFactor,
  MatchCategory,
  StandingRow,
  TeamStrength,
} from "../types/football";

/**
 * PitchEdge rating model.
 *
 * Each team gets a strength rating from season points-per-game, goal difference per
 * game and recent form. The home/away rating gap (plus a home-advantage constant)
 * feeds an ordered-logit style split into home / draw / away probabilities:
 *
 *   P(home) = σ(k·Δ − c),  P(away) = σ(−k·Δ − c),  P(draw) = 1 − P(home) − P(away)
 *
 * The result is blended 85/15 with league-average priors to temper extreme ratings,
 * so even a mismatch rarely exceeds ~80% for one outcome — in line with real markets.
 * Outputs are statistical estimates for information only — never guarantees.
 */

export const MODEL_VERSION = "2.1.0";

export const HOME_ADVANTAGE = 0.3; // rating points
const SLOPE = 0.95; // k
const DRAW_BAND = 0.5; // c
/** Share of the league-average prior blended into every prediction (guards against overconfidence). */
const PRIOR_SHRINK = 0.15;
const MIN_OUTCOME_PROB = 0.03;
const PRIOR = { home: 0.45, draw: 0.27, away: 0.28 };
const LEAGUE_AVG_GOALS_PER_TEAM = 1.35;

const FORM_POINTS: Record<FormResult, number> = { W: 3, D: 1, L: 0 };

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function formPointsPerGame(form: FormResult[]): number | null {
  if (form.length === 0) return null;
  return form.reduce((s, r) => s + FORM_POINTS[r], 0) / form.length;
}

/** Parses football-data.org form strings such as "W,D,L,W,W" (most recent first). */
export function parseForm(raw: unknown): FormResult[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is FormResult => s === "W" || s === "D" || s === "L")
    .slice(0, 5);
}

export function strengthFromStanding(row: StandingRow): TeamStrength {
  const played = Math.max(0, row.playedGames);
  const g = Math.max(1, played);
  return {
    position: row.position,
    played,
    ppg: row.points / g,
    gfPerGame: row.goalsFor / g,
    gaPerGame: row.goalsAgainst / g,
    form: row.form,
  };
}

export function teamRating(s: TeamStrength): number {
  const gdPerGame = s.gfPerGame - s.gaPerGame;
  const formPpg = formPointsPerGame(s.form);
  const formDelta = formPpg === null ? 0 : formPpg - s.ppg;
  return s.ppg + 0.35 * gdPerGame + 0.15 * formDelta;
}

/**
 * Rounds fractional percentages to integers that sum to exactly 100
 * (largest-remainder method).
 */
export function toWholePercentages(probs: number[]): number[] {
  const total = probs.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return probs.map(() => Math.floor(100 / probs.length));
  const scaled = probs.map((p) => (p / total) * 100);
  const floored = scaled.map(Math.floor);
  let remainder = 100 - floored.reduce((a, b) => a + b, 0);
  const order = scaled
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floored[i] += 1;
    remainder -= 1;
  }
  return floored;
}

export function outcomeProbabilities(
  home?: TeamStrength,
  away?: TeamStrength
): { home: number; draw: number; away: number } {
  if (!home || !away) {
    const [h, d, a] = toWholePercentages([PRIOR.home, PRIOR.draw, PRIOR.away]);
    return { home: h, draw: d, away: a };
  }
  const p = probabilitiesFromDelta(teamRating(home) - teamRating(away) + HOME_ADVANTAGE);
  const [h, d, a] = toWholePercentages([p.home, p.draw, p.away]);
  return { home: h, draw: d, away: a };
}

/**
 * Fractional 1X2 split (sums to 1) for a rating gap that already includes any home
 * advantage. Same ordered-logit curve and prior shrinkage as every match prediction.
 */
export function probabilitiesFromDelta(delta: number): { home: number; draw: number; away: number } {
  const rawHome = sigmoid(SLOPE * delta - DRAW_BAND);
  const rawAway = sigmoid(-SLOPE * delta - DRAW_BAND);
  const rawDraw = 1 - rawHome - rawAway;
  const blend = (model: number, prior: number) =>
    Math.max(MIN_OUTCOME_PROB, (1 - PRIOR_SHRINK) * model + PRIOR_SHRINK * prior);
  const home = blend(rawHome, PRIOR.home);
  const draw = blend(rawDraw, PRIOR.draw);
  const away = blend(rawAway, PRIOR.away);
  const sum = home + draw + away;
  return { home: home / sum, draw: draw / sum, away: away / sum };
}

/** Expected goals for each side: attack vs opposing defence, with a home-advantage split. */
export function expectedTeamGoals(home?: TeamStrength, away?: TeamStrength): { home: number; away: number } {
  if (!home || !away) return { home: 1.45, away: 1.15 };
  const homeXg = ((home.gfPerGame + away.gaPerGame) / 2) * 1.1;
  const awayXg = ((away.gfPerGame + home.gaPerGame) / 2) * 0.9;
  if (!Number.isFinite(homeXg) || !Number.isFinite(awayXg)) return { home: 1.45, away: 1.15 };
  return { home: Math.max(0.2, homeXg), away: Math.max(0.2, awayXg) };
}

export function expectedTotalGoals(home?: TeamStrength, away?: TeamStrength): number {
  if (!home || !away) return 2.6;
  const xg = expectedTeamGoals(home, away);
  const total = xg.home + xg.away;
  if (!Number.isFinite(total) || total <= 0) return LEAGUE_AVG_GOALS_PER_TEAM * 2;
  return Number(clamp(total, 1.2, 4.5).toFixed(1));
}

/** Model certainty: how decisive the split is, discounted for small samples / missing data. */
export function modelConfidence(
  probs: { home: number; draw: number; away: number },
  home?: TeamStrength,
  away?: TeamStrength
): number {
  const sorted = [probs.home, probs.draw, probs.away].sort((a, b) => b - a);
  const margin = sorted[0] - sorted[1];
  let score = 35 + sorted[0] * 0.45 + margin * 0.35;
  if (!home || !away) return Math.round(clamp(score * 0.6, 10, 45));
  const sample = Math.min(home.played, away.played);
  if (sample < 5) score *= 0.75;
  else if (sample < 10) score *= 0.9;
  if (home.form.length === 0 || away.form.length === 0) score -= 3;
  return Math.round(clamp(score, 10, 90));
}

export function fairOdds(probabilityPercent: number): number {
  if (!(probabilityPercent > 0)) return 0;
  return Number((100 / probabilityPercent).toFixed(2));
}

export interface PickDecision {
  pick: string;
  pickProbability: number;
  category: MatchCategory;
  avoidReason?: string;
}

export function decidePick(
  homeName: string,
  awayName: string,
  probs: { home: number; draw: number; away: number },
  confidence: number,
  expectedGoals: number
): PickDecision {
  const homeFav = probs.home >= probs.away;
  const favName = homeFav ? homeName : awayName;
  const favWin = homeFav ? probs.home : probs.away;
  const doubleChance = favWin + probs.draw;

  let pick: string;
  let pickProbability: number;
  if (favWin >= 62) {
    pick = `${favName} to win`;
    pickProbability = favWin;
  } else {
    pick = `${favName} win or draw`;
    pickProbability = doubleChance;
  }

  let category: MatchCategory;
  let avoidReason: string | undefined;
  if (confidence < 40) {
    category = "avoid";
    avoidReason = "Not enough reliable data to separate these sides.";
  } else if (favWin < 40 && doubleChance < 66) {
    category = "avoid";
    avoidReason = "Evenly matched on current metrics — no outcome stands out.";
  } else if (
    confidence >= 62 &&
    (favWin >= 62 ? pickProbability >= 72 : pickProbability >= 82)
  ) {
    category = "safe";
  } else if (expectedGoals >= 3.2 || confidence < 55) {
    category = "risky";
  } else {
    category = "value";
  }

  return {
    pick: category === "avoid" ? "No clear edge" : pick,
    pickProbability,
    category,
    avoidReason,
  };
}

const fmtSigned = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;

export function buildKeyFactors(
  home: TeamStrength | undefined,
  away: TeamStrength | undefined,
  expectedGoals: number
): KeyFactor[] {
  const factors: KeyFactor[] = [
    {
      label: "Home advantage",
      detail: "Home sides win ~45% of top-flight matches; the model adds a fixed home bonus.",
      favours: "home",
    },
  ];
  if (!home || !away) {
    factors.push({
      label: "Limited data",
      detail: "No current league table for one or both teams — falling back to league-average priors.",
      favours: "neutral",
    });
    return factors;
  }

  const side = (diff: number, threshold: number): KeyFactor["favours"] =>
    Math.abs(diff) < threshold ? "neutral" : diff > 0 ? "home" : "away";

  factors.push({
    label: "League position",
    detail: `#${home.position} vs #${away.position}`,
    favours: side(away.position - home.position, 3),
  });
  factors.push({
    label: "Points per game",
    detail: `${home.ppg.toFixed(2)} vs ${away.ppg.toFixed(2)}`,
    favours: side(home.ppg - away.ppg, 0.2),
  });
  const homeGd = home.gfPerGame - home.gaPerGame;
  const awayGd = away.gfPerGame - away.gaPerGame;
  factors.push({
    label: "Goal difference / game",
    detail: `${fmtSigned(homeGd)} vs ${fmtSigned(awayGd)}`,
    favours: side(homeGd - awayGd, 0.25),
  });

  const hf = formPointsPerGame(home.form);
  const af = formPointsPerGame(away.form);
  if (hf !== null && af !== null) {
    factors.push({
      label: "Recent form (last 5)",
      detail: `${home.form.join("")} vs ${away.form.join("")}`,
      favours: side(hf - af, 0.4),
    });
  }

  factors.push({
    label: "Expected goals",
    detail:
      expectedGoals >= 3
        ? `${expectedGoals} total — open, high-variance game`
        : expectedGoals <= 2.2
        ? `${expectedGoals} total — likely tight and low-scoring`
        : `${expectedGoals} total — around league average`,
    favours: "neutral",
  });
  return factors;
}

export interface MatchPrediction {
  homeProbability: number;
  drawProbability: number;
  awayProbability: number;
  expectedGoals: number;
  confidence: number;
  category: MatchCategory;
  recommendedPick: string;
  pickProbability: number;
  fairOdds: number;
  keyFactors: KeyFactor[];
  dataQuality: "full" | "partial";
  avoidReason?: string;
}

export function predictMatch(
  homeName: string,
  awayName: string,
  home?: TeamStrength,
  away?: TeamStrength
): MatchPrediction {
  const probs = outcomeProbabilities(home, away);
  const expectedGoals = expectedTotalGoals(home, away);
  const confidence = modelConfidence(probs, home, away);
  const decision = decidePick(homeName, awayName, probs, confidence, expectedGoals);
  return {
    homeProbability: probs.home,
    drawProbability: probs.draw,
    awayProbability: probs.away,
    expectedGoals,
    confidence,
    category: decision.category,
    recommendedPick: decision.pick,
    pickProbability: decision.pickProbability,
    fairOdds: fairOdds(decision.pickProbability),
    keyFactors: buildKeyFactors(home, away, expectedGoals),
    dataQuality: home && away ? "full" : "partial",
    avoidReason: decision.avoidReason,
  };
}

/* ---------------- Dixon-Coles predictions ---------------- */

export interface ScorelineInput {
  probs: { home: number; draw: number; away: number };
  homeGoals: number;
  awayGoals: number;
  over25: number;
  btts: number;
  topScores: Array<{ home: number; away: number; p: number }>;
  /** Team multipliers from the fit (1 = league average). */
  homeAttack: number;
  homeDefence: number;
  awayAttack: number;
  awayDefence: number;
  homeAdvantage: number;
  calibrated: boolean;
  /** Extra reasons (rest, Elo) appended after the goals-based ones. */
  context?: string[];
}

const times = (v: number) => `${v.toFixed(2)}×`;

/** 2–3 reasons, each carrying the number behind it, ordered toward the pick. */
export function scorelineReasons(
  homeName: string,
  awayName: string,
  s: ScorelineInput,
  home?: TeamStrength,
  away?: TeamStrength
): string[] {
  const homeLine = `${homeName} expected ${s.homeGoals.toFixed(2)} goals: attack ${times(s.homeAttack)} league average vs ${awayName}'s defence conceding ${times(s.awayDefence)} average`;
  const awayLine = `${awayName} expected ${s.awayGoals.toFixed(2)} goals: attack ${times(s.awayAttack)} league average vs ${homeName}'s defence conceding ${times(s.homeDefence)} average`;
  const top = s.topScores[0];
  const scoreLine = `Most likely score ${top.home}-${top.away} (${Math.round(top.p * 100)}%); ${Math.round(s.over25 * 100)}% over 2.5 goals, ${Math.round(s.btts * 100)}% both teams score`;
  const table = home && away ? `Table: #${home.position} (${home.ppg.toFixed(2)} pts/game) vs #${away.position} (${away.ppg.toFixed(2)})` : null;
  const p = s.probs;
  const lean = p.home - p.away;
  const ordered =
    Math.abs(lean) < 0.08 || (p.draw >= p.home && p.draw >= p.away)
      ? [scoreLine, homeLine, awayLine]
      : lean > 0
        ? [homeLine, table, scoreLine]
        : [awayLine, table, scoreLine];
  return ordered.filter((r): r is string => Boolean(r)).slice(0, 3);
}

/** Match prediction from the Dixon-Coles scoreline model (optionally calibrated). */
export function predictFromScoreline(
  homeName: string,
  awayName: string,
  s: ScorelineInput,
  home?: TeamStrength,
  away?: TeamStrength
): MatchPrediction & { model: "dixon-coles"; scoreline: ScorelineSummary; reasons: string[] } {
  const [h, d, a] = toWholePercentages([s.probs.home, s.probs.draw, s.probs.away]);
  const probs = { home: h, draw: d, away: a };
  const expectedGoals = Number(clamp(s.homeGoals + s.awayGoals, 0.5, 6).toFixed(1));
  const confidence = modelConfidence(probs, home, away);
  const decision = decidePick(homeName, awayName, probs, confidence, expectedGoals);
  const factors = buildKeyFactors(home, away, expectedGoals).map((f) =>
    f.label === "Home advantage"
      ? { ...f, detail: `Fitted for this league: home sides score ${Math.round((s.homeAdvantage - 1) * 100)}% more.` }
      : f.label === "Expected goals"
        ? { ...f, detail: `${s.homeGoals.toFixed(2)} – ${s.awayGoals.toFixed(2)} (Dixon-Coles), ${expectedGoals} total` }
        : f
  );
  return {
    homeProbability: probs.home,
    drawProbability: probs.draw,
    awayProbability: probs.away,
    expectedGoals,
    confidence,
    category: decision.category,
    recommendedPick: decision.pick,
    pickProbability: decision.pickProbability,
    fairOdds: fairOdds(decision.pickProbability),
    keyFactors: factors,
    dataQuality: home && away ? "full" : "partial",
    avoidReason: decision.avoidReason,
    model: "dixon-coles",
    scoreline: {
      homeGoals: Number(s.homeGoals.toFixed(2)),
      awayGoals: Number(s.awayGoals.toFixed(2)),
      over25: Math.round(s.over25 * 100),
      btts: Math.round(s.btts * 100),
      topScores: s.topScores.map((t) => ({ score: `${t.home}-${t.away}`, probability: Math.round(t.p * 100) })),
      calibrated: s.calibrated,
    },
    reasons: [...scorelineReasons(homeName, awayName, s, home, away), ...(s.context ?? [])],
  };
}
