export type MatchCategory = "safe" | "value" | "risky" | "avoid";

export interface PlayerProp {
  name: string;
  team: string;
  probability: number; // e.g. 68 for 68%
  reason: string; // e.g. "Takes penalties + 2.4 shots on target/90"
}

export interface FootballMatch {
  id: string;
  homeTeam: string;
  awayTeam: string;
  homeCode: string;
  awayCode: string;
  league: string;
  kickoff: string;
  status: "scheduled" | "live" | "finished";
  homeProbability: number;
  drawProbability: number;
  awayProbability: number;
  expectedGoals: number;
  category: MatchCategory;
  confidence: number;
  recommendedPick: string; // e.g. "Home Win & Over 1.5 Goals"
  odds: number; // e.g. 1.85
  stakeUnits: number; // 1 to 5 units out of 100
  refereeName: string;
  refereeAvgCards: number;
  likelyScorers: PlayerProp[];
  likelyCarded: PlayerProp[];
  tacticalEdge: string;
  avoidReason?: string; // Used when category is "avoid"
}
