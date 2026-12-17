import type { DataSource, FootballMatch } from "../types/football";

/**
 * Curated slips built from the match model.
 *
 * Every candidate market for a fixture is priced from the model's 1X2 split (and, for
 * totals, a Poisson model on expected goals). Each fixture contributes at most one leg:
 * its best market by a risk-adjusted score that rewards high probability, model
 * confidence and full data, subject to a minimum fair price so legs aren't trivial.
 *
 * Leg probability is always the chance the leg does NOT lose (for Draw No Bet a draw
 * returns the stake), so the slip's combined probability is the chance the slip doesn't
 * lose, assuming legs are independent.
 */

export type SlipMarket = "HOME" | "AWAY" | "DC_1X" | "DC_X2" | "DNB_HOME" | "DNB_AWAY" | "OVER_1_5" | "UNDER_3_5";
export type ConfidenceBadge = "High" | "Medium" | "Low";
export type VarianceLabel = "Low" | "Medium" | "High";

export interface SlipLeg {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  league: string;
  leagueCode: string;
  kickoff: string;
  market: SlipMarket;
  marketLabel: string;
  /** Chance the leg does not lose, whole percent (one decimal). */
  probability: number;
  fairOdds: number;
  confidence: number;
  confidenceBadge: ConfidenceBadge;
  reasoning: string[];
}

export interface SlipRisk {
  variance: VarianceLabel;
  /** Expected number of losing legs: Σ(1 − p). */
  expectedLosingLegs: number;
  /** Standard deviation of the number of winning legs: √Σ p(1 − p). */
  legStdDev: number;
  weakestLeg: number;
  averageConfidence: number;
}

export interface Slip {
  kind: "daily" | "weekly";
  key: string;
  title: string;
  windowLabel: string;
  legs: SlipLeg[];
  combinedProbability: number;
  combinedFairOdds: number;
  risk: SlipRisk;
  notes: string[];
}

export interface SlipsResponse {
  source: DataSource;
  reason?: string;
  generatedAt: string;
  daily: Slip & { generatedAt: string };
  weekly: Slip & { generatedAt: string };
}

interface Candidate {
  market: SlipMarket;
  p: number; // 0–1, no-loss probability
  odds: number;
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/* ---------------- Keys ---------------- */

export function utcDateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** ISO-8601 week key, e.g. 2026-W51 (weeks start on Monday). */
export function isoWeekKey(d: Date): string {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day); // Thursday of this week decides the year
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Seconds until the end of the UTC day / ISO week containing `d` (minimum 60). */
export function secondsUntilDayEnd(d: Date): number {
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(60, Math.ceil((end - d.getTime()) / 1000));
}

export function secondsUntilWeekEnd(d: Date): number {
  const day = d.getUTCDay() || 7;
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (8 - day));
  return Math.max(60, Math.ceil((end - d.getTime()) / 1000));
}

/* ---------------- Market pricing ---------------- */

/** P(total goals ≥ 2) and P(total goals ≤ 3) for a Poisson total with mean λ. */
export function poissonTotals(lambda: number): { over15: number; under35: number } {
  const l = Number.isFinite(lambda) && lambda > 0 ? lambda : 2.6;
  const e = Math.exp(-l);
  const p0 = e;
  const p1 = e * l;
  const p2 = (e * l * l) / 2;
  const p3 = (e * l * l * l) / 6;
  return { over15: 1 - p0 - p1, under35: p0 + p1 + p2 + p3 };
}

export function marketCandidates(m: FootballMatch): Candidate[] {
  const h = m.homeProbability / 100;
  const d = m.drawProbability / 100;
  const a = m.awayProbability / 100;
  const { over15, under35 } = poissonTotals(m.expectedGoals);
  const out: Candidate[] = [
    { market: "HOME", p: h, odds: 1 / h },
    { market: "AWAY", p: a, odds: 1 / a },
    { market: "DC_1X", p: h + d, odds: 1 / (h + d) },
    { market: "DC_X2", p: d + a, odds: 1 / (d + a) },
    // Draw No Bet: wins with p(win), refunds on a draw. Fair odds = (1 − p(draw)) / p(win).
    { market: "DNB_HOME", p: h + d, odds: (1 - d) / h },
    { market: "DNB_AWAY", p: a + d, odds: (1 - d) / a },
    { market: "OVER_1_5", p: over15, odds: 1 / over15 },
    { market: "UNDER_3_5", p: under35, odds: 1 / under35 },
  ];
  return out.filter((c) => Number.isFinite(c.odds) && c.p > 0 && c.p < 1);
}

