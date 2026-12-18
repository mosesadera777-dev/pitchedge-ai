/**
 * Pure result-grading logic shared by tracked-pick auto-settlement and the slip archive.
 * No I/O here: callers fetch official scores and persist the outcome.
 */
import type { Slip, SlipLeg, SlipMarket } from "./slips";

export type Outcome = "WON" | "LOST" | "VOID";

/** A bettable market in a normalised form that can be graded from a full-time score. */
export type Market =
  | { kind: "1X2"; pick: "HOME" | "DRAW" | "AWAY" }
  | { kind: "DOUBLE_CHANCE"; pick: "1X" | "X2" | "12" }
  | { kind: "DRAW_NO_BET"; pick: "HOME" | "AWAY" }
  | { kind: "TOTAL_GOALS"; side: "OVER" | "UNDER"; line: number }
  | { kind: "BTTS"; yes: boolean };

export interface FinalScore {
  home: number;
  away: number;
}

/** Grades a market against the official full-time (90-minute) score. */
export function gradeMarket(market: Market, score: FinalScore): Outcome {
  const { home, away } = score;
  const result = home > away ? "HOME" : home < away ? "AWAY" : "DRAW";
  switch (market.kind) {
    case "1X2":
      return market.pick === result ? "WON" : "LOST";
    case "DOUBLE_CHANCE": {
      const covers = { "1X": ["HOME", "DRAW"], X2: ["DRAW", "AWAY"], "12": ["HOME", "AWAY"] }[market.pick];
      return covers.includes(result) ? "WON" : "LOST";
    }
    case "DRAW_NO_BET":
      if (result === "DRAW") return "VOID";
      return market.pick === result ? "WON" : "LOST";
    case "TOTAL_GOALS": {
      const total = home + away;
      // Whole-number lines refund on an exact hit (a "push").
      if (total === market.line) return "VOID";
      const over = total > market.line;
      return (market.side === "OVER") === over ? "WON" : "LOST";
    }
    case "BTTS": {
      const both = home > 0 && away > 0;
      return both === market.yes ? "WON" : "LOST";
    }
  }
}

