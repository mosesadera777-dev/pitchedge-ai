/**
 * Jackpot analyzer — strict single-outcome picks.
 *
 * Every leg gets exactly one selection: 1 (home win), X (draw) or 2 (away win) — never a
 * double-chance (1X / X2 / 12) or full cover. Picks are made as if our own money were on
 * the whole ticket:
 *   - normally the most likely outcome of the blended model + market probabilities;
 *   - market check: never against a heavy market favourite (≥ 60% implied), because we
 *     have no verified team news, injury or rotation information that would justify it;
 *   - draw catch: tight (sides within 10 pts), low-scoring games with a strong draw
 *     probability (≥ 28%, within 3 pts of the top outcome) are picked X instead of
 *     defaulting to the home side. This gives up at most 3 pts of hit-rate on that leg.
 *
 * Probabilities come from team data wherever it can be found (see jackpot-service.ts);
 * this module classifies each leg, explains why its pick beats the other two outcomes,
 * and reports the distribution of correct picks (Poisson-binomial), because most
 * jackpots also pay for N−1, N−2… correct.
 */
import type { Evidence } from "./jackpot-model";
import type { MarketMove } from "./odds-movement";
import { newsLine, type TeamNews } from "./team-news";

export type Outcome = "1" | "X" | "2";
export type JackpotBadge = "ANCHOR" | "DRAW WATCH" | "UPSET ALERT" | "LOW DATA";

/** Plain-language names shown to people (the codes stay stable in the API). */
export const BADGE_LABEL: Record<JackpotBadge, string> = {
  ANCHOR: "Banker",
  "DRAW WATCH": "Draw risk",
  "UPSET ALERT": "Upset risk",
  "LOW DATA": "Thin data",
};
/** Why the pick was chosen: top probability, the market-favourite guard, or draw catching. */
export type PickRule = "top" | "market" | "draw";
/**
 * model: both teams' data found · partial: one team's data found · blend: model + odds ·
 * odds: bookmaker odds only · none: no team data and no odds (not priced).
 */
export type ProbabilitySource = "model" | "partial" | "blend" | "odds" | "none";

export interface Probs {
  home: number;
  draw: number;
  away: number;
}

export interface JackpotLegInput {
  home: string;
  away: string;
  probs: Probs; // 0–1, sums to 1
  source: ProbabilitySource;
  confidence: number; // 1–100
  league?: string;
  kickoff?: string;
  /** De-margined bookmaker probabilities (live consensus or the user's pasted odds). */
  marketProbs?: Probs;
  /** Decimal 1X2 prices behind marketProbs (live: average across bookmakers). */
  marketOdds?: { home: number; draw: number; away: number };
  /** "live": The Odds API consensus · "user": odds pasted with the fixture. */
  marketSource?: "live" | "user";
  /** Bookmakers in the live consensus. */
  bookmakers?: number;
  /** Live consensus change since we first saw this event (display only). */
  marketMove?: MarketMove;
  /** Injuries/lineups from API-Football (display only). */
  news?: TeamNews;
  /** Model expected goals, when both teams have data. */
  expectedGoals?: { home: number; away: number };
  /** Model evidence used to explain the pick. */
  evidence?: Evidence[];
  /** Where the numbers came from, e.g. "football-data.org (Eredivisie)". */
  dataSources?: string[];
  /** Why data is missing, when it is. */
  dataGaps?: string[];
}

export interface JackpotLeg extends JackpotLegInput {
  index: number;
  /** The single final selection. */
  pick: Outcome;
  pickRule: PickRule;
  /** Winning team name, or "Draw". */
  pickLabel: string;
  pickProbability: number; // 0–1
  /** Normalised entropy of the 1X2 split: 0 = certain, 1 = a coin with three faces. */
  uncertainty: number;
  badges: JackpotBadge[];
  /** 1–2 short reasons this outcome was chosen over the other two. */
  reasons: string[];
}

