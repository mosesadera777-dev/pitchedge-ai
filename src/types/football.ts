export type MatchCategory = "safe" | "value" | "risky" | "avoid";
export type MatchStatus = "scheduled" | "live" | "finished" | "postponed";
export type FormResult = "W" | "D" | "L";
export type DataSource = "live" | "demo" | "demo-fallback";

export interface PlayerProp {
  name: string;
  team: string;
  probability: number; // 0–100
  reason: string;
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

export interface FootballMatch {
  id: string;
  homeTeam: string;
  awayTeam: string;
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
  homeStrength?: TeamStrength;
  awayStrength?: TeamStrength;
  dataQuality: "full" | "partial";

  refereeName: string;
  refereeAvgCards: number | null;
  likelyScorers: PlayerProp[];
  likelyCarded: PlayerProp[];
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