export function marketLabel(market: SlipMarket, m: Pick<FootballMatch, "homeTeam" | "awayTeam">): string {
  switch (market) {
    case "HOME":
      return `${m.homeTeam} to win`;
    case "AWAY":
      return `${m.awayTeam} to win`;
    case "DC_1X":
      return `Double chance 1X (${m.homeTeam} or draw)`;
    case "DC_X2":
      return `Double chance X2 (draw or ${m.awayTeam})`;
    case "DNB_HOME":
      return `Draw no bet: ${m.homeTeam}`;
    case "DNB_AWAY":
      return `Draw no bet: ${m.awayTeam}`;
    case "OVER_1_5":
      return "Over 1.5 goals";
    case "UNDER_3_5":
      return "Under 3.5 goals";
  }
}

export function confidenceBadge(confidence: number): ConfidenceBadge {
  if (confidence >= 70) return "High";
  if (confidence >= 50) return "Medium";
  return "Low";
}

/* ---------------- Reasoning ---------------- */

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;

export function legReasoning(m: FootballMatch, market: SlipMarket, p: number): string[] {
  const reasons: string[] = [];
  const hs = m.homeStrength;
  const as = m.awayStrength;
  const pct = (v: number) => `${Math.round(v)}%`;

  if (market === "OVER_1_5" || market === "UNDER_3_5") {
    reasons.push(`Model expects ${m.expectedGoals.toFixed(1)} total goals → ${pct(p * 100)} by Poisson`);
    if (hs && as) {
      reasons.push(
        market === "OVER_1_5"
          ? `Attack: ${hs.gfPerGame.toFixed(2)} and ${as.gfPerGame.toFixed(2)} goals scored per game`
          : `Defence: ${hs.gaPerGame.toFixed(2)} and ${as.gaPerGame.toFixed(2)} goals conceded per game`
      );
    }
    return reasons;
  }

  const homeSide = market === "HOME" || market === "DC_1X" || market === "DNB_HOME";
  const team = homeSide ? m.homeTeam : m.awayTeam;
  const self = homeSide ? hs : as;
  const opp = homeSide ? as : hs;
  if (self && opp) {
    reasons.push(`${team}: ${self.ppg.toFixed(2)} PPG vs ${opp.ppg.toFixed(2)}; GD/game ${signed(self.gfPerGame - self.gaPerGame)} vs ${signed(opp.gfPerGame - opp.gaPerGame)}`);
    if (self.form.length) reasons.push(`Form ${self.form.join("")} vs ${opp.form.join("") || "—"}`);
  } else {
    reasons.push("Limited table data — probabilities lean on league-average priors");
  }
  const split = `${m.homeProbability}/${m.drawProbability}/${m.awayProbability}`;
  if (market === "DC_1X" || market === "DC_X2") reasons.push(`1X2 split ${split}: the draw (${m.drawProbability}%) is covered`);
  else if (market === "DNB_HOME" || market === "DNB_AWAY") reasons.push(`1X2 split ${split}: stake returned on a draw`);
  else reasons.push(`1X2 split ${split}${homeSide ? " with home advantage" : ""}`);
  return reasons.slice(0, 3);
}

/* ---------------- Ranking ---------------- */

export interface RankOptions {
  /** Minimum fair odds for a leg, so slips aren't padded with near-certainties. */
  minOdds: number;
  /** Minimum no-loss probability for a leg. */
  minProbability: number;
  minConfidence: number;
  /** Weekly mode: extra weight for home favourites, double-chance cover and tight defences. */
  conservative: boolean;
}

export interface RankedLeg extends SlipLeg {
  score: number;
}

export function scoreCandidate(m: FootballMatch, c: Candidate, opts: Pick<RankOptions, "conservative">): number {
  const confFactor = 0.6 + 0.4 * (m.confidence / 100);
  const dataFactor = m.dataQuality === "full" ? 1 : 0.85;
  // Totals don't depend on the 1X2 split, so model confidence matters less for them.
  const totals = c.market === "OVER_1_5" || c.market === "UNDER_3_5";
  let score = c.p * (totals ? 0.9 + 0.1 * confFactor : confFactor) * dataFactor;
  if (opts.conservative) {
    if (c.market === "HOME" || c.market === "DC_1X" || c.market === "DNB_HOME") score += 0.02;
    if (c.market === "DC_1X" || c.market === "DC_X2") score += 0.01;
    const hs = m.homeStrength;
    const as = m.awayStrength;
    if (c.market === "UNDER_3_5" && hs && as && hs.gaPerGame < 1.1 && as.gaPerGame < 1.1) score += 0.02;
  }
  return score;
}

