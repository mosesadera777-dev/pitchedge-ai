/**
 * The Odds API (v4) client for live pre-match 1X2 ("h2h") prices.
 *
 * Credits are scarce (500/month on the free plan; each odds call costs
 * markets × regions = 1 × 2 = 2 credits), so:
 *   - the sports list (free) is cached for 24 h and only *active* soccer keys are used;
 *   - odds are fetched per sport, only for leagues a jackpot actually needs, and cached
 *     for 45 min (served stale for up to 6 h if a refresh fails or credits run low);
 *   - the `x-requests-remaining` header is tracked and calls stop while CREDIT_RESERVE or
 *     fewer credits remain this month;
 *   - failures are negatively cached so a bad key can't burn credits on every request.
 *
 * The key is only ever read server-side from THE_ODDS_API_KEY and sent as the documented
 * `apiKey` query parameter; it is never logged or returned to the browser.
 */
import type { LayeredCache } from "./edge-cache";
import { normalizeTeamName, teamNamesMatch } from "./player-props";

export const ODDS_API_BASE_URL = "https://api.the-odds-api.com/v4";
export const ODDS_REGIONS = "eu,uk";
export const SPORTS_TTL_SECONDS = 24 * 3600;
export const ODDS_TTL_SECONDS = 45 * 60;
export const ODDS_STALE_SECONDS = 6 * 3600;
export const CREDIT_RESERVE = 40;
const TIMEOUT_MS = 8000;

export type OddsApiErrorKind = "config" | "credits" | "auth" | "upstream";

export class OddsApiError extends Error {
  constructor(message: string, readonly kind: OddsApiErrorKind) {
    super(message);
    this.name = "OddsApiError";
  }
}

export function getOddsApiKey(): string | undefined {
  const key = process.env.THE_ODDS_API_KEY?.trim();
  return key ? key : undefined;
}

/* ---------------- Types ---------------- */

export interface OddsSport {
  key: string;
  group?: string;
  title?: string;
  description?: string;
  active?: boolean;
  has_outrights?: boolean;
}

export interface OddsOutcome {
  name?: string;
  price?: number;
}

export interface OddsEvent {
  id?: string;
  sport_key?: string;
  commence_time?: string;
  home_team?: string;
  away_team?: string;
  bookmakers?: Array<{ key?: string; title?: string; markets?: Array<{ key?: string; outcomes?: OddsOutcome[] }> }>;
}

export interface Probs {
  home: number;
  draw: number;
  away: number;
}

/** Bookmaker consensus for one fixture. */
export interface MarketConsensus {
  eventId: string;
  sportKey: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  /** Average de-vigged probabilities across bookmakers (sums to 1). */
  probs: Probs;
  /** Average decimal prices across bookmakers. */
  averageOdds: { home: number; draw: number; away: number };
  /** Best available decimal prices. */
  bestOdds: { home: number; draw: number; away: number };
  bookmakers: number;
}

/* ---------------- League → sport key ---------------- */

