import type { PredictionResult, SavedPrediction } from "../types/football";

export const RESULTS: PredictionResult[] = ["PENDING", "WON", "LOST", "VOID"];

export function isPredictionResult(v: unknown): v is PredictionResult {
  return typeof v === "string" && (RESULTS as string[]).includes(v);
}

/** Net units for a settled pick at a flat stake. */
export function netUnitsFor(result: PredictionResult, odds: number, stake: number): number {
  if (result === "WON") return Number((stake * (odds - 1)).toFixed(2));
  if (result === "LOST") return -stake;
  return 0;
}

export interface TierStats {
  tier: string;
  settled: number;
  won: number;
  hitRate: number | null;
}

export interface TrackRecord {
  total: number;
  pending: number;
  won: number;
  lost: number;
  void: number;
  settled: number; // won + lost
  hitRate: number | null; // % of won among won+lost
  netUnits: number;
  staked: number;
  roi: number | null; // % return on units staked
  avgConfidence: number | null;
  byTier: TierStats[];
  cumulative: Array<{ n: number; label: string; net: number }>;
}

const round = (v: number, dp = 1) => Number(v.toFixed(dp));

export function computeTrackRecord(rows: SavedPrediction[]): TrackRecord {
  const won = rows.filter((r) => r.result === "WON");
  const lost = rows.filter((r) => r.result === "LOST");
  const settledRows = [...won, ...lost];
  const netUnits = rows.reduce((s, r) => s + (Number.isFinite(r.net_units) ? r.net_units : 0), 0);
  const staked = settledRows.reduce((s, r) => s + r.stake_units, 0);

  const tiers = new Map<string, TierStats>();
  for (const r of settledRows) {
    const t = tiers.get(r.tier) ?? { tier: r.tier, settled: 0, won: 0, hitRate: null };
    t.settled += 1;
    if (r.result === "WON") t.won += 1;
    tiers.set(r.tier, t);
  }
  for (const t of tiers.values()) t.hitRate = round((t.won / t.settled) * 100);

  const chronological = [...rows]
    .filter((r) => r.result === "WON" || r.result === "LOST")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  let running = 0;
  const cumulative = chronological.map((r, i) => {
    running += r.net_units;
    return { n: i + 1, label: r.match_label, net: round(running, 2) };
  });

  return {
    total: rows.length,
    pending: rows.filter((r) => r.result === "PENDING").length,
    won: won.length,
    lost: lost.length,
    void: rows.filter((r) => r.result === "VOID").length,
    settled: settledRows.length,
    hitRate: settledRows.length ? round((won.length / settledRows.length) * 100) : null,
    netUnits: round(netUnits, 2),
    staked,
    roi: staked > 0 ? round((netUnits / staked) * 100) : null,
    avgConfidence: rows.length
      ? round(rows.reduce((s, r) => s + r.confidence, 0) / rows.length)
      : null,
    byTier: [...tiers.values()].sort((a, b) => b.settled - a.settled),
    cumulative,
  };
}

/** Converts a raw DB row (NUMERIC columns arrive as strings) into a typed prediction. */
export function normalizeRow(r: Record<string, unknown>): SavedPrediction {
  const n = (v: unknown) => {
    const x = typeof v === "number" ? v : Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  const iso = (v: unknown) =>
    v instanceof Date ? v.toISOString() : typeof v === "string" ? v : null;
  return {
    id: n(r.id),
    match_id: typeof r.match_id === "string" ? r.match_id : null,
    match_label: String(r.match_label ?? ""),
    league: String(r.league ?? ""),
    tier: String(r.tier ?? ""),
    ai_assessment: String(r.ai_assessment ?? ""),
    odds: n(r.odds),
    stake_units: n(r.stake_units),
    confidence: n(r.confidence),
    result: isPredictionResult(r.result) ? r.result : "PENDING",
    net_units: n(r.net_units),
    kickoff: iso(r.kickoff),
    created_at: iso(r.created_at) ?? new Date(0).toISOString(),
  };
}

export interface NewPredictionInput {
  match_id: string | null;
  match_label: string;
  league: string;
  tier: string;
  ai_assessment: string;
  odds: number;
  stake_units: number;
  confidence: number;
  kickoff: string | null;
}

const NEW_PREDICTION_KEYS = [
  "match_id", "match_label", "league", "tier", "ai_assessment",
  "odds", "stake_units", "confidence", "kickoff",
];

/** Validates a POST body. Returns either the clean input or a list of problems. */
export function parseNewPrediction(
  body: unknown
): { ok: true; value: NewPredictionInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: ["body must be a JSON object"] };
  }
  const b = body as Record<string, unknown>;
  const unknown = Object.keys(b).filter((k) => !NEW_PREDICTION_KEYS.includes(k));
  if (unknown.length) errors.push(`unknown field(s): ${unknown.slice(0, 5).join(", ")}`);
  const str = (key: string, max: number, required = true): string | null => {
    const v = b[key];
    if (v === undefined || v === null || v === "") {
      if (required) errors.push(`${key} is required`);
      return null;
    }
    if (typeof v !== "string" || v.length > max) {
      errors.push(`${key} must be a string of at most ${max} characters`);
      return null;
    }
    return v.trim();
  };
  const numIn = (key: string, min: number, max: number): number => {
    const v = b[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
      errors.push(`${key} must be a number between ${min} and ${max}`);
      return 0;
    }
    return v;
  };

  const value: NewPredictionInput = {
    match_id: str("match_id", 64, false),
    match_label: str("match_label", 160) ?? "",
    league: str("league", 80) ?? "",
    tier: str("tier", 40) ?? "",
    ai_assessment: str("ai_assessment", 160) ?? "",
    odds: Number(numIn("odds", 1.01, 1000).toFixed(2)),
    stake_units: Math.round(numIn("stake_units", 0, 100)),
    confidence: Math.round(numIn("confidence", 0, 100)),
    kickoff: null,
  };
  const kickoff = str("kickoff", 40, false);
  if (kickoff) {
    if (Number.isNaN(Date.parse(kickoff))) errors.push("kickoff must be an ISO date");
    else value.kickoff = new Date(kickoff).toISOString();
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

const MAX_DB_ID = 2_147_483_647;

/** Strictly parses a positive integer id (number, or digit-only string from a query). */
export function parseId(v: unknown): number | null {
  if (typeof v === "string" && !/^[1-9]\d{0,9}$/.test(v)) return null;
  const id = typeof v === "string" ? Number(v) : v;
  return typeof id === "number" && Number.isInteger(id) && id > 0 && id <= MAX_DB_ID ? id : null;
}

/** Validates a PATCH body: exactly { id, result }. */
export function parseSettlement(
  body: unknown
): { ok: true; value: { id: number; result: PredictionResult } } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object." };
  }
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== "id" && k !== "result")) {
    return { ok: false, error: "Only id and result may be sent." };
  }
  const id = typeof b.id === "number" ? parseId(b.id) : null;
  if (!id || !isPredictionResult(b.result)) {
    return { ok: false, error: "Body must include a numeric id and result of PENDING, WON, LOST or VOID." };
  }
  return { ok: true, value: { id, result: b.result } };
}