function toLeg(m: FootballMatch, c: Candidate, score: number): RankedLeg {
  return {
    matchId: m.id,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    league: m.league,
    leagueCode: m.leagueCode,
    kickoff: m.kickoff,
    market: c.market,
    marketLabel: marketLabel(c.market, m),
    probability: round1(c.p * 100),
    fairOdds: round2(c.odds),
    confidence: m.confidence,
    confidenceBadge: confidenceBadge(m.confidence),
    reasoning: legReasoning(m, c.market, c.p),
    score,
  };
}

const byScore = (a: RankedLeg, b: RankedLeg) =>
  b.score - a.score || a.kickoff.localeCompare(b.kickoff) || a.matchId.localeCompare(b.matchId) || a.market.localeCompare(b.market);

/** Every eligible (fixture, market) candidate, ranked best-first with a deterministic tie-break. */
export function rankCandidates(matches: FootballMatch[], opts: RankOptions): RankedLeg[] {
  const out: RankedLeg[] = [];
  for (const m of matches) {
    if (m.status !== "scheduled" || m.confidence < opts.minConfidence) continue;
    for (const c of marketCandidates(m)) {
      if (c.odds >= opts.minOdds && c.p >= opts.minProbability) out.push(toLeg(m, c, scoreCandidate(m, c, opts)));
    }
  }
  return out.sort(byScore);
}

/** Best eligible leg for each fixture, ranked best-first. */
export function rankLegs(matches: FootballMatch[], opts: RankOptions): RankedLeg[] {
  const seen = new Set<string>();
  return rankCandidates(matches, opts).filter((l) => !seen.has(l.matchId) && Boolean(seen.add(l.matchId)));
}

export const isTotals = (m: SlipMarket) => m === "OVER_1_5" || m === "UNDER_3_5";
/** At most this many goal-total legs per slip, so a slip isn't one correlated bet on goals. */
export const MAX_TOTALS_LEGS = 2;

/**
 * Greedy slip selection: best candidates first, one leg per fixture, at most
 * MAX_TOTALS_LEGS totals — a fixture whose best market is blocked falls back to its next
 * best eligible market.
 */
export function selectLegs(candidates: RankedLeg[], count: number, exclude: Set<string> = new Set()): RankedLeg[] {
  const used = new Set(exclude);
  const picked: RankedLeg[] = [];
  let totals = 0;
  for (const c of candidates) {
    if (picked.length >= count) break;
    if (used.has(c.matchId)) continue;
    if (isTotals(c.market) && totals >= MAX_TOTALS_LEGS) continue;
    picked.push(c);
    used.add(c.matchId);
    if (isTotals(c.market)) totals++;
  }
  return picked;
}

export function slipRisk(legs: SlipLeg[]): SlipRisk {
  const ps = legs.map((l) => l.probability / 100);
  const combined = ps.reduce((acc, p) => acc * p, 1);
  const variance: VarianceLabel = combined >= 0.4 ? "Low" : combined >= 0.2 ? "Medium" : "High";
  return {
    variance: legs.length === 0 ? "High" : variance,
    expectedLosingLegs: round2(ps.reduce((acc, p) => acc + (1 - p), 0)),
    legStdDev: round2(Math.sqrt(ps.reduce((acc, p) => acc + p * (1 - p), 0))),
    weakestLeg: ps.length ? round1(Math.min(...ps) * 100) : 0,
    averageConfidence: legs.length ? Math.round(legs.reduce((acc, l) => acc + l.confidence, 0) / legs.length) : 0,
  };
}

function finishSlip(base: Omit<Slip, "combinedProbability" | "combinedFairOdds" | "risk">): Slip {
  const legs = [...base.legs].sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.matchId.localeCompare(b.matchId));
  const combined = legs.reduce((acc, l) => acc * (l.probability / 100), 1);
  const odds = legs.reduce((acc, l) => acc * l.fairOdds, 1);
  return {
    ...base,
    legs,
    combinedProbability: legs.length ? round1(combined * 100) : 0,
    combinedFairOdds: legs.length ? round2(odds) : 0,
    risk: slipRisk(legs),
  };
}

