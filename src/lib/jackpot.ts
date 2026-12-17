/**
 * Jackpot analyzer.
 *
 * Works on 1X2 probabilities for every leg of a jackpot slate and looks at the ticket as
 * a whole:
 *  - classifies each leg (ANCHOR, DRAW WATCH, UPSET ALERT);
 *  - allocates a limited budget of double-chance and full (1X2) covers *exactly*, by
 *    dynamic programming, to maximise the probability that the whole ticket is correct;
 *  - reports the distribution of correct picks (Poisson-binomial), because most jackpots
 *    also pay for N−1, N−2… correct.
 *
 * For independent legs the most likely outcome of each leg is also the most likely full
 * line, so a single-line ticket still picks favourites — the intelligence is in knowing
 * which legs deserve cover, and how much a cover buys.
 */

export type Outcome = "1" | "X" | "2";
export type JackpotBadge = "ANCHOR" | "DRAW WATCH" | "UPSET ALERT" | "DOUBLE CHANCE COVER" | "FULL COVER";
export type ProbabilitySource = "model" | "blend" | "odds" | "prior";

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
  confidence: number; // 0–100
  league?: string;
  kickoff?: string;
  /** De-margined bookmaker probabilities when the user supplied odds. */
  marketProbs?: Probs;
}

export interface JackpotLeg extends JackpotLegInput {
  index: number;
  favourite: Outcome;
  favouriteProbability: number; // 0–1
  /** Normalised entropy of the 1X2 split: 0 = certain, 1 = a coin with three faces. */
  uncertainty: number;
  selection: Outcome[];
  selectionLabel: string;
  selectionProbability: number; // 0–1
  badges: JackpotBadge[];
  reasons: string[];
}

