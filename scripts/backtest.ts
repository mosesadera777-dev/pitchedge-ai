/**
 * Daily walk-forward backtest, run by .github/workflows/backtest.yml (too CPU-heavy for a
 * Cloudflare Worker request). Reads each league's results from the site
 * (GET /api/model/inputs, CRON_SECRET), backtests them here, and stores the report and
 * model decision on the site (POST /api/model/report).
 *
 *   SITE_URL=https://… CRON_SECRET=… npx tsx scripts/backtest.ts
 */
import { TABLE_COMPETITIONS } from "../src/lib/leagues";
import { walkForward } from "../src/lib/model-evaluation";
import { buildLeagueModel, buildModelReport, type LeagueBacktest, type StoredLeagueModels } from "../src/lib/model-report";
import type { BacktestInput } from "../src/lib/model-service";

const site = (process.env.SITE_URL ?? "").replace(/\/+$/, "");
const secret = process.env.CRON_SECRET ?? "";
if (!site || !secret) {
  console.log("SITE_URL or CRON_SECRET is not set; skipping.");
  process.exit(0);
}
const headers = { Authorization: `Bearer ${secret}` };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function input(code: string): Promise<BacktestInput | null> {
  // football-data.org allows 10 requests a minute: the site loads at most two files per
  // call, so wait and retry while it reports the league as pending.
  for (let attempt = 1; attempt <= 6; attempt++) {
    const res = await fetch(`${site}/api/model/inputs?league=${code}`, { headers });
    if (res.status === 200) return (await res.json()) as BacktestInput;
    if (res.status !== 202 && res.status !== 429 && res.status < 500) {
      console.log(`${code}: HTTP ${res.status} ${await res.text()}`);
      return null;
    }
    console.log(`${code}: HTTP ${res.status}, retrying (${attempt}/6)`);
    await sleep(15_000);
  }
  return null;
}

async function main() {
  const backtests: LeagueBacktest[] = [];
  const inputs: BacktestInput[] = [];
  const pending: string[] = [];
  for (const l of TABLE_COMPETITIONS) {
    const data = await input(l.code);
    if (!data || data.results.length === 0) {
      pending.push(l.name);
      continue;
    }
    const started = Date.now();
    const records = walkForward(data.results);
    console.log(`${l.code}: ${data.results.length} results → ${records.length} backtested in ${Date.now() - started} ms`);
    backtests.push({ code: l.code, name: l.name, results: data.results.length, records });
    inputs.push(data);
  }
  if (backtests.length === 0) throw new Error("No league could be backtested.");
  const { report, decision } = buildModelReport(backtests, pending);

  // Today's fits with the adopted xG weight, so the site's requests needn't refit them.
  const now = new Date();
  const models: StoredLeagueModels = { generatedAt: now.toISOString(), leagues: {} };
  for (const data of inputs) {
    const model = buildLeagueModel(data.results, now, decision.xg?.weight ?? 0);
    if (model) models.leagues[data.code] = { results: data.results.length, lastDate: data.results[data.results.length - 1]?.date ?? "", model };
  }

  const res = await fetch(`${site}/api/model/report`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ report, decision, models }),
  });
  console.log(`POST /api/model/report: HTTP ${res.status} ${await res.text()}`);
  if (!res.ok) process.exit(1);
  const p = report.pooled;
  if (p) console.log(`Pooled: ${p.n} matches, log-loss ${p.model.logLoss.toFixed(4)} (naive ${p.baseRate.logLoss.toFixed(4)})`);
  console.log(`Decision: xG weight ${decision.xg?.weight ?? 0}, calibration ${decision.calibration.adopted ? "adopted" : "not adopted"}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