/** football-data.org competition codes → The Odds API sport keys. */
export const SPORT_KEY_BY_CODE: Record<string, string> = {
  PL: "soccer_epl",
  PD: "soccer_spain_la_liga",
  BL1: "soccer_germany_bundesliga",
  SA: "soccer_italy_serie_a",
  FL1: "soccer_france_ligue_one",
  DED: "soccer_netherlands_eredivisie",
  PPL: "soccer_portugal_primeira_liga",
  ELC: "soccer_efl_champ",
  BSA: "soccer_brazil_campeonato",
  CL: "soccer_uefa_champs_league",
  // Lower divisions (football-data.org paid-tier codes, also used as hints).
  BL2: "soccer_germany_bundesliga2",
  SD: "soccer_spain_segunda_division",
  EL1: "soccer_england_league1",
  EL2: "soccer_england_league2",
};

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** "country|league" (normalised) → sport key, for leagues named the way API-Football and football-data.org name them. */
const SPORT_KEY_BY_LEAGUE: Record<string, string> = {
  "england|premier league": "soccer_epl",
  "england|championship": "soccer_efl_champ",
  "england|league one": "soccer_england_league1",
  "england|league two": "soccer_england_league2",
  "england|efl league one": "soccer_england_league1",
  "england|efl league two": "soccer_england_league2",
  "england|league 1": "soccer_england_league1",
  "england|league 2": "soccer_england_league2",
  "england|efl championship": "soccer_efl_champ",
  "spain|la liga": "soccer_spain_la_liga",
  "spain|primera division": "soccer_spain_la_liga",
  "spain|segunda division": "soccer_spain_segunda_division",
  "spain|la liga 2": "soccer_spain_segunda_division",
  "spain|laliga 2": "soccer_spain_segunda_division",
  "spain|laliga2": "soccer_spain_segunda_division",
  "spain|laliga hypermotion": "soccer_spain_segunda_division",
  "germany|bundesliga": "soccer_germany_bundesliga",
  "germany|2 bundesliga": "soccer_germany_bundesliga2",
  "germany|bundesliga 2": "soccer_germany_bundesliga2",
  "germany|3 liga": "soccer_germany_liga3",
  "italy|serie a": "soccer_italy_serie_a",
  "italy|serie b": "soccer_italy_serie_b",
  "france|ligue 1": "soccer_france_ligue_one",
  "france|ligue 2": "soccer_france_ligue_two",
  "netherlands|eredivisie": "soccer_netherlands_eredivisie",
  "portugal|primeira liga": "soccer_portugal_primeira_liga",
  "belgium|jupiler pro league": "soccer_belgium_first_div",
  "belgium|pro league": "soccer_belgium_first_div",
  "romania|liga i": "soccer_romania_liga_1",
  "romania|superliga": "soccer_romania_liga_1",
  "scotland|premiership": "soccer_spl",
  "turkey|super lig": "soccer_turkey_super_league",
  "greece|super league 1": "soccer_greece_super_league",
  "austria|bundesliga": "soccer_austria_bundesliga",
  "switzerland|super league": "soccer_switzerland_superleague",
  "denmark|superliga": "soccer_denmark_superliga",
  "norway|eliteserien": "soccer_norway_eliteserien",
  "sweden|allsvenskan": "soccer_sweden_allsvenskan",
  "poland|ekstraklasa": "soccer_poland_ekstraklasa",
  "usa|major league soccer": "soccer_usa_mls",
  "mexico|liga mx": "soccer_mexico_ligamx",
  "brazil|serie a": "soccer_brazil_campeonato",
  "brazil|campeonato brasileiro serie a": "soccer_brazil_campeonato",
  "argentina|liga profesional argentina": "soccer_argentina_primera_division",
};

/**
 * Competitions searched (cache first, then fetched within the per-analysis cap) for fixtures
 * whose league couldn't be identified or whose expected league didn't list them. Ordered by
 * how often they appear on jackpot slates; a fixture's country hint moves its country first.
 */
export const DISCOVERY_SPORTS: Array<{ key: string; country: string }> = [
  { key: "soccer_england_league1", country: "England" },
  { key: "soccer_england_league2", country: "England" },
  { key: "soccer_germany_bundesliga2", country: "Germany" },
  { key: "soccer_spain_segunda_division", country: "Spain" },
  { key: "soccer_efl_champ", country: "England" },
  { key: "soccer_italy_serie_b", country: "Italy" },
  { key: "soccer_france_ligue_two", country: "France" },
  { key: "soccer_belgium_first_div", country: "Belgium" },
  { key: "soccer_netherlands_eredivisie", country: "Netherlands" },
  { key: "soccer_portugal_primeira_liga", country: "Portugal" },
  { key: "soccer_romania_liga_1", country: "Romania" },
  { key: "soccer_spl", country: "Scotland" },
  { key: "soccer_turkey_super_league", country: "Turkey" },
  { key: "soccer_germany_liga3", country: "Germany" },
];

/**
 * Sport key for a league, if The Odds API currently lists it as active: the explicit
 * maps first, then a conservative fuzzy match that requires the country in the sport's
 * title/description and every word of the league name.
 */
export function sportKeyFor(
  league: { code?: string; name?: string; country?: string },
  active: OddsSport[]
): string | null {
  const activeKeys = new Set(active.map((s) => s.key));
  const direct =
    (league.code && SPORT_KEY_BY_CODE[league.code]) ||
    (league.name && league.country && SPORT_KEY_BY_LEAGUE[`${norm(league.country)}|${norm(league.name)}`]);
  if (direct) return activeKeys.has(direct) ? direct : null;
  if (!league.name || !league.country) return null;
  const country = norm(league.country);
  const words = norm(league.name).split(" ").filter((w) => w.length >= 2);
  const hit = active.find((s) => {
    const text = ` ${norm(`${s.title ?? ""} ${s.description ?? ""} ${s.key.replace(/_/g, " ")}`)} `;
    return text.includes(` ${country} `) && words.every((w) => text.includes(` ${w} `));
  });
  return hit?.key ?? null;
}

/** Active, non-outright soccer competitions from /v4/sports. */
export function activeSoccerSports(list: unknown): OddsSport[] {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (s): s is OddsSport =>
      typeof s === "object" && s !== null && typeof (s as OddsSport).key === "string" &&
      (s as OddsSport).key.startsWith("soccer_") && (s as OddsSport).active !== false && !(s as OddsSport).has_outrights
  );
}

