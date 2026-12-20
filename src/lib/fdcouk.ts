/**
 * Football-Data.co.uk (free CSV files, no key): match results with expected goals (current
 * season) and bookmakers' closing 1X2 odds, joined onto football-data.org results by date,
 * score and team name.
 *
 * - xG feeds an xG-informed Dixon-Coles variant that the backtest adopts only if it helps.
 * - Closing odds are a benchmark only (the hardest one there is) and never a model input.
 */
import type { SeasonResult } from "./football-data";
import { teamNamesMatch } from "./player-props";

export const FDCOUK_BASE_URL = "https://www.football-data.co.uk/mmz4281";

/** Our competition code → Football-Data.co.uk file. */
export const FDCOUK_FILES: Record<string, string> = {
  PL: "E0",
  ELC: "E1",
  PD: "SP1",
  BL1: "D1",
  SA: "I1",
  FL1: "F1",
  DED: "N1",
  PPL: "P1",
};

export interface Probs {
  home: number;
  draw: number;
  away: number;
}

export interface FdcoukRow {
  /** yyyy-mm-dd (UK date). */
  date: string;
  home: string;
  away: string;
  homeGoals: number;
  awayGoals: number;
  homeXg?: number;
  awayXg?: number;
  /** De-vigged closing consensus (average closing odds, else Pinnacle, else Bet365). */
  closing?: Probs;
}

/** European season code: Aug 2026 – Jun 2027 → "2627". */
export function seasonCode(startYear: number): string {
  const two = (y: number) => String(y % 100).padStart(2, "0");
  return `${two(startYear)}${two(startYear + 1)}`;
}

export const seasonStartYear = (d: Date) => (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);

/** Minimal CSV parser (handles quoted fields and a UTF-8 BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

/** Proportional de-vig of decimal 1X2 odds. */
export function devigOdds(h: number, d: number, a: number): Probs | null {
  if (![h, d, a].every((o) => Number.isFinite(o) && o > 1)) return null;
  const s = 1 / h + 1 / d + 1 / a;
  return { home: 1 / h / s, draw: 1 / d / s, away: 1 / a / s };
}

function isoDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(raw.trim());
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

const numOrUndef = (v: string | undefined) => {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export function parseFdcoukCsv(text: string): FdcoukRow[] {
  const [header, ...lines] = parseCsv(text);
  if (!header) return [];
  const col = new Map(header.map((h, i) => [h.trim(), i]));
  const get = (row: string[], name: string) => {
    const i = col.get(name);
    return i === undefined ? undefined : row[i];
  };
  const closingSets = [
    ["AvgCH", "AvgCD", "AvgCA"],
    ["PSCH", "PSCD", "PSCA"],
    ["B365CH", "B365CD", "B365CA"],
  ];
  const out: FdcoukRow[] = [];
  for (const row of lines) {
    const date = isoDate(get(row, "Date") ?? "");
    const home = (get(row, "HomeTeam") ?? get(row, "Home") ?? "").trim();
    const away = (get(row, "AwayTeam") ?? get(row, "Away") ?? "").trim();
    const hg = numOrUndef(get(row, "FTHG") ?? get(row, "HG"));
    const ag = numOrUndef(get(row, "FTAG") ?? get(row, "AG"));
    if (!date || !home || !away || hg === undefined || ag === undefined) continue;
    const hx = numOrUndef(get(row, "HxG"));
    const ax = numOrUndef(get(row, "AxG"));
    let closing: Probs | null = null;
    for (const [h, d, a] of closingSets) {
      closing = devigOdds(Number(get(row, h)), Number(get(row, d)), Number(get(row, a)));
      if (closing) break;
    }
    out.push({
      date,
      home,
      away,
      homeGoals: hg,
      awayGoals: ag,
      ...(hx !== undefined && ax !== undefined && hx >= 0 && ax >= 0 ? { homeXg: hx, awayXg: ax } : {}),
      ...(closing ? { closing } : {}),
    });
  }
  return out;
}

const DAY = 86_400_000;

/**
 * Finds each result's row: same score, played within a day (UK vs UTC dates), and the home
 * or away name matching (both when several rows qualify). Rows are used at most once.
 */
export function joinRows(results: SeasonResult[], rows: FdcoukRow[]): Map<number, FdcoukRow> {
  const byScore = new Map<string, FdcoukRow[]>();
  for (const r of rows) {
    const k = `${r.homeGoals}-${r.awayGoals}`;
    byScore.set(k, [...(byScore.get(k) ?? []), r]);
  }
  const used = new Set<FdcoukRow>();
  const out = new Map<number, FdcoukRow>();
  for (const res of results) {
    const day = Date.parse(res.date.slice(0, 10));
    const near = (byScore.get(`${res.homeGoals}-${res.awayGoals}`) ?? []).filter(
      (r) => !used.has(r) && Math.abs(Date.parse(r.date) - day) <= DAY
    );
    const both = near.filter((r) => teamNamesMatch(r.home, res.homeName) && teamNamesMatch(r.away, res.awayName));
    const one = near.filter((r) => teamNamesMatch(r.home, res.homeName) || teamNamesMatch(r.away, res.awayName));
    const hit = both.length === 1 ? both[0] : both.length === 0 && one.length === 1 ? one[0] : null;
    if (hit) {
      used.add(hit);
      out.set(res.id, hit);
    }
  }
  return out;
}

/** Results with xG attached, plus closing odds keyed by result id. */
export function enrichResults(
  results: SeasonResult[],
  rows: FdcoukRow[]
): { results: Array<SeasonResult & { homeXg?: number; awayXg?: number; market?: Probs }>; matched: number; withXg: number } {
  const joined = joinRows(results, rows);
  let withXg = 0;
  const enriched = results.map((r) => {
    const row = joined.get(r.id);
    if (!row) return r;
    if (row.homeXg !== undefined) withXg++;
    return {
      ...r,
      ...(row.homeXg !== undefined && row.awayXg !== undefined ? { homeXg: row.homeXg, awayXg: row.awayXg } : {}),
      ...(row.closing ? { market: row.closing } : {}),
    };
  });
  return { results: enriched, matched: joined.size, withXg };
}