/** The slip builder's market codes map one-to-one onto gradeable markets. */
export function slipMarketToMarket(m: SlipMarket): Market {
  switch (m) {
    case "HOME":
      return { kind: "1X2", pick: "HOME" };
    case "AWAY":
      return { kind: "1X2", pick: "AWAY" };
    case "DC_1X":
      return { kind: "DOUBLE_CHANCE", pick: "1X" };
    case "DC_X2":
      return { kind: "DOUBLE_CHANCE", pick: "X2" };
    case "DNB_HOME":
      return { kind: "DRAW_NO_BET", pick: "HOME" };
    case "DNB_AWAY":
      return { kind: "DRAW_NO_BET", pick: "AWAY" };
    case "OVER_1_5":
      return { kind: "TOTAL_GOALS", side: "OVER", line: 1.5 };
    case "UNDER_3_5":
      return { kind: "TOTAL_GOALS", side: "UNDER", line: 3.5 };
  }
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Splits a stored "Home vs Away" label into team names. */
export function splitMatchLabel(label: string): { home: string; away: string } | null {
  const parts = label.split(/\s+(?:vs\.?|v)\s+/i);
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return null;
  return { home: parts[0].trim(), away: parts[1].trim() };
}

/**
 * Parses the free-text pick stored with a tracked prediction (e.g. "Arsenal to win",
 * "Arsenal win or draw", "Over 2.5 goals", "BTTS: Yes", "Double chance X2") into a market.
 * Returns null when the text is ambiguous, so it is left for manual settlement.
 */
export function parsePickText(pick: string, homeTeam: string, awayTeam: string): Market | null {
  const p = norm(pick);
  if (!p) return null;
  const home = norm(homeTeam);
  const away = norm(awayTeam);

  // Goal totals: "over 2.5", "under 3.5 goals", "o2.5" (normalised to "over 2 5" etc.).
  const total = p.match(/(?:^|\s)(over|under|o|u)\s?(\d{1,2})(?:\s(\d{1,2}))?(?:\s|$)/);
  if (total && (/\b(over|under|goals?)\b/.test(p) || /^[ou]\s?\d/.test(p))) {
    const line = Number(total[3] !== undefined ? `${total[2]}.${total[3]}` : total[2]);
    // Half and whole lines only; quarter (Asian) lines are left for manual settlement.
    if (Number.isFinite(line) && (line * 2) % 1 === 0) {
      return { kind: "TOTAL_GOALS", side: total[1].startsWith("o") ? "OVER" : "UNDER", line };
    }
    return null;
  }

  // Both teams to score.
  if (/\b(btts|both teams to score|both teams score)\b/.test(p)) {
    if (/\b(no|not)\b/.test(p)) return { kind: "BTTS", yes: false };
    return { kind: "BTTS", yes: true };
  }

  // Explicit double-chance codes.
  const dc = p.match(/\b(?:double chance|dc)\s(1x|x2|12)\b/);
  if (dc) return { kind: "DOUBLE_CHANCE", pick: dc[1].toUpperCase() as "1X" | "X2" | "12" };

  const mentions = (team: string) => team.length > 0 && (p === team || p.includes(team));
  const side = (): "HOME" | "AWAY" | null => {
    const h = mentions(home);
    const a = mentions(away);
    if (h && !a) return "HOME";
    if (a && !h) return "AWAY";
    // Both names appear only when one contains the other ("Man City" / "City"): the longer is meant.
    if (h && a && (home.includes(away) || away.includes(home))) return home.length > away.length ? "HOME" : "AWAY";
    return null;
  };

  if (/\b(draw no bet|dnb)\b/.test(p)) {
    const s = side();
    return s ? { kind: "DRAW_NO_BET", pick: s } : null;
  }
  if (/\bor draw\b|\bdraw or\b|\bwin or draw\b/.test(p)) {
    const s = side();
    if (!s) return null;
    return { kind: "DOUBLE_CHANCE", pick: s === "HOME" ? "1X" : "X2" };
  }
  if (/^(draw|the draw|x)$/.test(p)) return { kind: "1X2", pick: "DRAW" };
  if (/\bto win\b|\bwin\b|\bvictory\b|^1$|^2$/.test(p) || p === home || p === away) {
    if (p === "1") return { kind: "1X2", pick: "HOME" };
    if (p === "2") return { kind: "1X2", pick: "AWAY" };
    const s = side();
    return s ? { kind: "1X2", pick: s } : null;
  }
  return null;
}

/** Hours after the original kick-off before a postponed / suspended fixture is voided. */
export const VOID_AFTER_HOURS = 48;

export type FixtureVerdict =
  | { state: "final"; score: FinalScore }
  | { state: "void"; reason: string }
  | { state: "pending"; reason: string };

export interface FixtureResult {
  status: string;
  utcDate?: string;
  score?: {
    duration?: string;
    fullTime?: { home?: number | null; away?: number | null };
    regularTime?: { home?: number | null; away?: number | null };
  };
}

const isGoals = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/**
 * Decides whether a fixture can be graded. Uses the 90-minute score (football-data.org's
 * `regularTime` when a match went to extra time, otherwise `fullTime`). Cancelled fixtures
 * are void; postponed or suspended ones (and fixtures moved far from the original date)
 * are void once {@link VOID_AFTER_HOURS} have passed since the original kick-off.
 */
export function fixtureVerdict(fixture: FixtureResult, originalKickoff: string | null, now: Date): FixtureVerdict {
  const status = fixture.status;
  if (status === "FINISHED" || status === "AWARDED") {
    const regular = fixture.score?.regularTime;
    const ft = fixture.score?.fullTime;
    const s = regular && isGoals(regular.home) && isGoals(regular.away) ? regular : ft;
    if (s && isGoals(s.home) && isGoals(s.away)) return { state: "final", score: { home: s.home, away: s.away } };
    return { state: "pending", reason: "Finished but no official score yet." };
  }
  if (status === "CANCELLED") return { state: "void", reason: "Match cancelled." };

  const kickoffMs = Date.parse(originalKickoff ?? fixture.utcDate ?? "");
  const overdue = Number.isFinite(kickoffMs) && now.getTime() - kickoffMs > VOID_AFTER_HOURS * 3600_000;
  if (status === "POSTPONED" || status === "SUSPENDED") {
    return overdue
      ? { state: "void", reason: `Match ${status.toLowerCase()} and not played within ${VOID_AFTER_HOURS}h.` }
      : { state: "pending", reason: `Match ${status.toLowerCase()}.` };
  }
  // Rescheduled to a later date under the same fixture id.
  const newKickoff = Date.parse(fixture.utcDate ?? "");
  if (
    overdue &&
    Number.isFinite(newKickoff) &&
    newKickoff - kickoffMs > VOID_AFTER_HOURS * 3600_000
  ) {
    return { state: "void", reason: `Match moved more than ${VOID_AFTER_HOURS}h from its original date.` };
  }
  return { state: "pending", reason: "Match not finished yet." };
}

/** Extracts the numeric football-data.org id from an `fd-123` match id. */
export function footballDataId(matchId: string | null | undefined): number | null {
  const m = /^fd-(\d{1,10})$/.exec(matchId ?? "");
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/* ---------- Slip archive grading ---------- */

export type LegResult = "PENDING" | Outcome;

export interface GradedLegFields {
  result?: LegResult;
  finalScore?: FinalScore | null;
}

export interface SlipTally {
  total: number;
  won: number;
  lost: number;
  void: number;
  pending: number;
  /** PENDING until every leg is graded; LOST on any lost leg; VOID if every leg voided. */
  status: LegResult;
}

export function tallyLegs(legs: GradedLegFields[]): SlipTally {
  const count = (r: LegResult) => legs.filter((l) => (l.result ?? "PENDING") === r).length;
  const won = count("WON");
  const lost = count("LOST");
  const voided = count("VOID");
  const pending = count("PENDING");
  let status: LegResult;
  if (lost > 0) status = "LOST";
  else if (pending > 0) status = "PENDING";
  else if (won === 0) status = "VOID";
  else status = "WON";
  return { total: legs.length, won, lost, void: voided, pending, status };
}

/** "4/5 legs hit" — void legs are excluded from the denominator. */
export function hitLabel(t: SlipTally): string {
  const graded = t.total - t.void;
  const base = `${t.won}/${graded} legs hit`;
  return t.void > 0 ? `${base} · ${t.void} void` : base;
}

export const NO_RESULT_VOID_DAYS = 7;

export interface LegGrade {
  result: LegResult;
  finalScore: FinalScore | null;
  note?: string;
}

/**
 * Grades a slip's legs from official results. Already-settled legs keep their grade; legs
 * whose fixture is missing or unfinished stay PENDING.
 */
export function gradeSlipLegs(
  legs: SlipLeg[],
  previous: LegGrade[],
  fixtures: Map<number, FixtureResult>,
  now: Date
): LegGrade[] {
  return legs.map((leg, i) => {
    const prior = previous[i];
    if (prior && prior.result !== "PENDING") return prior;
    const id = footballDataId(leg.matchId);
    const fixture = id === null ? undefined : fixtures.get(id);
    if (!fixture) {
      // A fixture with no official result a week after kick-off is voided, not left open forever.
      const stale = now.getTime() - Date.parse(leg.kickoff) > NO_RESULT_VOID_DAYS * 86_400_000;
      if (stale) return { result: "VOID", finalScore: null, note: "No official result was published." };
      return prior ?? { result: "PENDING", finalScore: null };
    }
    const verdict = fixtureVerdict(fixture, leg.kickoff, now);
    if (verdict.state === "final") {
      return { result: gradeMarket(slipMarketToMarket(leg.market), verdict.score), finalScore: verdict.score };
    }
    if (verdict.state === "void") return { result: "VOID", finalScore: null, note: verdict.reason };
    return { result: "PENDING", finalScore: null };
  });
}

/** A slip from the public archive, with each leg's grade. */
export interface ArchivedSlip {
  id: number;
  kind: Slip["kind"];
  key: string;
  title: string;
  windowLabel: string;
  generatedAt: string;
  gradedAt: string | null;
  combinedProbability: number;
  combinedFairOdds: number;
  legs: Array<SlipLeg & LegGrade>;
  tally: SlipTally;
}

export interface ArchiveSummary {
  slips: number;
  settledSlips: number;
  slipsWon: number;
  legsWon: number;
  legsGraded: number; // won + lost
  legHitRate: number | null;
}

export interface RecentSlipsResponse {
  configured: boolean;
  generatedAt: string;
  slips: ArchivedSlip[];
  summary: { daily: ArchiveSummary; weekly: ArchiveSummary };
}

export function summarizeArchive(slips: ArchivedSlip[]): ArchiveSummary {
  const settled = slips.filter((s) => s.tally.status !== "PENDING");
  const legsWon = slips.reduce((n, s) => n + s.tally.won, 0);
  const legsGraded = slips.reduce((n, s) => n + s.tally.won + s.tally.lost, 0);
  return {
    slips: slips.length,
    settledSlips: settled.length,
    slipsWon: settled.filter((s) => s.tally.status === "WON").length,
    legsWon,
    legsGraded,
    legHitRate: legsGraded ? Math.round((legsWon / legsGraded) * 1000) / 10 : null,
  };
}