export interface JackpotSummary {
  legs: number;
  /** P(every pick is right). */
  ticketProbability: number;
  expectedCorrect: number;
  /** P(at least k correct) for k = N, N−1, N−2, N−3. */
  atLeast: Array<{ correct: number; probability: number }>;
  picks: { home: number; draw: number; away: number };
  anchors: number;
  drawWatch: number;
  upsetAlerts: number;
  lowData: number;
  averageConfidence: number;
}

export interface JackpotAnalysis {
  legs: JackpotLeg[];
  summary: JackpotSummary;
}

export interface AnalyzeResponse {
  operator: string;
  source: "live" | "demo" | "demo-fallback";
  analysis: JackpotAnalysis;
  notes: string[];
}

const OUTCOMES: Outcome[] = ["1", "X", "2"];
const probOf = (p: Probs, o: Outcome) => (o === "1" ? p.home : o === "X" ? p.draw : p.away);
const SIDE_OF: Record<Outcome, "home" | "draw" | "away"> = { "1": "home", X: "draw", "2": "away" };

/** Clamps, fills and renormalises a 1X2 split so it is a valid distribution. */
export function normalizeProbs(p: Probs): Probs {
  const vals = [p.home, p.draw, p.away].map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = vals[0] + vals[1] + vals[2];
  if (sum <= 0) return { home: 1 / 3, draw: 1 / 3, away: 1 / 3 };
  return { home: vals[0] / sum, draw: vals[1] / sum, away: vals[2] / sum };
}

/** Removes the bookmaker margin from decimal 1X2 odds (proportional method). */
export function impliedFromOdds(odds: [number, number, number]): Probs | null {
  if (odds.some((o) => !Number.isFinite(o) || o <= 1)) return null;
  return normalizeProbs({ home: 1 / odds[0], draw: 1 / odds[1], away: 1 / odds[2] });
}

export function uncertainty(p: Probs): number {
  const h = [p.home, p.draw, p.away].reduce((acc, v) => (v > 0 ? acc - v * Math.log(v) : acc), 0);
  return h / Math.log(3);
}

/** Outcomes from most to least likely (ties: 1 before X before 2). */
export function rankOutcomes(p: Probs): Outcome[] {
  return [...OUTCOMES].sort((a, b) => probOf(p, b) - probOf(p, a) || OUTCOMES.indexOf(a) - OUTCOMES.indexOf(b));
}

/** The most likely outcome (before the market and draw rules). */
export function pickOutcome(p: Probs): Outcome {
  return rankOutcomes(p)[0];
}

/** Implied probability at which a market favourite is never opposed without team news. */
export const HEAVY_FAVOURITE = 0.6;
/** Draw catching thresholds. */
export const DRAW_CATCH = { minDraw: 0.28, maxSideGap: 0.1, maxDeficit: 0.03, maxGoals: 2.6, minDrawNoGoals: 0.3 } as const;

/** True for a tight, low-scoring game where the draw is a live single pick. */
export function isDrawCandidate(p: Probs, expectedGoals?: { home: number; away: number }): boolean {
  const top = Math.max(p.home, p.away);
  if (p.draw >= top) return true;
  if (p.draw < DRAW_CATCH.minDraw || Math.abs(p.home - p.away) > DRAW_CATCH.maxSideGap || top - p.draw > DRAW_CATCH.maxDeficit) return false;
  // Low-scoring: from the model's expected goals, or (odds only) a market draw price of 30%+.
  return expectedGoals ? expectedGoals.home + expectedGoals.away <= DRAW_CATCH.maxGoals : p.draw >= DRAW_CATCH.minDrawNoGoals;
}

/** The single final selection and the rule that produced it. */
export function choosePick(leg: Pick<JackpotLegInput, "probs" | "source" | "marketProbs" | "expectedGoals">): { pick: Outcome; rule: PickRule } {
  const top = pickOutcome(leg.probs);
  if (leg.source === "none") return { pick: top, rule: "top" };
  if (leg.marketProbs) {
    const fav = pickOutcome(leg.marketProbs);
    if (fav !== "X" && probOf(leg.marketProbs, fav) >= HEAVY_FAVOURITE) {
      return { pick: fav, rule: fav === top ? "top" : "market" };
    }
  }
  if (top !== "X" && isDrawCandidate(leg.probs, leg.expectedGoals)) return { pick: "X", rule: "draw" };
  return { pick: top, rule: "top" };
}