export interface JackpotSummary {
  legs: number;
  combinations: number;
  doublesUsed: number;
  triplesUsed: number;
  /** P(every favourite is right) — a single-line ticket. */
  singleLineProbability: number;
  /** P(every selection is right) with the chosen covers. */
  ticketProbability: number;
  expectedCorrect: number;
  /** P(at least k correct) for k = N, N−1, N−2, N−3 (with covers). */
  atLeast: Array<{ correct: number; probability: number }>;
  anchors: number;
  drawWatch: number;
  upsetAlerts: number;
  recommendedDoubles: number;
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

/** Clamps, fills and renormalises a 1X2 split so it is a valid distribution. */
export function normalizeProbs(p: Probs): Probs {
  const vals = [p.home, p.draw, p.away].map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = vals[0] + vals[1] + vals[2];
  if (sum <= 0) return { home: 0.45, draw: 0.27, away: 0.28 };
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

function ranked(p: Probs): Outcome[] {
  return [...OUTCOMES].sort((a, b) => probOf(p, b) - probOf(p, a) || OUTCOMES.indexOf(a) - OUTCOMES.indexOf(b));
}

export function selectionLabel(sel: Outcome[]): string {
  return [...sel].sort((a, b) => OUTCOMES.indexOf(a) - OUTCOMES.indexOf(b)).join("");
}

/* ---------------- Classification ---------------- */

export function classifyLeg(leg: JackpotLegInput): { badges: JackpotBadge[]; reasons: string[] } {
  const p = leg.probs;
  const [fav, second] = ranked(p);
  const pf = probOf(p, fav);
  const badges: JackpotBadge[] = [];
  const reasons: string[] = [];
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  if (pf >= 0.6 && (leg.confidence >= 50 || leg.source === "odds" || leg.source === "blend")) {
    badges.push("ANCHOR");
    reasons.push(`Clear favourite at ${pct(pf)} — bankable single pick`);
  }

  const closeSides = Math.abs(p.home - p.away) <= 0.1;
  if (p.draw >= 0.29 || (closeSides && p.draw >= 0.25)) {
    badges.push("DRAW WATCH");
    reasons.push(closeSides ? `Evenly matched (${pct(p.home)} vs ${pct(p.away)}) with a ${pct(p.draw)} draw` : `High draw probability (${pct(p.draw)})`);
  }

  const underdog = fav === "1" ? p.away : fav === "2" ? p.home : Math.min(p.home, p.away);
  const marketDisagrees =
    leg.marketProbs && ranked(leg.marketProbs)[0] !== fav && leg.source !== "odds";
  if ((fav !== "X" && pf < 0.55 && underdog >= 0.27) || marketDisagrees) {
    badges.push("UPSET ALERT");
    reasons.push(
      marketDisagrees
        ? "Model and bookmaker disagree on the favourite"
        : `Favourite only ${pct(pf)}; the underdog wins ${pct(underdog)} of the time`
    );
  }

  if (leg.marketProbs && leg.source === "blend") {
    const edge = probOf(leg.marketProbs, fav) - probOf(leg.probs, fav);
    if (Math.abs(edge) >= 0.05) reasons.push(`Market prices the ${fav} ${edge > 0 ? "higher" : "lower"} than the model by ${Math.round(Math.abs(edge) * 100)} pts`);
  }
  if (leg.source === "prior") reasons.push("No data for these teams — league-average priors, treat with caution");
  if (badges.length === 0) reasons.push(`Lean ${fav} (${pct(pf)}); next best ${second} (${pct(probOf(p, second))})`);
  return { badges, reasons };
}

/* ---------------- Cover allocation ---------------- */

type Cover = 1 | 2 | 3;

/**
 * Exact allocation: choose which legs get a double (top-2 outcomes) or a full cover so
 * that the product of covered probabilities is maximal, using at most `maxDoubles`
 * doubles and `maxTriples` triples. O(N · D · T).
 */
export function allocateCovers(probs: Probs[], maxDoubles: number, maxTriples: number): Cover[] {
  const n = probs.length;
  const D = Math.max(0, Math.min(maxDoubles, n));
  const T = Math.max(0, Math.min(maxTriples, n));
  const logs = probs.map((p) => {
    const [a, b] = ranked(p);
    const p1 = probOf(p, a);
    const p2 = p1 + probOf(p, b);
    return [Math.log(Math.max(p1, 1e-12)), Math.log(Math.max(p2, 1e-12)), 0];
  });
  const NEG = -Infinity;
  // best[i][d][t] = max log-probability using legs i.. with d doubles and t triples left.
  const best: number[][][] = Array.from({ length: n + 1 }, () => Array.from({ length: D + 1 }, () => new Array(T + 1).fill(NEG)));
  const choice: Cover[][][] = Array.from({ length: n + 1 }, () => Array.from({ length: D + 1 }, () => new Array<Cover>(T + 1).fill(1)));
  for (let d = 0; d <= D; d++) for (let t = 0; t <= T; t++) best[n][d][t] = 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let d = 0; d <= D; d++) {
      for (let t = 0; t <= T; t++) {
        let v = logs[i][0] + best[i + 1][d][t];
        let c: Cover = 1;
        if (d > 0) {
          const v2 = logs[i][1] + best[i + 1][d - 1][t];
          if (v2 > v + 1e-12) {
            v = v2;
            c = 2;
          }
        }
        if (t > 0) {
          const v3 = logs[i][2] + best[i + 1][d][t - 1];
          if (v3 > v + 1e-12) {
            v = v3;
            c = 3;
          }
        }
        best[i][d][t] = v;
        choice[i][d][t] = c;
      }
    }
  }
  const out: Cover[] = [];
  let d = D;
  let t = T;
  for (let i = 0; i < n; i++) {
    const c = choice[i][d][t];
    out.push(c);
    if (c === 2) d--;
    if (c === 3) t--;
  }
  return out;
}

/** P(at least k of the legs are correct), for independent legs with success probabilities q. */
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

export interface AnalyzeOptions {
  maxDoubles: number;
  maxTriples: number;
}