function stripScore(leg: RankedLeg): SlipLeg {
  const copy: Partial<RankedLeg> = { ...leg };
  delete copy.score;
  return copy as SlipLeg;
}

export const DAILY_LEGS = 5;
export const WEEKLY_MAX_LEGS = 6;
export const WEEKLY_MIN_LEGS = 3;

/**
 * Daily Top-5: today's (UTC) scheduled fixtures. If today has fewer than five eligible
 * fixtures, the slip is topped up from the next 48 hours and says so.
 */
export function buildDailySlip(matches: FootballMatch[], now: Date): Slip {
  const today = utcDateKey(now);
  const opts: RankOptions = { minOdds: 1.2, minProbability: 0.55, minConfidence: 25, conservative: false };
  const upcoming = matches.filter((m) => new Date(m.kickoff).getTime() > now.getTime());
  const isToday = (m: FootballMatch) => m.kickoff.slice(0, 10) === today;
  const horizon = now.getTime() + 48 * 3600_000;
  const todays = rankCandidates(upcoming.filter(isToday), opts);
  const later = rankCandidates(upcoming.filter((m) => !isToday(m) && new Date(m.kickoff).getTime() <= horizon), opts);
  const notes: string[] = [];
  // Today first; top up from the next 48 hours only if today is short.
  let legs = selectLegs(todays, DAILY_LEGS);
  if (legs.length < DAILY_LEGS) {
    const todayCount = legs.length;
    legs = selectLegs([...todays, ...later], DAILY_LEGS);
    if (legs.length > todayCount) {
      notes.push(
        todayCount === 0
          ? "No qualifying fixtures left today — selections come from the next 48 hours."
          : `Only ${todayCount} qualifying fixture${todayCount === 1 ? "" : "s"} today — topped up from the next 48 hours.`
      );
    }
  }
  if (legs.length < DAILY_LEGS) notes.push(`Only ${legs.length} leg${legs.length === 1 ? "" : "s"} met the quality bar — no padding with weak selections.`);
  return finishSlip({
    kind: "daily",
    key: today,
    title: "Daily Top-5 Slip",
    windowLabel: `Fixtures on ${today} (UTC)`,
    legs: legs.map(stripScore),
    notes,
  });
}

/** Conservative weekly accumulator: only the steadiest legs of the next 7 days. */
export function buildWeeklySlip(matches: FootballMatch[], now: Date): Slip {
  const horizon = now.getTime() + 7 * 86_400_000;
  const opts: RankOptions = { minOdds: 1.1, minProbability: 0.7, minConfidence: 50, conservative: true };
  const pool = matches.filter((m) => {
    const t = new Date(m.kickoff).getTime();
    return t > now.getTime() && t <= horizon;
  });
  const legs = selectLegs(rankCandidates(pool, opts), WEEKLY_MAX_LEGS);
  const notes: string[] = [
    "Prioritises home favourites, double-chance cover and tight defences; every leg is ≥ 70% to not lose.",
  ];
  if (legs.length < WEEKLY_MIN_LEGS) notes.push("Too few fixtures met the conservative bar this week — no slip is better than a forced one.");
  return finishSlip({
    kind: "weekly",
    key: isoWeekKey(now),
    title: "Safe Weekly Slip",
    windowLabel: `Next 7 days from ${utcDateKey(now)}`,
    legs: legs.length >= WEEKLY_MIN_LEGS ? legs.map(stripScore) : [],
    notes,
  });
}

/* ---------------- Export ---------------- */

export function formatSlipText(slip: Slip, siteName = "PitchEdge AI"): string {
  const lines = [`${siteName} — ${slip.title} (${slip.key})`, ""];
  slip.legs.forEach((l, i) => {
    lines.push(`${i + 1}. ${l.homeTeam} vs ${l.awayTeam} (${l.league}, ${l.kickoff.slice(0, 16).replace("T", " ")} UTC)`);
    lines.push(`   ${l.marketLabel} — ${l.probability}% · fair odds ${l.fairOdds.toFixed(2)} · ${l.confidenceBadge} confidence`);
  });
  lines.push("");
  lines.push(`Combined: ${slip.combinedProbability}% · fair odds ${slip.combinedFairOdds.toFixed(2)} · variance ${slip.risk.variance}`);
  lines.push("Statistical model output for information only — not betting advice. 18+. Gamble responsibly.");
  return lines.join("\n");
}
