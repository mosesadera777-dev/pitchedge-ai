import "server-only";
import { fetchCompetitionTables, type CompetitionTables } from "./football-data";
import { getSharedCache } from "./shared-cache";

const TTL_SECONDS = 3600;
const STALE_SECONDS = 24 * 3600;

/**
 * Overall + home/away tables for a football-data.org competition, in the shared cache
 * (memory → Cache API → optional KV), so tables are fetched about once an hour per
 * cache scope rather than once per instance. Served stale for a day if the upstream
 * fails. Returns null when the table can't be loaded at all.
 */
export async function getCompetitionTables(code: string): Promise<CompetitionTables | null> {
  try {
    const res = await getSharedCache().getOrLoad(
      `fd:tables:v1:${code}`,
      { ttlSeconds: TTL_SECONDS, staleSeconds: STALE_SECONDS },
      () => fetchCompetitionTables(code)
    );
    return res.value;
  } catch (err) {
    console.error(`[standings] ${code} unavailable:`, err);
    return null;
  }
}