export function analyzeJackpot(inputs: JackpotLegInput[], opts: AnalyzeOptions): JackpotAnalysis {
  const legsIn = inputs.map((l) => ({ ...l, probs: normalizeProbs(l.probs) }));
  const covers = allocateCovers(legsIn.map((l) => l.probs), opts.maxDoubles, opts.maxTriples);

  const legs: JackpotLeg[] = legsIn.map((l, index) => {
    const order = ranked(l.probs);
    const cover = covers[index];
    const selection = order.slice(0, cover);
    const { badges, reasons } = classifyLeg(l);
    if (cover === 2) {
      badges.push("DOUBLE CHANCE COVER");
      reasons.push(`Cover ${selectionLabel(selection)} lifts this leg from ${Math.round(probOf(l.probs, order[0]) * 100)}% to ${Math.round(selection.reduce((a, o) => a + probOf(l.probs, o), 0) * 100)}%`);
    } else if (cover === 3) {
      badges.push("FULL COVER");
      reasons.push("Too open to call — all three outcomes covered");
    }
    return {
      ...l,
      index,
      favourite: order[0],
      favouriteProbability: probOf(l.probs, order[0]),
      uncertainty: uncertainty(l.probs),
      selection,
      selectionLabel: selectionLabel(selection),
      selectionProbability: selection.reduce((a, o) => a + probOf(l.probs, o), 0),
      badges: badges.filter((b) => !(b === "ANCHOR" && cover > 1)),
      reasons,
    };
  });

  const n = legs.length;
  const q = legs.map((l) => l.selectionProbability);
  const dist = correctCountDistribution(q);
  const doublesUsed = covers.filter((c) => c === 2).length;
  const triplesUsed = covers.filter((c) => c === 3).length;
  const risky = legs.filter((l) => l.badges.includes("DRAW WATCH") || l.badges.includes("UPSET ALERT")).length;

  return {
    legs,
    summary: {
      legs: n,
      combinations: 2 ** doublesUsed * 3 ** triplesUsed,
      doublesUsed,
      triplesUsed,
      singleLineProbability: legs.reduce((a, l) => a * l.favouriteProbability, 1),
      ticketProbability: q.reduce((a, p) => a * p, 1),
      expectedCorrect: q.reduce((a, p) => a + p, 0),
      atLeast: [0, 1, 2, 3].filter((k) => n - k > 0).map((k) => ({ correct: n - k, probability: atLeast(dist, n - k) })),
      anchors: legs.filter((l) => l.badges.includes("ANCHOR")).length,
      drawWatch: legs.filter((l) => l.badges.includes("DRAW WATCH")).length,
      upsetAlerts: legs.filter((l) => l.badges.includes("UPSET ALERT")).length,
      recommendedDoubles: Math.min(risky, 5),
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
  const pct = (v: number) => `${(v * 100).toFixed(v < 0.01 ? 3 : 1)}%`;
  const lines = [`${siteName} — ${operator || "Jackpot"} analysis (${s.legs} legs, ${s.combinations} combination${s.combinations === 1 ? "" : "s"})`, ""];
  for (const l of analysis.legs) {
    const p = l.probs;
    const tag = l.badges.length ? ` [${l.badges.join(", ")}]` : "";
    lines.push(`${String(l.index + 1).padStart(2, " ")}. ${l.home} vs ${l.away} → ${l.selectionLabel}  (1 ${Math.round(p.home * 100)}% · X ${Math.round(p.draw * 100)}% · 2 ${Math.round(p.away * 100)}%)${tag}`);
  }
  lines.push("");
  lines.push(`Ticket probability: ${pct(s.ticketProbability)} · single line: ${pct(s.singleLineProbability)} · expected correct: ${s.expectedCorrect.toFixed(1)}/${s.legs}`);
  lines.push(s.atLeast.map((a) => `≥${a.correct}: ${pct(a.probability)}`).join(" · "));
  lines.push("Statistical model output for information/entertainment only — not betting advice. 18+. Gamble responsibly.");
  return lines.join("\n");
}

/* ---------------- Request validation ---------------- */

export interface AnalyzeRequest {
  operator: string;
  fixtures: ParsedFixture[];
  maxDoubles: number;
  maxTriples: number;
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

  const intIn = (v: unknown, def: number, max: number) =>
    v === undefined ? def : typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : null;
  const maxDoubles = intIn(body.doubles, 3, 10);
  const maxTriples = intIn(body.triples, 0, 5);
  if (maxDoubles === null || maxTriples === null) return { ok: false, error: "Covers: 0–10 doubles and 0–5 triples." };
  if (body.demo !== undefined && typeof body.demo !== "boolean") return { ok: false, error: "Invalid request body." };

  return { ok: true, value: { operator, fixtures, maxDoubles, maxTriples, demo: body.demo === true } };
}