export function outcomeLabel(o: Outcome, home: string, away: string): string {
  return o === "1" ? home : o === "2" ? away : "Draw";
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/* ---------------- Classification ---------------- */

export function classifyLeg(leg: JackpotLegInput, pick: Outcome = pickOutcome(leg.probs)): JackpotBadge[] {
  // With no data at all, draw / upset flags would be read off nothing.
  if (leg.source === "none") return ["LOW DATA"];
  const p = leg.probs;
  const fav = pick;
  const pf = probOf(p, fav);
  const badges: JackpotBadge[] = [];
  const lowData = leg.source === "partial" || leg.confidence < 35;

  if (pf >= 0.6 && !lowData) badges.push("ANCHOR");
  const closeSides = Math.abs(p.home - p.away) <= 0.1;
  if (fav !== "X" && (p.draw >= 0.29 || (closeSides && p.draw >= 0.25))) badges.push("DRAW WATCH");
  const underdog = fav === "1" ? p.away : fav === "2" ? p.home : Math.min(p.home, p.away);
  const marketDisagrees = Boolean(leg.marketProbs && leg.source !== "odds" && fav !== "X" && rankOutcomes(leg.marketProbs)[0] !== fav);
  if ((fav !== "X" && pf < 0.5 && underdog >= 0.27) || marketDisagrees) badges.push("UPSET ALERT");
  if (lowData) badges.push("LOW DATA");
  return badges;
}

/**
 * One or two short reasons why the pick beats the other two outcomes: the strongest
 * piece of evidence pointing at it, then the probability margin (or the market view).
 */
export function pickReasons(leg: JackpotLegInput, pick: Outcome, rule: PickRule = "top"): string[] {
  const p = leg.probs;
  const [second, third] = rankOutcomes(p).filter((o) => o !== pick);
  const label = (o: Outcome) => (o === "X" ? "draw" : outcomeLabel(o, leg.home, leg.away));
  const margin = Math.round((probOf(p, pick) - probOf(p, second)) * 100);
  const reasons: string[] = [];

  if (leg.source === "none") {
    reasons.push("Not priced: no team data and no live odds found — the home side is a placeholder, not a call");
    if (leg.dataGaps?.length) reasons.push(leg.dataGaps[0]);
    return reasons.slice(0, 2);
  }
  const books = leg.marketSource === "live" ? `${leg.bookmakers ?? 0} bookmaker${leg.bookmakers === 1 ? "" : "s"}` : "your odds";

  if (rule === "market" && leg.marketProbs) {
    const odds = leg.marketOdds ? ` (${(pick === "1" ? leg.marketOdds.home : pick === "2" ? leg.marketOdds.away : leg.marketOdds.draw).toFixed(2)})` : "";
    reasons.push(`Market check: ${label(pick)} is a heavy ${pct(probOf(leg.marketProbs, pick))} favourite${odds} across ${books}`);
    reasons.push("Team data leans the other way, but with no verified injury, rotation or team news to justify an upset we don't oppose the favourite");
    return reasons;
  }
  if (rule === "draw") {
    const xg = leg.expectedGoals ? `, ~${(leg.expectedGoals.home + leg.expectedGoals.away).toFixed(1)} goals expected` : "";
    reasons.push(`Draw flagged: X ${pct(p.draw)} with the sides level (1 ${pct(p.home)} / 2 ${pct(p.away)})${xg}`);
    const support = (leg.evidence ?? []).filter((e) => e.favours === "draw" && e.weight > 0).sort((a, b) => b.weight - a.weight)[0];
    reasons.push(support?.text ?? (leg.marketProbs ? `Market prices the draw at ${pct(leg.marketProbs.draw)} (${books})` : "Tight, low-scoring matchup — no side has a clear edge"));
    return reasons;
  }

  const side = SIDE_OF[pick];
  const support = (leg.evidence ?? [])
    .filter((e) => e.favours === side && e.weight > 0)
    .sort((a, b) => b.weight - a.weight)[0];
  if (support) reasons.push(support.text);
  else if (pick === "X") reasons.push(`Evenly matched: ${leg.home} and ${leg.away} cancel out on the numbers, so the draw is the single most likely result`);

  if (leg.marketProbs && leg.source === "blend") {
    const agrees = rankOutcomes(leg.marketProbs)[0] === pick;
    reasons.push(
      agrees
        ? `${pct(probOf(p, pick))} for ${label(pick)} — the market agrees (${books}), ${margin} pts ahead of ${label(second)} (${pct(probOf(p, second))})`
        : `${pct(probOf(p, pick))} for ${label(pick)} after blending team data and odds; the market (${books}) leans ${label(rankOutcomes(leg.marketProbs)[0])}`
    );
  } else {
    reasons.push(
      `${pct(probOf(p, pick))} for ${label(pick)} vs ${pct(probOf(p, second))} ${label(second)} and ${pct(probOf(p, third))} ${label(third)} — ${margin} pt${margin === 1 ? "" : "s"} clear`
    );
  }
  return reasons.slice(0, 2);
}

/** One line when the live price has moved ≥ 5 pts since we first saw it. Never changes the pick. */
export function moveReason(leg: Pick<JackpotLegInput, "marketMove" | "home" | "away">): string[] {
  const m = leg.marketMove;
  if (!m?.flagged) return [];
  const o = m.biggest.outcome;
  const name = o === "home" ? leg.home : o === "away" ? leg.away : "the draw";
  const pts = Math.round(Math.abs(m.biggest.change) * 100);
  return [
    `Market move: ${name} ${m.biggest.change > 0 ? "shortened" : "drifted"} ${pts} pts (${pct(m.opening[o])} → ${pct(m.opening[o] + m.biggest.change)}) since first seen — possible team news; check before kickoff`,
  ];
}

/** P(exactly k of the legs are correct), for independent legs with success probabilities q. */
export function correctCountDistribution(q: number[]): number[] {
  let dist = [1];
  for (const p of q) {
    const next = new Array(dist.length + 1).fill(0);
    dist.forEach((v, k) => {
      next[k] += v * (1 - p);
      next[k + 1] += v * p;
    });
    dist = next;
  }
  return dist; // dist[k] = P(exactly k correct)
}

export function atLeast(dist: number[], k: number): number {
  return dist.slice(Math.max(0, k)).reduce((a, b) => a + b, 0);
}

/* ---------------- Analysis ---------------- */

export function analyzeJackpot(inputs: JackpotLegInput[]): JackpotAnalysis {
  const legs: JackpotLeg[] = inputs.map((input, index) => {
    const l = { ...input, probs: normalizeProbs(input.probs), confidence: Math.round(Math.min(100, Math.max(1, input.confidence))) };
    const { pick, rule } = choosePick(l);
    return {
      ...l,
      index,
      pick,
      pickRule: rule,
      pickLabel: outcomeLabel(pick, l.home, l.away),
      pickProbability: probOf(l.probs, pick),
      uncertainty: uncertainty(l.probs),
      badges: classifyLeg(l, pick),
      reasons: [...pickReasons(l, pick, rule), ...moveReason(l), ...(l.news ? [newsLine(l.news)].filter((x): x is string => Boolean(x)) : [])],
    };
  });

  const n = legs.length;
  const q = legs.map((l) => l.pickProbability);
  const dist = correctCountDistribution(q);
  const count = (b: JackpotBadge) => legs.filter((l) => l.badges.includes(b)).length;

  return {
    legs,
    summary: {
      legs: n,
      ticketProbability: q.reduce((a, p) => a * p, 1),
      expectedCorrect: q.reduce((a, p) => a + p, 0),
      atLeast: [0, 1, 2, 3].filter((k) => n - k > 0).map((k) => ({ correct: n - k, probability: atLeast(dist, n - k) })),
      picks: {
        home: legs.filter((l) => l.pick === "1").length,
        draw: legs.filter((l) => l.pick === "X").length,
        away: legs.filter((l) => l.pick === "2").length,
      },
      anchors: count("ANCHOR"),
      drawWatch: count("DRAW WATCH"),
      upsetAlerts: count("UPSET ALERT"),
      lowData: count("LOW DATA"),
      averageConfidence: n ? Math.round(legs.reduce((a, l) => a + l.confidence, 0) / n) : 0,
    },
  };
}

/* ---------------- Input parsing ---------------- */

export interface ParsedFixture {
  home: string;
  away: string;
  odds?: [number, number, number];
}

export const MAX_JACKPOT_LEGS = 20;
const SEPARATORS = /\s+(?:vs\.?|v\.?|versus|x)\s+|\s+[-–—]\s+|\t+/i;

/**
 * Parses a pasted fixture list: one fixture per line, e.g.
 *   "1. Arsenal vs Chelsea", "Inter - Milan 1.95 3.40 4.10", "Lyon\tNice".
 * Leading numbering and trailing 1X2 decimal odds are optional.
 */
export function parseJackpotText(text: string): { fixtures: ParsedFixture[]; errors: string[] } {
  const fixtures: ParsedFixture[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  lines.forEach((raw, i) => {
    if (fixtures.length >= MAX_JACKPOT_LEGS) {
      errors.push(`Only the first ${MAX_JACKPOT_LEGS} fixtures are analysed.`);
      return;
    }
    let line = raw.replace(/^(?:#?\d{1,2}[.)\]:]?\s+)/, "").trim();
    let odds: [number, number, number] | undefined;
    const oddsMatch = line.match(/\s+(\d{1,3}(?:[.,]\d{1,3})?)\s+(\d{1,3}(?:[.,]\d{1,3})?)\s+(\d{1,3}(?:[.,]\d{1,3})?)\s*$/);
    if (oddsMatch) {
      const vals = oddsMatch.slice(1, 4).map((v) => Number(v.replace(",", "."))) as [number, number, number];
      if (vals.every((v) => v > 1 && v <= 1000)) {
        odds = vals;
        line = line.slice(0, oddsMatch.index).trim();
      }
    }
    const parts = line.split(SEPARATORS).map((s) => s.trim()).filter(Boolean);
    if (parts.length !== 2 || parts.some((p) => p.length > 60)) {
      errors.push(`Line ${i + 1}: expected "Home vs Away" — got "${raw.slice(0, 60)}"`);
      return;
    }
    fixtures.push({ home: parts[0], away: parts[1], ...(odds ? { odds } : {}) });
  });
  return { fixtures, errors: [...new Set(errors)] };
}

/* ---------------- Export ---------------- */

export function formatJackpotTicket(operator: string, analysis: JackpotAnalysis, siteName = "PitchEdge"): string {
  const s = analysis.summary;
  const pctTxt = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 3 : 1)}%`;
  const lines = [`${siteName} — ${operator || "Jackpot"} picks (${s.legs} legs, single line)`, ""];
  for (const l of analysis.legs) {
    const p = l.probs;
    const tag = l.badges.length ? ` [${l.badges.map((b) => BADGE_LABEL[b]).join(", ")}]` : "";
    const split = l.source === "none" ? "not priced" : `1 ${Math.round(p.home * 100)}% | X ${Math.round(p.draw * 100)}% | 2 ${Math.round(p.away * 100)}%`;
    const odds = l.marketOdds ? ` · odds ${l.marketOdds.home.toFixed(2)}/${l.marketOdds.draw.toFixed(2)}/${l.marketOdds.away.toFixed(2)}` : "";
    lines.push(
      `${String(l.index + 1).padStart(2, " ")}. ${l.home} vs ${l.away} → ${l.pick} (${l.pickLabel})  ` +
        `${split}${odds} · confidence ${l.confidence}${tag}`
    );
    for (const r of l.reasons) lines.push(`      - ${r}`);
  }
  lines.push("");
  lines.push(`All ${s.legs} correct: ${pctTxt(s.ticketProbability)} · expected correct: ${s.expectedCorrect.toFixed(1)}/${s.legs}`);
  lines.push(s.atLeast.map((a) => `≥${a.correct}: ${pctTxt(a.probability)}`).join(" · "));
  lines.push("Statistical model output for information/entertainment only — not betting advice. 18+. Gamble responsibly.");
  return lines.join("\n");
}

/* ---------------- Request validation ---------------- */

export interface AnalyzeRequest {
  operator: string;
  fixtures: ParsedFixture[];
  demo: boolean;
  /** Cloudflare Turnstile widget token (checked by the route when Turnstile is on). */
  turnstileToken?: string;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g;

export function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return s.length > 0 && s.length <= max ? s : null;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** Strict validation of a POST /api/jackpots/analyze body. Unknown keys are rejected. */
export function parseAnalyzeRequest(body: unknown): { ok: true; value: AnalyzeRequest } | { ok: false; error: string } {
  if (!isPlainObject(body) || !onlyKeys(body, ["operator", "fixtures", "doubles", "triples", "demo", "turnstileToken"])) {
    return { ok: false, error: "Invalid request body." };
  }
  const operator = body.operator === undefined || body.operator === "" ? "Custom jackpot" : cleanText(body.operator, 60);
  if (!operator) return { ok: false, error: "Jackpot name must be 1–60 characters." };

  if (!Array.isArray(body.fixtures) || body.fixtures.length < 1 || body.fixtures.length > MAX_JACKPOT_LEGS) {
    return { ok: false, error: `Provide between 1 and ${MAX_JACKPOT_LEGS} fixtures.` };
  }
  const fixtures: ParsedFixture[] = [];
  for (const [i, f] of body.fixtures.entries()) {
    if (!isPlainObject(f) || !onlyKeys(f, ["home", "away", "odds"])) return { ok: false, error: `Fixture ${i + 1} is invalid.` };
    const home = cleanText(f.home, 60);
    const away = cleanText(f.away, 60);
    if (!home || !away) return { ok: false, error: `Fixture ${i + 1}: team names must be 1–60 characters.` };
    let odds: [number, number, number] | undefined;
    if (f.odds !== undefined && f.odds !== null) {
      if (!Array.isArray(f.odds) || f.odds.length !== 3 || !f.odds.every((o) => typeof o === "number" && Number.isFinite(o) && o > 1 && o <= 1000)) {
        return { ok: false, error: `Fixture ${i + 1}: odds must be three decimal prices between 1.01 and 1000.` };
      }
      odds = f.odds as [number, number, number];
    }
    fixtures.push({ home, away, ...(odds ? { odds } : {}) });
  }

  // `doubles` / `triples` came from the old cover optimiser. They are still accepted from
  // cached clients (validated) but ignored: every leg now gets exactly one pick.
  const legacy = (v: unknown, max: number) => v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max);
  if (!legacy(body.doubles, 10) || !legacy(body.triples, 5)) return { ok: false, error: "Invalid request body." };
  if (body.demo !== undefined && typeof body.demo !== "boolean") return { ok: false, error: "Invalid request body." };

  if (body.turnstileToken !== undefined && (typeof body.turnstileToken !== "string" || body.turnstileToken.length > 2048)) {
    return { ok: false, error: "Invalid request body." };
  }
  const turnstileToken = typeof body.turnstileToken === "string" && body.turnstileToken ? body.turnstileToken : undefined;

  return { ok: true, value: { operator, fixtures, demo: body.demo === true, ...(turnstileToken ? { turnstileToken } : {}) } };
}
