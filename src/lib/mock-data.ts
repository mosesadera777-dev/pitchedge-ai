import { FootballMatch } from "../types/football";

export const MOCK_MATCHES: FootballMatch[] = [
  {
    id: "m1",
    homeTeam: "Manchester City",
    awayTeam: "Brentford",
    homeCode: "MCI",
    awayCode: "BRE",
    league: "Premier League",
    kickoff: "17:30",
    status: "scheduled",
    homeProbability: 78,
    drawProbability: 14,
    awayProbability: 8,
    expectedGoals: 2.9,
    category: "safe",
    confidence: 86,
    recommendedPick: "Home Win & Over 1.5 Goals",
    odds: 1.48,
    stakeUnits: 4,
    refereeName: "Michael Oliver",
    refereeAvgCards: 3.4,
    likelyScorers: [
      { name: "Erling Haaland", team: "MCI", probability: 72, reason: "Penalty taker + 4.6 shots/90" },
      { name: "Phil Foden", team: "MCI", probability: 41, reason: "High xG from central half-spaces" }
    ],
    likelyCarded: [
      { name: "Christian Nørgaard", team: "BRE", probability: 48, reason: "2.3 fouls/90 defending central transitions" }
    ],
    tacticalEdge: "City average 71% possession at home against low-block defenses."
  },
  {
    id: "m2",
    homeTeam: "Real Sociedad",
    awayTeam: "Villarreal",
    homeCode: "RSO",
    awayCode: "VIL",
    league: "La Liga",
    kickoff: "20:00",
    status: "scheduled",
    homeProbability: 54,
    drawProbability: 24,
    awayProbability: 22,
    expectedGoals: 2.4,
    category: "value",
    confidence: 74,
    recommendedPick: "Real Sociedad Win (Draw No Bet)",
    odds: 2.15,
    stakeUnits: 3,
    refereeName: "Jesús Gil Manzano",
    refereeAvgCards: 5.2,
    likelyScorers: [
      { name: "Mikel Oyarzabal", team: "RSO", probability: 46, reason: "Primary penalty taker + 0.58 xG/90" }
    ],
    likelyCarded: [
      { name: "Dani Parejo", team: "VIL", probability: 53, reason: "High-card referee + heavy midfield press" },
      { name: "Igor Zubeldia", team: "RSO", probability: 49, reason: "Booked in 4 of last 6 home games" }
    ],
    tacticalEdge: "Bookmakers overreacting to Sociedad's last loss despite 2.6 xG created."
  },
  {
    id: "m3",
    homeTeam: "Galatasaray",
    awayTeam: "Fenerbahçe",
    homeCode: "GAL",
    awayCode: "FEN",
    league: "Süper Lig",
    kickoff: "19:00",
    status: "scheduled",
    homeProbability: 42,
    drawProbability: 27,
    awayProbability: 31,
    expectedGoals: 3.3,
    category: "risky",
    confidence: 65,
    recommendedPick: "Both Teams to Score & Over 2.5 Goals",
    odds: 2.40,
    stakeUnits: 2,
    refereeName: "Halil Umut Meler",
    refereeAvgCards: 6.1,
    likelyScorers: [
      { name: "Victor Osimhen", team: "GAL", probability: 58, reason: "Dominant aerial threat on crosses" },
      { name: "Edin Džeko", team: "FEN", probability: 44, reason: "High conversion inside 6-yard box" }
    ],
    likelyCarded: [
      { name: "Lucas Torreira", team: "GAL", probability: 64, reason: "Derby intensity + high card referee" },
      { name: "Fred", team: "FEN", probability: 59, reason: "2.7 tackles/90 in heated midfield duels" }
    ],
    tacticalEdge: "Both sides press high; 8 of last 10 Istanbul derbies cleared 2.5 goals."
  },
  {
    id: "m4",
    homeTeam: "Napoli",
    awayTeam: "Udinese",
    homeCode: "NAP",
    awayCode: "UDI",
    league: "Serie A",
    kickoff: "18:00",
    status: "scheduled",
    homeProbability: 51,
    drawProbability: 28,
    awayProbability: 21,
    expectedGoals: 1.8,
    category: "avoid",
    confidence: 32,
    recommendedPick: "SKIP MATCH",
    odds: 1.55,
    stakeUnits: 0,
    refereeName: "Marco Guida",
    refereeAvgCards: 4.5,
    likelyScorers: [],
    likelyCarded: [],
    tacticalEdge: "Heavy squad rotation ahead of midweek Champions League knockout tie.",
    avoidReason: "Trap Game: 5 regular starters rested; odds offer zero value for the risk."
  }
];
