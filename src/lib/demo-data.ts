import { predictMatch, strengthFromStanding } from "./prediction";
import { leagueName } from "./leagues";
import type { FootballMatch, FormResult, PlayerProp, StandingRow } from "../types/football";

/**
 * Deterministic demo dataset used when no FOOTBALL_DATA_API_KEY is configured.
 * Tables are synthetic (seeded per team) and fixtures run through the real model,
 * so the demo exercises exactly the same code paths as live data.
 */

const DEMO_TEAMS: Record<string, Array<[name: string, tla: string]>> = {
  PL: [
    ["Man City", "MCI"], ["Arsenal", "ARS"], ["Liverpool", "LIV"], ["Chelsea", "CHE"],
    ["Newcastle", "NEW"], ["Aston Villa", "AVL"], ["Tottenham", "TOT"], ["Brighton", "BHA"],
    ["Brentford", "BRE"], ["Everton", "EVE"],
  ],
  PD: [
    ["Real Madrid", "RMA"], ["Barcelona", "FCB"], ["Atlético", "ATM"], ["Athletic", "ATH"],
    ["Real Sociedad", "RSO"], ["Villarreal", "VIL"], ["Betis", "BET"], ["Sevilla", "SEV"],
    ["Valencia", "VAL"], ["Getafe", "GET"],
  ],
  BL1: [
    ["Bayern", "FCB"], ["Leverkusen", "B04"], ["Dortmund", "BVB"], ["Leipzig", "RBL"],
    ["Stuttgart", "VFB"], ["Frankfurt", "SGE"], ["Freiburg", "SCF"], ["Wolfsburg", "WOB"],
    ["Mainz", "M05"], ["Bochum", "BOC"],
  ],
  SA: [
    ["Inter", "INT"], ["Napoli", "NAP"], ["Juventus", "JUV"], ["Milan", "MIL"],
    ["Atalanta", "ATA"], ["Roma", "ROM"], ["Lazio", "LAZ"], ["Fiorentina", "FIO"],
    ["Torino", "TOR"], ["Udinese", "UDI"],
  ],
  FL1: [
    ["PSG", "PSG"], ["Monaco", "ASM"], ["Marseille", "OM"], ["Lille", "LOS"],
    ["Lyon", "OL"], ["Nice", "NIC"], ["Lens", "RCL"], ["Rennes", "REN"],
    ["Nantes", "NAN"], ["Le Havre", "HAC"],
  ],
};

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAYED = 16;

export function getDemoStandings(code: string): StandingRow[] {
  const teams = DEMO_TEAMS[code];
  if (!teams) return [];
  const rows = teams.map(([name, tla], rank) => {
    const rand = mulberry32(hashString(`${code}:${name}`));
    const quality = 1 - rank / teams.length; // 1.0 (best) → 0.1
    let won = 0;
    let draw = 0;
    const form: FormResult[] = [];
    for (let i = 0; i < PLAYED; i++) {
      const r = rand();
      const pWin = 0.15 + quality * 0.55;
      const result: FormResult = r < pWin ? "W" : r < pWin + 0.25 ? "D" : "L";
      if (result === "W") won++;
      else if (result === "D") draw++;
      if (form.length < 5) form.push(result);
    }
    const lost = PLAYED - won - draw;
    const goalsFor = Math.round(PLAYED * (0.6 + quality * 1.2 + rand() * 0.2));
    const goalsAgainst = Math.round(PLAYED * (1.8 - quality * 1.1 + rand() * 0.2));
    return {
      position: 0,
      team: { id: hashString(`${code}:${tla}`), name, shortName: name, tla },
      playedGames: PLAYED,
      won,
      draw,
      lost,
      goalsFor,
      goalsAgainst,
      goalDifference: goalsFor - goalsAgainst,
      points: won * 3 + draw,
      form,
    } satisfies StandingRow;
  });
  rows.sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference);
  rows.forEach((r, i) => (r.position = i + 1));
  return rows;
}

interface DemoFixture {
  league: string;
  home: string;
  away: string;
  dayOffset: number;
  hourUtc: number;
  referee: string;
  refereeAvgCards: number;
  tacticalEdge: string;
  likelyScorers?: PlayerProp[];
  likelyCarded?: PlayerProp[];
}

