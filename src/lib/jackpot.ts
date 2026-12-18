/**
 * Jackpot analyzer — strict single-outcome picks.
 *
 * Every leg gets exactly one selection: 1 (home win), X (draw) or 2 (away win). For
 * independent legs, picking each leg's most likely outcome maximises both the chance of
 * each leg landing and the chance of the whole ticket landing, so the pick is always the
 * highest-probability outcome — no double-chance or full covers.
 *
 * Probabilities come from team data wherever it can be found (see jackpot-service.ts);
 * this module classifies each leg, explains why its pick beats the other two outcomes,
 * and reports the distribution of correct picks (Poisson-binomial), because most
 * jackpots also pay for N−1, N−2… correct.
 */
import type { Evidence } from "./jackpot-model";

export type Outcome = "1" | "X" | "2";
export type JackpotBadge = "ANCHOR" | "DRAW WATCH" | "UPSET ALERT" | "LOW DATA";
/**
 * model: both teams' data found · partial: one team's data found · blend: model + odds ·
 * odds: bookmaker odds only · none: nothing found (home-advantage baseline).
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
  /** De-margined bookmaker probabilities when the user supplied odds. */
  marketProbs?: Probs;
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

/** The single final selection: always the most likely outcome. */
export function pickOutcome(p: Probs): Outcome {
  return rankOutcomes(p)[0];
}

export function outcomeLabel(o: Outcome, home: string, away: string): string {
  return o === "1" ? home : o === "2" ? away : "Draw";
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/* ---------------- Classification ---------------- */

export function classifyLeg(leg: JackpotLegInput): JackpotBadge[] {
  // With no data at all, draw / upset flags would be read off a baseline, not evidence.
  if (leg.source === "none") return ["LOW DATA"];
  const p = leg.probs;
  const [fav] = rankOutcomes(p);
  const pf = probOf(p, fav);
  const badges: JackpotBadge[] = [];
  const lowData = leg.source === "partial" || leg.confidence < 35;

  if (pf >= 0.6 && !lowData) badges.push("ANCHOR");
  const closeSides = Math.abs(p.home - p.away) <= 0.1;
  if (fav !== "X" && (p.draw >= 0.29 || (closeSides && p.draw >= 0.25))) badges.push("DRAW WATCH");
  const underdog = fav === "1" ? p.away : fav === "2" ? p.home : Math.min(p.home, p.away);
  const marketDisagrees = Boolean(leg.marketProbs && leg.source !== "odds" && rankOutcomes(leg.marketProbs)[0] !== fav);
  if ((fav !== "X" && pf < 0.5 && underdog >= 0.27) || marketDisagrees) badges.push("UPSET ALERT");
  if (lowData) badges.push("LOW DATA");
  return badges;
}

/**
 * One or two short reasons why the pick beats the other two outcomes: the strongest
 * piece of evidence pointing at it, then the probability margin (or the market view).
 */
export function pickReasons(leg: JackpotLegInput, pick: Outcome): string[] {
  const p = leg.probs;
  const [, second, third] = rankOutcomes(p);
  const label = (o: Outcome) => (o === "X" ? "draw" : outcomeLabel(o, leg.home, leg.away));
  const margin = Math.round((probOf(p, pick) - probOf(p, second)) * 100);
  const reasons: string[] = [];

  if (leg.source === "none") {
    reasons.push("No team data or odds found — only home advantage separates the outcomes; treat as a guess");
    if (leg.dataGaps?.length) reasons.push(leg.dataGaps[0]);
    return reasons.slice(0, 2);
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
        ? `${pct(probOf(p, pick))} for ${label(pick)} — the bookmaker's odds agree, ${margin} pts ahead of ${label(second)} (${pct(probOf(p, second))})`
        : `${pct(probOf(p, pick))} for ${label(pick)} after blending model and odds; the market leans ${label(rankOutcomes(leg.marketProbs)[0])}`
    );
  } else {
    reasons.push(
      `${pct(probOf(p, pick))} for ${label(pick)} vs ${pct(probOf(p, second))} ${label(second)} and ${pct(probOf(p, third))} ${label(third)} — ${margin} pt${margin === 1 ? "" : "s"} clear`
    );
  }
  return reasons.slice(0, 2);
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
    const pick = pickOutcome(l.probs);
    return {
      ...l,
      index,
      pick,
      pickLabel: outcomeLabel(pick, l.home, l.away),
      pickProbability: probOf(l.probs, pick),
      uncertainty: uncertainty(l.probs),
      badges: classifyLeg(l),
      reasons: pickReasons(l, pick),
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

export function formatJackpotTicket(operator: string, analysis: JackpotAnalysis, siteName = "PitchEdge AI"): string {
  const s = analysis.summary;
  const pctTxt = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 3 : 1)}%`;
  const lines = [`${siteName} — ${operator || "Jackpot"} picks (${s.legs} legs, single line)`, ""];
  for (const l of analysis.legs) {
    const p = l.probs;
    const tag = l.badges.length ? ` [${l.badges.join(", ")}]` : "";
    lines.push(
      `${String(l.index + 1).padStart(2, " ")}. ${l.home} vs ${l.away} → ${l.pick} (${l.pickLabel})  ` +
        `1 ${Math.round(p.home * 100)}% | X ${Math.round(p.draw * 100)}% | 2 ${Math.round(p.away * 100)}% · confidence ${l.confidence}${tag}`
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
  if (!isPlainObject(body) || !onlyKeys(body, ["operator", "fixtures", "doubles", "triples", "demo"])) {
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

  return { ok: true, value: { operator, fixtures, demo: body.demo === true } };
}
