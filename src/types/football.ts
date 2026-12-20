export type MatchCategory = "safe" | "value" | "risky" | "avoid";
export type MatchStatus = "scheduled" | "live" | "finished" | "postponed";
export type FormResult = "W" | "D" | "L";
export type DataSource = "live" | "demo" | "demo-fallback";

export type PlayerPosition = "Attacker" | "Midfielder" | "Defender" | "Goalkeeper";

/** Season-to-date stats for one player in one competition (provider-agnostic). */
export interface PlayerSeasonStats {
  id: string;
  name: string;
  teamName: string;
  position: PlayerPosition;
  appearances: number;
  starts: number;
  minutes: number;
  goals: number;
  assists: number;
  shotsOnTarget: number | null; // null = provider did not report it
  yellowCards: number;
  redCards: number;
  rating: number | null;
  penaltyTaker: boolean;
}

/** One player's projection for one upcoming fixture. Probabilities are whole percentages. */
export interface PlayerProjection {
  key: string; // `${matchId}:${playerId}`
  playerId: string;
  name: string;
  team: string;
  teamCode: string;
  position: PlayerPosition;
  matchId: string;
  opponent: string;
  isHome: boolean;
  kickoff: string;
  leagueCode: string;
  expectedMinutes: number;
  anytimeGoal: number;
  assist: number;
  card: number;
  shotsOnTargetExpected: number; // mean shots on target in the match
  shotOnTarget: number; // P(1+ shot on target)
  form: {
    appearances: number;
    starts: number;
    avgMinutes: number;
    goalsPer90: number;
    assistsPer90: number;
    rating: number | null;
  };
  notes: string[];
}

export interface PlayersResponse {
  source: DataSource;
  reason?: string;
  generatedAt: string;
  /** When the player statistics were fetched from the upstream provider (oldest league used). */
  statsAsOf?: string;
  providers: string[];
  players: PlayerProjection[];
}

/** Season-level strength inputs for one team, derived from its league table row. */
export interface TeamStrength {
  position: number;
  played: number;
  ppg: number; // points per game
  gfPerGame: number; // goals scored per game
  gaPerGame: number; // goals conceded per game
  form: FormResult[]; // most recent first, up to 5
}

export interface KeyFactor {
  label: string;
  detail: string;
  favours: "home" | "away" | "neutral";
}

export interface ScorelineSummary {
  /** Expected goals per side. */
  homeGoals: number;
  awayGoals: number;
  /** Percentages (whole numbers). */
  over25: number;
  btts: number;
  topScores: Array<{ score: string; probability: number }>;
  /** True when isotonic calibration from the backtest was applied to the 1X2. */
  calibrated: boolean;
}

export interface ForecastFeatures {
  /** Unrounded final 1X2 probabilities (0–1). */
  probs: { home: number; draw: number; away: number };
  homeRest: number | null;
  awayRest: number | null;
  /** Elo gap including home advantage. */
  eloDiff: number;
  eloWeight: number;
  /** Share of xG in the strength fit (0 = goals only). */
  xgWeight: number;
  restAdjusted: boolean;
  calibrated: boolean;
  /** ClubElo's 1X2 for the same match (second opinion, logged for comparison; not an input). */
  clubElo?: { home: number; draw: number; away: number };
}

export interface FootballMatch {
  id: string;
  homeTeam: string;
  awayTeam: string;
  /** Full club names when the provider gives them (used to match player data). */
  homeTeamFull?: string;
  awayTeamFull?: string;
  homeCode: string;
  awayCode: string;
  league: string;
  leagueCode: string;
  /** ISO-8601 UTC timestamp. Format on the client in the viewer's timezone. */
  kickoff: string;
  status: MatchStatus;
  score?: { home: number | null; away: number | null };

  homeProbability: number; // integers, sum to exactly 100
  drawProbability: number;
  awayProbability: number;
  expectedGoals: number; // model estimate of total goals
  confidence: number; // 0–100 model certainty (not a hit-rate guarantee)
  category: MatchCategory;

  recommendedPick: string;
  pickProbability: number; // model probability of the recommended pick landing
  fairOdds: number; // decimal odds implied by pickProbability (no bookmaker margin)

  keyFactors: KeyFactor[];
  /** Which model produced the 1X2: Dixon-Coles scorelines, or the table rating curve. */
  model?: "dixon-coles" | "ratings";
  /** Scoreline-model outputs (Dixon-Coles only). */
  scoreline?: ScorelineSummary;
  /** Top 2–3 reasons behind the pick, each with the number that drives it. */
  reasons?: string[];
  /** Model inputs for this fixture (live Dixon-Coles only); logged for the forward test. */
  features?: ForecastFeatures;
  /** ClubElo's independent 1X2 forecast (0–1), when ClubElo lists the fixture. */
  clubElo?: { home: number; draw: number; away: number };
  homeStrength?: TeamStrength;
  awayStrength?: TeamStrength;
  dataQuality: "full" | "partial";

  refereeName: string;
  refereeAvgCards: number | null;
  tacticalEdge: string;
  avoidReason?: string;
}

export interface MatchesResponse {
  source: DataSource;
  reason?: string;
  generatedAt: string;
  activeProviders: string[];
  matches: FootballMatch[];
}

export interface StandingRow {
  position: number;
  team: { id: number; name: string; shortName: string; tla: string; crest?: string };
  playedGames: number;
  won: number;
  draw: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: FormResult[];
}

export interface StandingsResponse {
  source: "live" | "demo";
  league: string;
  competition: string;
  standings: StandingRow[];
  error?: string;
}

export type PredictionResult = "PENDING" | "WON" | "LOST" | "VOID";

export interface SavedPrediction {
  id: number;
  match_id: string | null;
  match_label: string;
  league: string;
  tier: string;
  ai_assessment: string;
  odds: number;
  stake_units: number;
  confidence: number;
  result: PredictionResult;
  net_units: number;
  kickoff: string | null;
  created_at: string;
}
