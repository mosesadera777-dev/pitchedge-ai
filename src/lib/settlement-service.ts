import "server-only";
import { getDb } from "./db";
import { fetchMatchResults, type RawFixture } from "./football-data";
import {
  fixtureVerdict,
  footballDataId,
  gradeMarket,
  gradeSlipLegs,
  parsePickText,
  splitMatchLabel,
  summarizeArchive,
  tallyLegs,
  type ArchivedSlip,
  type LegGrade,
  type Outcome,
  type RecentSlipsResponse,
} from "./settlement";
import type { Slip } from "./slips";
import { netUnitsFor } from "./track-record";

/** Tagged-template SQL client (the Neon client, or a fake in tests). */
export type Sql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<Record<string, unknown>[]>;

export interface SettlementDeps {
  sql?: Sql;
  fetchResults?: (ids: number[]) => Promise<Map<number, RawFixture>>;
  now?: () => Date;
}

const resolve = (deps: SettlementDeps) => ({
  sql: deps.sql ?? (getDb() as unknown as Sql),
  fetchResults: deps.fetchResults ?? fetchMatchResults,
  now: (deps.now ?? (() => new Date()))(),
});

/** A fixture is only worth asking about once it could plausibly have finished. */
const MIN_MINUTES_AFTER_KICKOFF = 115;
const MAX_PICKS_PER_RUN = 100;

const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString() : typeof v === "string" && v ? v : null;
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/* ---------------- Tracked picks ---------------- */

export interface SettledPick {
  id: number;
  matchLabel: string;
  pick: string;
  result: Outcome;
  score: string | null;
  netUnits: number;
}

export interface AutoSettleSummary {
  checked: number;
  settled: SettledPick[];
  won: number;
  lost: number;
  void: number;
  stillPending: number;
  /** Picks whose text could not be mapped to a gradeable market — settle these manually. */
  needsManual: Array<{ id: number; matchLabel: string; pick: string; reason: string }>;
  slips: { checked: number; graded: number };
}

/**
 * Settles every pending tracked pick whose fixture has an official result. Picks on demo
 * fixtures, or whose wording can't be parsed, are reported for manual settlement.
 */
export async function autoSettlePredictions(deps: SettlementDeps = {}): Promise<AutoSettleSummary> {
  const { sql, fetchResults, now } = resolve(deps);
  const cutoff = new Date(now.getTime() - MIN_MINUTES_AFTER_KICKOFF * 60_000).toISOString();

  const rows = await sql`
    SELECT id, match_id, match_label, ai_assessment, odds, stake_units, kickoff
    FROM predictions
    WHERE result = 'PENDING' AND (kickoff IS NULL OR kickoff <= ${cutoff})
    ORDER BY kickoff ASC NULLS LAST
    LIMIT ${MAX_PICKS_PER_RUN}
  `;

  const summary: AutoSettleSummary = {
    checked: rows.length,
    settled: [],
    won: 0,
    lost: 0,
    void: 0,
    stillPending: 0,
    needsManual: [],
    slips: { checked: 0, graded: 0 },
  };

  const candidates: Array<{
    id: number;
    fdId: number;
    label: string;
    pick: string;
    odds: number;
    stake: number;
    kickoff: string | null;
    market: NonNullable<ReturnType<typeof parsePickText>>;
  }> = [];

  for (const r of rows) {
    const id = num(r.id);
    const label = String(r.match_label ?? "");
    const pick = String(r.ai_assessment ?? "");
    const fdId = footballDataId(typeof r.match_id === "string" ? r.match_id : null);
    if (fdId === null) {
      summary.needsManual.push({ id, matchLabel: label, pick, reason: "Not linked to a live fixture (demo or manual entry)." });
      continue;
    }
    const teams = splitMatchLabel(label);
    const market = teams ? parsePickText(pick, teams.home, teams.away) : null;
    if (!market) {
      summary.needsManual.push({ id, matchLabel: label, pick, reason: "Pick wording could not be graded automatically." });
      continue;
    }
    candidates.push({ id, fdId, label, pick, odds: num(r.odds), stake: num(r.stake_units), kickoff: iso(r.kickoff), market });
  }

  if (candidates.length > 0) {
    const results = await fetchResults(candidates.map((c) => c.fdId));
    for (const c of candidates) {
      const fixture = results.get(c.fdId);
      if (!fixture) {
        summary.stillPending += 1;
        continue;
      }
      const verdict = fixtureVerdict(fixture, c.kickoff, now);
      if (verdict.state === "pending") {
        summary.stillPending += 1;
        continue;
      }
      const result: Outcome = verdict.state === "final" ? gradeMarket(c.market, verdict.score) : "VOID";
      const net = netUnitsFor(result, c.odds, c.stake);
      // Guard on PENDING so a concurrent manual settlement is never overwritten.
      const updated = await sql`
        UPDATE predictions
        SET result = ${result}, net_units = ${net}, settled_at = ${now.toISOString()}
        WHERE id = ${c.id} AND result = 'PENDING'
        RETURNING id
      `;
      if (updated.length === 0) continue;
      summary.settled.push({
        id: c.id,
        matchLabel: c.label,
        pick: c.pick,
        result,
        score: verdict.state === "final" ? `${verdict.score.home}–${verdict.score.away}` : null,
        netUnits: net,
      });
      if (result === "WON") summary.won += 1;
      else if (result === "LOST") summary.lost += 1;
      else summary.void += 1;
    }
  }

  return summary;
}

