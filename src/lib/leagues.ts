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

/**
 * Every football-data.org free-tier competition with a league table. Fixtures from all of
 * these arrive in /matches, so each needs its table for real team ratings. Anything not
 * listed here (lower divisions, other countries) is looked up on API-Football instead.
 */
export const TABLE_COMPETITIONS: LeagueInfo[] = [
  ...LEAGUES,
  { code: "DED", name: "Eredivisie", country: "Netherlands" },
  { code: "PPL", name: "Primeira Liga", country: "Portugal" },
  { code: "ELC", name: "Championship", country: "England" },
  { code: "BSA", name: "Série A", country: "Brazil" },
];

export const TABLE_COMPETITION_CODES = new Set(TABLE_COMPETITIONS.map((l) => l.code));
