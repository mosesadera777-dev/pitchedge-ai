export interface LeagueInfo {
  code: string;
  name: string;
  country: string;
}

/** Competitions available on the football-data.org free tier that have a league table. */
export const LEAGUES: LeagueInfo[] = [
  { code: "PL", name: "Premier League", country: "England" },
  { code: "PD", name: "La Liga", country: "Spain" },
  { code: "BL1", name: "Bundesliga", country: "Germany" },
  { code: "SA", name: "Serie A", country: "Italy" },
  { code: "FL1", name: "Ligue 1", country: "France" },
];

export const LEAGUE_CODES = new Set(LEAGUES.map((l) => l.code));

export function isLeagueCode(code: string): boolean {
  return LEAGUE_CODES.has(code);
}

export function leagueName(code: string): string {
  return LEAGUES.find((l) => l.code === code)?.name ?? code;
}