/* ---------------- Odds maths ---------------- */

/** Proportional de-vig: 1/odds for each outcome, normalised to sum to 1. */
export function devig(home: number, draw: number, away: number): Probs | null {
  if (![home, draw, away].every((o) => Number.isFinite(o) && o > 1)) return null;
  const raw = [1 / home, 1 / draw, 1 / away];
  const sum = raw[0] + raw[1] + raw[2];
  return { home: raw[0] / sum, draw: raw[1] / sum, away: raw[2] / sum };
}

/** Bookmaker margin (overround) of a 1X2 book, e.g. 0.05 for 105%. */
export function overround(home: number, draw: number, away: number): number {
  return 1 / home + 1 / draw + 1 / away - 1;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Averages every bookmaker's de-vigged 1X2 for one event. Needs a full 3-way book. */
export function consensusFromEvent(e: OddsEvent): MarketConsensus | null {
  const home = e.home_team;
  const away = e.away_team;
  if (!home || !away || !e.commence_time) return null;
  const books: Array<{ h: number; d: number; a: number }> = [];
  for (const b of e.bookmakers ?? []) {
    const market = b.markets?.find((m) => m.key === "h2h");
    const price = (name: string) => market?.outcomes?.find((o) => o.name === name)?.price;
    const h = price(home);
    const d = price("Draw");
    const a = price(away);
    if (typeof h === "number" && typeof d === "number" && typeof a === "number" && devig(h, d, a)) books.push({ h, d, a });
  }
  if (books.length === 0) return null;
  const probs = books.map((b) => devig(b.h, b.d, b.a)!);
  const avg = (f: (x: Probs) => number) => probs.reduce((s, p) => s + f(p), 0) / probs.length;
  const mean = (f: (x: { h: number; d: number; a: number }) => number) => round2(books.reduce((s, b) => s + f(b), 0) / books.length);
  const p = { home: avg((x) => x.home), draw: avg((x) => x.draw), away: avg((x) => x.away) };
  const sum = p.home + p.draw + p.away;
  return {
    eventId: e.id ?? `${home}-${away}-${e.commence_time}`,
    sportKey: e.sport_key ?? "",
    homeTeam: home,
    awayTeam: away,
    commenceTime: e.commence_time,
    probs: { home: p.home / sum, draw: p.draw / sum, away: p.away / sum },
    averageOdds: { home: mean((b) => b.h), draw: mean((b) => b.d), away: mean((b) => b.a) },
    bestOdds: {
      home: Math.max(...books.map((b) => b.h)),
      draw: Math.max(...books.map((b) => b.d)),
      away: Math.max(...books.map((b) => b.a)),
    },
    bookmakers: books.length,
  };
}

/** Common suffixes/prefixes that differ between data providers ("FC", "CF", "AFC"…). */
const NOISE = new Set(["fc", "cf", "afc", "sc", "cd", "ac", "sv", "fk", "bk", "if", "ud", "rc", "club", "de"]);
const core = (name: string) => normalizeTeamName(name).split(" ").filter((w) => !NOISE.has(w)).join(" ");

export function sameTeam(a: string, b: string): boolean {
  if (teamNamesMatch(a, b)) return true;
  const x = core(a);
  const y = core(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  // Whole words only; 3-letter names ("PSV", "AZ ") only as the leading word ("PSV Eindhoven").
  return (short.length >= 4 && ` ${long} `.includes(` ${short} `)) || (short.length >= 3 && long.startsWith(`${short} `));
}

/** Finds the upcoming event for a fixture (same home and away team, kick-off in the future). */
export function findEvent(events: MarketConsensus[], home: string, away: string, now: Date): MarketConsensus | null {
  const upcoming = events
    .filter((e) => Date.parse(e.commenceTime) > now.getTime() - 3 * 3600_000)
    .sort((a, b) => a.commenceTime.localeCompare(b.commenceTime));
  return upcoming.find((e) => sameTeam(e.homeTeam, home) && sameTeam(e.awayTeam, away)) ?? null;
}

/* ---------------- Client ---------------- */

export interface OddsApiDeps {
  key: string | undefined;
  cache: LayeredCache;
  fetchImpl?: typeof fetch;
  creditReserve?: number;
}

interface CreditState {
  remaining: number;
  used: number | null;
}

const CREDIT_KEY = "odds:v1:credits";
const CREDIT_TTL = 35 * 86_400;
const FAIL_TTL: Record<OddsApiErrorKind, number> = { config: 3600, auth: 3600, credits: 6 * 3600, upstream: 15 * 60 };

export function createOddsApiClient(deps: OddsApiDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const reserve = deps.creditReserve ?? CREDIT_RESERVE;

  async function credits(): Promise<CreditState | null> {
    return (await deps.cache.get<CreditState>(CREDIT_KEY))?.value ?? null;
  }

  async function request<T>(path: string, query: Record<string, string>, spendsCredits: boolean): Promise<T> {
    if (!deps.key) throw new OddsApiError("THE_ODDS_API_KEY is not configured", "config");
    if (spendsCredits) {
      const c = await credits();
      if (c && c.remaining <= reserve) throw new OddsApiError("The Odds API monthly credits are nearly used up", "credits");
    }
    const qs = new URLSearchParams({ apiKey: deps.key, ...query });
    let res: Response;
    try {
      res = await fetchImpl(`${ODDS_API_BASE_URL}${path}?${qs.toString()}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new OddsApiError("The Odds API is unreachable", "upstream");
    }
    const remaining = Number.parseInt(res.headers.get("x-requests-remaining") ?? "", 10);
    const used = Number.parseInt(res.headers.get("x-requests-used") ?? "", 10);
    if (Number.isFinite(remaining)) {
      await deps.cache.set<CreditState>(CREDIT_KEY, { remaining, used: Number.isFinite(used) ? used : null }, CREDIT_TTL, CREDIT_TTL);
    }
    if (res.status === 401) throw new OddsApiError("The Odds API rejected the API key", "auth");
    if (res.status === 429) {
      const body = await res.text().catch(() => "");
      if (/OUT_OF_USAGE_CREDITS|quota/i.test(body)) {
        await deps.cache.set<CreditState>(CREDIT_KEY, { remaining: 0, used: null }, CREDIT_TTL, CREDIT_TTL);
        throw new OddsApiError("The Odds API monthly credits are used up", "credits");
      }
      throw new OddsApiError("The Odds API rate limit reached", "upstream");
    }
    if (!res.ok) throw new OddsApiError(`The Odds API responded ${res.status}`, "upstream");
    try {
      return (await res.json()) as T;
    } catch {
      throw new OddsApiError("The Odds API returned invalid JSON", "upstream");
    }
  }

  /** Active soccer competitions (free call), cached 24 h. */
  async function sports(): Promise<OddsSport[]> {
    const res = await deps.cache.getOrLoad(
      "odds:v1:sports",
      { ttlSeconds: SPORTS_TTL_SECONDS, staleSeconds: 7 * 86_400 },
      async () => activeSoccerSports(await request<unknown>("/sports/", {}, false))
    );
    return res.value;
  }

  /** Bookmaker consensus for every upcoming event in a competition (2 credits on a miss). */
  async function sportOdds(sportKey: string): Promise<{ events: MarketConsensus[]; fetchedAt: number; stale: boolean }> {
    if (!/^soccer_[a-z0-9_]{2,60}$/.test(sportKey)) throw new OddsApiError("Invalid sport key", "config");
    const failKey = `odds:v1:fail:${sportKey}`;
    const res = await deps.cache.getOrLoad(
      `odds:v1:h2h:${sportKey}`,
      { ttlSeconds: ODDS_TTL_SECONDS, staleSeconds: ODDS_STALE_SECONDS },
      async () => {
        const failed = await deps.cache.get<OddsApiErrorKind>(failKey);
        if (failed) throw new OddsApiError("Recently failed; backing off", failed.value);
        try {
          const raw = await request<OddsEvent[]>(`/sports/${sportKey}/odds/`, {
            regions: ODDS_REGIONS,
            markets: "h2h",
            oddsFormat: "decimal",
          }, true);
          return (Array.isArray(raw) ? raw : [])
            .map(consensusFromEvent)
            .filter((c): c is MarketConsensus => c !== null)
            .map((c) => ({ ...c, sportKey }));
        } catch (err) {
          const kind = err instanceof OddsApiError ? err.kind : "upstream";
          await deps.cache.set(failKey, kind, FAIL_TTL[kind], FAIL_TTL[kind]);
          throw err;
        }
      }
    );
    return { events: res.value, fetchedAt: res.storedAt, stale: res.state === "stale" };
  }

  /** Cached consensus for a competition (fresh or stale), without any upstream call. */
  async function cachedOdds(sportKey: string): Promise<{ events: MarketConsensus[]; stale: boolean } | null> {
    const hit = await deps.cache.get<MarketConsensus[]>(`odds:v1:h2h:${sportKey}`);
    return hit ? { events: hit.value, stale: hit.freshUntil <= Date.now() } : null;
  }

  return { sports, sportOdds, cachedOdds, credits };
}

export type OddsApiClient = ReturnType<typeof createOddsApiClient>;
