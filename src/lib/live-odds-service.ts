import "server-only";
import {
  DISCOVERY_SPORTS,
  OddsApiError,
  createOddsApiClient,
  findEvent,
  getOddsApiKey,
  sportKeyFor,
  type MarketConsensus,
  type OddsApiClient,
  type OddsSport,
} from "./odds-api";
import { marketMove, snapshotKey, snapshotTtl, type MarketMove, type OddsSnapshot } from "./odds-movement";
import type { LayeredCache } from "./edge-cache";
import { getSharedCache } from "./shared-cache";

/** Most competitions whose odds one analysis may fetch (each uncached one costs 2 credits). */
export const MAX_SPORTS_PER_ANALYSIS = 6;

export interface LeagueHint {
  code?: string;
  name?: string;
  country?: string;
}

export interface OddsFixture {
  home: string;
  away: string;
  /** Leagues the fixture is probably in (fixture list, then each team's table). */
  leagues: LeagueHint[];
}

export interface LiveOddsMatch extends MarketConsensus {
  /** Competition name from The Odds API, e.g. "League 1". */
  sportTitle: string;
  /** True when served from cache past its 45-minute freshness (upstream failed or credits low). */
  stale: boolean;
  /** Change since the first consensus we recorded for this event, if we have one. */
  movement?: MarketMove;
}

export interface LiveOddsResult {
  /** One entry per fixture, in order. */
  matches: Array<LiveOddsMatch | null>;
  /** Set when live odds couldn't be used at all. */
  unavailable?: string;
  /** Competitions that couldn't be loaded, with a short reason. */
  failures: string[];
  sportsFetched: string[];
}

export function getOddsApiClient(): OddsApiClient | null {
  const key = getOddsApiKey();
  return key ? createOddsApiClient({ key, cache: getSharedCache() }) : null;
}

const reasonOf = (err: unknown) =>
  err instanceof OddsApiError
    ? err.kind === "credits"
      ? "monthly odds credits nearly used up"
      : err.kind === "auth"
        ? "THE_ODDS_API_KEY was rejected"
        : "odds provider unavailable"
    : "odds provider unavailable";

/**
 * Live 1X2 consensus for each fixture. Fetches only the competitions the fixtures need
 * (at most MAX_SPORTS_PER_ANALYSIS); fixtures whose league is unknown are searched for in
 * the lower divisions listed in DISCOVERY_SPORTS while the per-analysis cap allows.
 */
export async function loadLiveOdds(
  fixtures: OddsFixture[],
  client: OddsApiClient | null,
  now: Date,
  maxSports = MAX_SPORTS_PER_ANALYSIS
): Promise<LiveOddsResult> {
  const empty = (unavailable: string): LiveOddsResult => ({ matches: fixtures.map(() => null), unavailable, failures: [], sportsFetched: [] });
  if (!client) return empty("THE_ODDS_API_KEY is not configured");
  if (fixtures.length === 0) return { matches: [], failures: [], sportsFetched: [] };

  let active: OddsSport[];
  try {
    active = await client.sports();
  } catch (err) {
    return empty(reasonOf(err));
  }
  const titles = new Map(active.map((s) => [s.key, s.title ?? s.key]));
  const candidates = fixtures.map((f) => [...new Set(f.leagues.map((l) => sportKeyFor(l, active)).filter((k): k is string => Boolean(k)))]);

  const events = new Map<string, { events: MarketConsensus[]; stale: boolean }>();
  const failures: string[] = [];
  const fetchSports = async (keys: string[]) => {
    const settled = await Promise.allSettled(keys.map((k) => client.sportOdds(k)));
    settled.forEach((r, i) => {
      if (r.status === "fulfilled") events.set(keys[i], { events: r.value.events, stale: r.value.stale });
      else failures.push(`${titles.get(keys[i]) ?? keys[i]}: ${reasonOf(r.reason)}`);
    });
  };

  const wanted = [...new Set(candidates.flat())];
  const first = wanted.slice(0, maxSports);
  await fetchSports(first);
  if (wanted.length > first.length) failures.push(`${wanted.length - first.length} more competition(s) skipped to save odds credits`);

  const results: Array<LiveOddsMatch | null> = fixtures.map(() => null);
  const tryMatch = (i: number, keys: string[]) => {
    for (const key of keys) {
      const hit = events.get(key);
      const ev = hit && findEvent(hit.events, fixtures[i].home, fixtures[i].away, now);
      if (ev) {
        results[i] = { ...ev, sportTitle: titles.get(key) ?? key, stale: hit.stale };
        return;
      }
    }
  };
  fixtures.forEach((_, i) => tryMatch(i, [...candidates[i], ...events.keys()]));

  // Not found where expected (or league unknown): search the lower divisions. Competitions
  // already in the cache are free, so all of those are checked first; then uncached ones are
  // fetched one at a time, the fixtures' own countries first, within the per-analysis cap.
  const unmatched = () => fixtures.map((_, i) => i).filter((i) => !results[i]);
  const discovery = DISCOVERY_SPORTS.filter((d) => titles.has(d.key) && !events.has(d.key));
  for (const d of discovery) {
    if (!unmatched().length) break;
    const cached = await client.cachedOdds(d.key);
    if (!cached) continue;
    events.set(d.key, cached);
    for (const i of unmatched()) tryMatch(i, [d.key]);
  }
  const countries = () => new Set(unmatched().flatMap((i) => fixtures[i].leagues.map((l) => l.country).filter(Boolean)));
  let budget = maxSports - first.length;
  while (unmatched().length && budget > 0) {
    const wantedCountries = countries();
    const next =
      discovery.find((d) => !events.has(d.key) && wantedCountries.has(d.country)) ?? discovery.find((d) => !events.has(d.key));
    if (!next) break;
    budget--;
    await fetchSports([next.key]);
    if (!events.has(next.key)) events.set(next.key, { events: [], stale: false }); // failed: don't retry it here
    for (const i of unmatched()) tryMatch(i, [next.key]);
  }

  await attachMovement(results, getSharedCache(), now);
  return { matches: results, failures: [...new Set(failures)], sportsFetched: [...events.keys()] };
}

/**
 * Records the first fresh consensus seen for each event and attaches the move since then.
 * Stale (cached-past-freshness) prices are never recorded as an opening.
 */
export async function attachMovement(matches: Array<LiveOddsMatch | null>, cache: LayeredCache, now: Date): Promise<void> {
  await Promise.all(
    matches.map(async (m) => {
      if (!m) return;
      try {
        const key = snapshotKey(m.eventId);
        const first = (await cache.get<OddsSnapshot>(key))?.value;
        if (first) {
          m.movement = marketMove(first, m.probs);
        } else if (!m.stale) {
          const ttl = snapshotTtl(m.commenceTime, now);
          await cache.set(key, { probs: m.probs, seenAt: now.toISOString(), bookmakers: m.bookmakers } satisfies OddsSnapshot, ttl, 0);
        }
      } catch {
        // Movement is optional; a cache failure must not lose the odds.
      }
    })
  );
}