const DEMO_FIXTURES: DemoFixture[] = [
  {
    league: "PL", home: "Man City", away: "Brentford", dayOffset: 0, hourUtc: 17,
    referee: "M. Oliver", refereeAvgCards: 3.4,
    tacticalEdge: "City average 70%+ possession at home against low-block defences.",
    likelyScorers: [
      { name: "Erling Haaland", team: "MCI", probability: 58, reason: "Penalty taker, highest shot volume in squad" },
      { name: "Phil Foden", team: "MCI", probability: 31, reason: "Frequent shots from central half-spaces" },
    ],
    likelyCarded: [
      { name: "Christian Nørgaard", team: "BRE", probability: 34, reason: "Defends central transitions, high foul rate" },
    ],
  },
  {
    league: "PD", home: "Real Sociedad", away: "Villarreal", dayOffset: 0, hourUtc: 20,
    referee: "J. Gil Manzano", refereeAvgCards: 5.2,
    tacticalEdge: "Sociedad's press forces turnovers high; Villarreal concede most from transitions.",
    likelyScorers: [
      { name: "Mikel Oyarzabal", team: "RSO", probability: 36, reason: "Primary penalty taker" },
    ],
    likelyCarded: [
      { name: "Dani Parejo", team: "VIL", probability: 38, reason: "High-card referee and heavy midfield press" },
    ],
  },
  {
    league: "SA", home: "Napoli", away: "Udinese", dayOffset: 1, hourUtc: 17,
    referee: "M. Guida", refereeAvgCards: 4.5,
    tacticalEdge: "Possible rotation ahead of a midweek European fixture.",
  },
  {
    league: "BL1", home: "Dortmund", away: "Leipzig", dayOffset: 1, hourUtc: 17,
    referee: "F. Zwayer", refereeAvgCards: 4.0,
    tacticalEdge: "Both sides average 2+ high turnovers leading to shots per game.",
  },
  {
    league: "FL1", home: "PSG", away: "Le Havre", dayOffset: 2, hourUtc: 20,
    referee: "C. Turpin", refereeAvgCards: 3.8,
    tacticalEdge: "Le Havre sit deep; PSG lead the league in box entries.",
  },
  {
    league: "PL", home: "Tottenham", away: "Aston Villa", dayOffset: 2, hourUtc: 15,
    referee: "A. Taylor", refereeAvgCards: 4.2,
    tacticalEdge: "Two high defensive lines — space in behind for both attacks.",
  },
  {
    league: "PD", home: "Getafe", away: "Barcelona", dayOffset: 3, hourUtc: 19,
    referee: "R. De Burgos", refereeAvgCards: 5.6,
    tacticalEdge: "Getafe's physical, foul-heavy approach slows opponents' tempo.",
  },
  {
    league: "SA", home: "Roma", away: "Lazio", dayOffset: 4, hourUtc: 18,
    referee: "D. Orsato", refereeAvgCards: 5.1,
    tacticalEdge: "Derby — historically tight and card-heavy.",
  },
  {
    league: "BL1", home: "Bayern", away: "Bochum", dayOffset: 5, hourUtc: 14,
    referee: "D. Siebert", refereeAvgCards: 3.1,
    tacticalEdge: "Bochum concede the most shots in the division.",
  },
];

export function getDemoMatches(now: Date = new Date()): FootballMatch[] {
  const tables = new Map<string, StandingRow[]>();
  const tableFor = (code: string) => {
    if (!tables.has(code)) tables.set(code, getDemoStandings(code));
    return tables.get(code)!;
  };

  return DEMO_FIXTURES.map((f, idx) => {
    const table = tableFor(f.league);
    const homeRow = table.find((r) => r.team.name === f.home);
    const awayRow = table.find((r) => r.team.name === f.away);
    const homeStrength = homeRow ? strengthFromStanding(homeRow) : undefined;
    const awayStrength = awayRow ? strengthFromStanding(awayRow) : undefined;
    const prediction = predictMatch(f.home, f.away, homeStrength, awayStrength);

    const kickoff = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + f.dayOffset, f.hourUtc)
    );
    // Keep "today" fixtures in the future so the demo always shows upcoming games.
    if (kickoff.getTime() < now.getTime()) kickoff.setUTCDate(kickoff.getUTCDate() + 1);

    return {
      id: `demo-${idx + 1}`,
      homeTeam: f.home,
      awayTeam: f.away,
      homeCode: homeRow?.team.tla ?? f.home.slice(0, 3).toUpperCase(),
      awayCode: awayRow?.team.tla ?? f.away.slice(0, 3).toUpperCase(),
      league: leagueName(f.league),
      leagueCode: f.league,
      kickoff: kickoff.toISOString(),
      status: "scheduled",
      ...prediction,
      homeStrength,
      awayStrength,
      refereeName: f.referee,
      refereeAvgCards: f.refereeAvgCards,
      likelyScorers: f.likelyScorers ?? [],
      likelyCarded: f.likelyCarded ?? [],
      tacticalEdge: f.tacticalEdge,
    } satisfies FootballMatch;
  }).sort((a, b) => a.kickoff.localeCompare(b.kickoff));
}