/* ---------------- Slip archive ---------------- */

type StoredSlip = Slip & { generatedAt: string };

const lastKickoff = (slip: Slip): string | null => {
  const times = slip.legs.map((l) => Date.parse(l.kickoff)).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
};

/**
 * Persists a live slip the first time it is generated for its day / week and returns the
 * canonical snapshot. If another instance archived one first, that one wins, so every
 * visitor (and the archive) sees the same selections. Empty slips are not archived.
 */
export async function archiveSlip(slip: StoredSlip, deps: SettlementDeps = {}): Promise<StoredSlip> {
  if (slip.legs.length === 0) return slip;
  const { sql } = resolve(deps);
  const inserted = await sql`
    INSERT INTO slip_snapshots (kind, period_key, slip, legs_total, generated_at, last_kickoff)
    VALUES (${slip.kind}, ${slip.key}, ${JSON.stringify(slip)}::jsonb, ${slip.legs.length},
            ${slip.generatedAt}, ${lastKickoff(slip)})
    ON CONFLICT (kind, period_key) DO NOTHING
    RETURNING id
  `;
  if (inserted.length > 0) return slip;
  const existing = await sql`
    SELECT slip FROM slip_snapshots WHERE kind = ${slip.kind} AND period_key = ${slip.key}
  `;
  const stored = existing[0]?.slip as StoredSlip | undefined;
  return stored && Array.isArray(stored.legs) ? stored : slip;
}

/** How often public reads may trigger an upstream results check for the archive. */
export const ARCHIVE_CHECK_INTERVAL_MINUTES = 15;
const MAX_SLIPS_PER_GRADING = 20;

/**
 * Grades pending archived slips whose fixtures should have finished. Each slip is first
 * "claimed" by bumping last_checked_at atomically, so concurrent readers can't trigger
 * duplicate upstream calls and the archive costs at most one batch every
 * {@link ARCHIVE_CHECK_INTERVAL_MINUTES} minutes. `force` (admin) skips the interval.
 */
