/**
 * Odds movement from our own snapshots: the first live consensus we saw for an event vs
 * the current one. Display and flagging only — there is no labelled history to show
 * that movement improves the forecast, so it never changes probabilities.
 */
import type { Probs } from "./odds-api";

/** Moves of at least this much (in probability) are flagged. */
export const MOVE_FLAG = 0.05;

export interface OddsSnapshot {
  probs: Probs;
  seenAt: string;
  bookmakers: number;
}

export interface MarketMove {
  /** First consensus we recorded. */
  opening: Probs;
  openedAt: string;
  /** Outcome whose probability changed most, and by how much (current − opening). */
  biggest: { outcome: "home" | "draw" | "away"; change: number };
  flagged: boolean;
}

export const snapshotKey = (eventId: string) => `odds:first:v1:${eventId}`;

/** Snapshot lifetime: until a day after kickoff, between 1 hour and 14 days. */
export function snapshotTtl(commenceTime: string, now: Date): number {
  const s = Math.round((Date.parse(commenceTime) - now.getTime()) / 1000) + 86400;
  return Math.min(14 * 86400, Math.max(3600, Number.isFinite(s) ? s : 3600));
}

export function marketMove(opening: OddsSnapshot, current: Probs): MarketMove {
  const outcomes = ["home", "draw", "away"] as const;
  const outcome = outcomes.reduce((best, o) =>
    Math.abs(current[o] - opening.probs[o]) > Math.abs(current[best] - opening.probs[best]) ? o : best
  );
  const change = current[outcome] - opening.probs[outcome];
  return { opening: opening.probs, openedAt: opening.seenAt, biggest: { outcome, change }, flagged: Math.abs(change) >= MOVE_FLAG };
}
