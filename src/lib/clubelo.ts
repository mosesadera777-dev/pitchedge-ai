/**
 * ClubElo (clubelo.com, free, no key) as an independent second opinion. Its `/Fixtures`
 * CSV gives, for upcoming European league fixtures, the probability of every goal
 * difference; summing them gives 1X2. ClubElo's ratings use every competition and many
 * seasons, so they are a useful cross-check early in a season or for promoted teams.
 *
 * Shown next to our forecast and logged with it (so the live track record can compare
 * the two later). Not a model input. The API is plain HTTP only.
 */
import type { LayeredCache } from "./edge-cache";
import { parseCsv } from "./fdcouk";
import { teamNamesMatch } from "./player-props";

export const CLUBELO_FIXTURES_URL = "http://api.clubelo.com/Fixtures";
const CACHE_KEY = "clubelo:fixtures:v1";
const FAIL_KEY = "clubelo:fail:v1";
const TTL = 6 * 3600;
const STALE = 24 * 3600;
const FAIL_TTL = 3600;
/** ClubElo is a hobby site; when it doesn't answer at all, wait longer before retrying. */
const OUTAGE_TTL = 6 * 3600;
const TIMEOUT_MS = 5000;
const DAY = 86_400_000;

export interface Probs {
  home: number;
  draw: number;
  away: number;
}

export interface ClubEloFixture {
  date: string; // YYYY-MM-DD
  country: string; // ClubElo code, e.g. "ENG"
  home: string;
  away: string;
  probs: Probs;
}

/** football-data.org competition codes → ClubElo country codes (domestic leagues only). */
export const CLUBELO_COUNTRY: Record<string, string> = {
  PL: "ENG",
  ELC: "ENG",
  PD: "ESP",
  BL1: "GER",
  SA: "ITA",
  FL1: "FRA",
  DED: "NED",
  PPL: "POR",
};

/** Parses the Fixtures CSV. Goal-difference columns look like `GD<-5`, `GD=-1`, `GD=0`, `GD>5`. */
export function parseClubEloFixtures(text: string): ClubEloFixture[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const idx = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const iDate = idx("date");
  const iCountry = idx("country");
  const iHome = idx("home");
  const iAway = idx("away");
  if ([iDate, iCountry, iHome, iAway].some((i) => i < 0)) return [];
  const gd = header
    .map((h, i) => {
      const m = h.trim().match(/^GD([<=>])(-?\d+)$/i);
      if (!m) return null;
      const v = Number(m[2]);
      // GD<-5 is a home loss, GD>5 a home win; GD=v is exactly v.
      const sign = m[1] === "<" ? -1 : m[1] === ">" ? 1 : Math.sign(v);
      return { i, sign };
    })
    .filter((x): x is { i: number; sign: number } => x !== null);
  if (gd.length < 3) return [];
  const out: ClubEloFixture[] = [];
  for (const r of rows) {
    const date = r[iDate]?.trim();
    const home = r[iHome]?.trim();
    const away = r[iAway]?.trim();
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !home || !away) continue;
    const p = { home: 0, draw: 0, away: 0 };
    for (const { i, sign } of gd) {
      const v = Number(r[i]);
      if (!Number.isFinite(v) || v < 0) continue;
      if (sign > 0) p.home += v;
      else if (sign < 0) p.away += v;
      else p.draw += v;
    }
    const total = p.home + p.draw + p.away;
    if (!(total > 0.9 && total < 1.1)) continue;
    out.push({
      date,
      country: (r[iCountry] ?? "").trim().toUpperCase(),
      home,
      away,
      probs: { home: p.home / total, draw: p.draw / total, away: p.away / total },
    });
  }
  return out;
}

/** ClubElo's forecast for one match: same country, within a day, and both names (or exactly one candidate on one name). */
export function findClubElo(
  fixtures: ClubEloFixture[],
  m: { leagueCode: string; kickoff: string; home: string[]; away: string[] }
): Probs | null {
  const country = CLUBELO_COUNTRY[m.leagueCode];
  const k = Date.parse(m.kickoff.slice(0, 10));
  if (!country || !Number.isFinite(k)) return null;
  const near = fixtures.filter((f) => f.country === country && Math.abs(Date.parse(f.date) - k) <= DAY);
  const isHome = (f: ClubEloFixture) => m.home.some((n) => teamNamesMatch(f.home, n));
  const isAway = (f: ClubEloFixture) => m.away.some((n) => teamNamesMatch(f.away, n));
  const both = near.filter((f) => isHome(f) && isAway(f));
  if (both.length === 1) return both[0].probs;
  if (both.length > 1) return null;
  const one = near.filter((f) => isHome(f) || isAway(f));
  return one.length === 1 ? one[0].probs : null;
}

export interface ClubEloDeps {
  cache: LayeredCache;
  fetchImpl?: typeof fetch;
}

/** Upcoming ClubElo fixtures (cached 6 h). Never throws; [] when unavailable. */
export async function getClubEloFixtures(deps: ClubEloDeps): Promise<ClubEloFixture[]> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (await deps.cache.get(FAIL_KEY)) return (await deps.cache.get<ClubEloFixture[]>(CACHE_KEY))?.value ?? [];
  try {
    const { value } = await deps.cache.getOrLoad(CACHE_KEY, { ttlSeconds: TTL, staleSeconds: STALE }, async () => {
      const res = await fetchImpl(CLUBELO_FIXTURES_URL, { headers: { Accept: "text/csv" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`ClubElo HTTP ${res.status}`);
      const rows = parseClubEloFixtures(await res.text());
      if (!rows.length) throw new Error("ClubElo: no fixtures parsed");
      return rows;
    });
    return value;
  } catch (err) {
    // Unreachable (timeout / network) is ClubElo's outage, not ours: log a warning (not
    // forwarded to Sentry) and back off for longer. Bad responses stay errors.
    const outage = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError" || err instanceof TypeError);
    if (outage) console.warn("[clubelo] unreachable, retrying in 6 h:", err.name);
    else console.error("[clubelo] fixtures unavailable:", err);
    await deps.cache.set(FAIL_KEY, true, outage ? OUTAGE_TTL : FAIL_TTL, 0);
    return [];
  }
}