export async function gradeArchivedSlips(
  deps: SettlementDeps = {},
  options: { force?: boolean } = {}
): Promise<{ checked: number; graded: number }> {
  const { sql, fetchResults, now } = resolve(deps);
  const nowIso = now.toISOString();
  const staleBefore = options.force
    ? nowIso
    : new Date(now.getTime() - ARCHIVE_CHECK_INTERVAL_MINUTES * 60_000).toISOString();
  const firstFinish = new Date(now.getTime() - MIN_MINUTES_AFTER_KICKOFF * 60_000).toISOString();

  const claimed = await sql`
    UPDATE slip_snapshots SET last_checked_at = ${nowIso}
    WHERE id IN (
      SELECT id FROM slip_snapshots
      WHERE status = 'PENDING'
        AND (last_checked_at IS NULL OR last_checked_at <= ${staleBefore})
        AND generated_at <= ${firstFinish}
      ORDER BY generated_at ASC
      LIMIT ${MAX_SLIPS_PER_GRADING}
    )
    RETURNING id, slip, leg_results
  `;
  if (claimed.length === 0) return { checked: 0, graded: 0 };

  const slips = claimed.map((r) => ({
    id: num(r.id),
    slip: r.slip as Slip,
    prior: (Array.isArray(r.leg_results) ? r.leg_results : []) as LegGrade[],
  }));
  const due = (s: (typeof slips)[number]) =>
    s.slip.legs
      .filter((l, i) => (s.prior[i]?.result ?? "PENDING") === "PENDING" && Date.parse(l.kickoff) <= Date.parse(firstFinish))
      .map((l) => footballDataId(l.matchId))
      .filter((id): id is number => id !== null);
  const ids = slips.flatMap(due);
  // No upstream call when nothing is due; stale legs can still be voided below.
  const results = ids.length > 0 ? await fetchResults(ids) : new Map<number, RawFixture>();
  let graded = 0;
  for (const s of slips) {
    const grades = gradeSlipLegs(s.slip.legs, s.prior, results, now);
    const tally = tallyLegs(grades);
    await sql`
      UPDATE slip_snapshots
      SET leg_results = ${JSON.stringify(grades)}::jsonb,
          legs_won = ${tally.won}, legs_lost = ${tally.lost}, legs_void = ${tally.void},
          status = ${tally.status},
          graded_at = ${tally.status === "PENDING" ? null : nowIso}
      WHERE id = ${s.id}
    `;
    if (grades.some((g, i) => g.result !== (s.prior[i]?.result ?? "PENDING"))) graded += 1;
  }
  return { checked: slips.length, graded };
}

export function toArchivedSlip(r: Record<string, unknown>): ArchivedSlip | null {
  const slip = r.slip as Slip | undefined;
  if (!slip || !Array.isArray(slip.legs)) return null;
  const grades = (Array.isArray(r.leg_results) ? r.leg_results : []) as LegGrade[];
  const legs = slip.legs.map((l, i) => ({
    ...l,
    result: grades[i]?.result ?? "PENDING",
    finalScore: grades[i]?.finalScore ?? null,
    ...(grades[i]?.note ? { note: grades[i].note } : {}),
  }));
  return {
    id: num(r.id),
    kind: slip.kind === "weekly" ? "weekly" : "daily",
    key: String(r.period_key ?? slip.key),
    title: slip.title,
    windowLabel: slip.windowLabel,
    generatedAt: iso(r.generated_at) ?? new Date(0).toISOString(),
    gradedAt: iso(r.graded_at),
    combinedProbability: num(slip.combinedProbability),
    combinedFairOdds: num(slip.combinedFairOdds),
    legs,
    tally: tallyLegs(legs),
  };
}

export const RECENT_DAILY = 14;
export const RECENT_WEEKLY = 8;

/** Recent archived slips with their grades (grading lazily when a check is due). */
export async function getRecentSlips(deps: SettlementDeps = {}): Promise<RecentSlipsResponse> {
  const { sql, now } = resolve(deps);
  try {
    await gradeArchivedSlips(deps);
  } catch (err) {
    // Grading is best-effort: an upstream hiccup must not hide the archive.
    console.error("[slips-archive] grading failed:", err);
  }
  const rows = await sql`
    (SELECT id, kind, period_key, slip, leg_results, generated_at, graded_at
       FROM slip_snapshots WHERE kind = 'daily' ORDER BY generated_at DESC LIMIT ${RECENT_DAILY})
    UNION ALL
    (SELECT id, kind, period_key, slip, leg_results, generated_at, graded_at
       FROM slip_snapshots WHERE kind = 'weekly' ORDER BY generated_at DESC LIMIT ${RECENT_WEEKLY})
  `;
  const slips = rows
    .map(toArchivedSlip)
    .filter((s): s is ArchivedSlip => s !== null)
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return {
    configured: true,
    generatedAt: now.toISOString(),
    slips,
    summary: {
      daily: summarizeArchive(slips.filter((s) => s.kind === "daily")),
      weekly: summarizeArchive(slips.filter((s) => s.kind === "weekly")),
    },
  };
}
