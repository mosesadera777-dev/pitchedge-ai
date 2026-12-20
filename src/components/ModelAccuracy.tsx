"use client";

import { Target } from "lucide-react";
import { useModelAccuracy } from "../hooks/use-api";
import type { Scores } from "../lib/model-evaluation";
import { Skeleton } from "./ui/Skeleton";

const f3 = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : "—");
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");

/** Green when the scoreline model beats the comparison (lower is better). */
const tone = (model: number, other: number) => (model < other ? "text-emerald-300" : "text-amber-300");

function Row({ label, n, model, baseline, baseRate, elo, market, strong }: { label: string; n: number; model: Scores; baseline: Scores; baseRate: Scores; elo?: Scores; market?: { n: number; model: Scores; market: Scores }; strong?: boolean }) {
  return (
    <tr className={`border-b border-slate-800/40 last:border-0 ${strong ? "font-semibold" : ""}`}>
      <td className="py-2 text-slate-200">{label}</td>
      <td className="py-2 text-right text-slate-400">{n}</td>
      <td className={`py-2 text-right ${tone(model.logLoss, baseline.logLoss)}`}>{f3(model.logLoss)}</td>
      <td className="py-2 text-right text-slate-400">{f3(baseline.logLoss)}</td>
      <td className="hidden py-2 text-right text-slate-400 md:table-cell">{elo ? f3(elo.logLoss) : "—"}</td>
      <td className="hidden py-2 text-right text-slate-500 sm:table-cell">{f3(baseRate.logLoss)}</td>
      <td
        className="hidden py-2 text-right text-sky-300 md:table-cell"
        title={market ? `Bookmakers' de-vigged closing odds on ${market.n} of these matches (model on the same matches: ${f3(market.model.logLoss)})` : undefined}
      >
        {market ? f3(market.market.logLoss) : "—"}
      </td>
      <td className={`py-2 text-right ${tone(model.brier, baseline.brier)}`}>{f3(model.brier)}</td>
      <td className="hidden py-2 text-right text-slate-400 sm:table-cell">{f3(baseline.brier)}</td>
      <td className="py-2 text-right text-slate-200">{pct(model.accuracy)}</td>
    </tr>
  );
}

export default function ModelAccuracy() {
  const { data, error, isLoading } = useModelAccuracy();

  return (
    <section className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5" aria-label="Model accuracy">
      <div className="flex items-start gap-2">
        <Target size={16} className="mt-0.5 text-emerald-300" />
        <div>
          <h2 className="text-sm font-semibold text-white">Model accuracy (walk-forward backtest)</h2>
          <p className="text-[11px] text-slate-500">
            Every match predicted only from results before it. Log-loss and Brier score: lower is better. Compared with the previous ratings model and naive home/draw/away base rates, and, where Football-Data.co.uk has closing odds, the bookmakers&apos; de-vigged closing prices (the toughest public benchmark).
          </p>
        </div>
      </div>

      <div className="mt-4">
        {isLoading && !data ? (
          <Skeleton className="h-40 rounded-xl" />
        ) : error && !data ? (
          <p className="text-xs text-slate-400">Model accuracy is unavailable right now.</p>
        ) : !data || data.source === "unavailable" ? (
          <p className="text-xs text-slate-400">{data?.reason ?? "Backtests need live results."}</p>
        ) : (
          <div className="space-y-4">
            {data.leagues.length === 0 ? (
              <p className="text-xs text-slate-400">The backtest runs once a day. Results appear here after the next run.</p>
            ) : (
              <div className="overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60" tabIndex={0} role="region" aria-label="Backtest accuracy by league">
                <table className="w-full min-w-[560px] text-xs tabular-nums">
                  <thead className="text-[11px] text-slate-500">
                    <tr className="border-b border-slate-800/80">
                      <th scope="col" className="py-2 text-left font-medium">League</th>
                      <th scope="col" className="py-2 text-right font-medium">Matches</th>
                      <th scope="col" className="py-2 text-right font-medium">Log-loss</th>
                      <th scope="col" className="py-2 text-right font-medium">Old</th>
                      <th scope="col" className="hidden py-2 text-right font-medium md:table-cell">Elo</th>
                      <th scope="col" className="hidden py-2 text-right font-medium sm:table-cell">Base rate</th>
                      <th scope="col" className="hidden py-2 text-right font-medium md:table-cell" title="Bookmakers' closing odds (Football-Data.co.uk), the sharpest public benchmark">Market</th>
                      <th scope="col" className="py-2 text-right font-medium">Brier</th>
                      <th scope="col" className="hidden py-2 text-right font-medium sm:table-cell">Old</th>
                      <th scope="col" className="py-2 text-right font-medium">Fav. won</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.leagues.map((l) => (
                      <Row key={l.code} label={l.name} n={l.summary.n} model={l.summary.model} baseline={l.summary.baseline} baseRate={l.summary.baseRate} elo={l.summary.elo} market={l.summary.market} />
                    ))}
                    {data.pooled && data.leagues.length > 1 && (
                      <Row label="All leagues" n={data.pooled.n} model={data.pooled.model} baseline={data.pooled.baseline} baseRate={data.pooled.baseRate} elo={data.pooled.elo} market={data.pooled.market} strong />
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {data.reliability.some((b) => b.n > 0) && (
              <div>
                <div className="text-[11px] text-slate-500">Calibration: favourite&apos;s predicted chance vs how often it won</div>
                <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] tabular-nums">
                  {data.reliability
                    .filter((b) => b.n > 0)
                    .map((b) => (
                      <span key={b.from} className="rounded-md bg-slate-950/60 px-2 py-1 text-slate-300 ring-1 ring-inset ring-slate-800">
                        {pct(b.from)}–{pct(b.to)}: predicted <strong className="text-white">{pct(b.predicted)}</strong>, won{" "}
                        <strong className="text-white">{pct(b.observed)}</strong> <span className="text-slate-500">({b.n})</span>
                      </span>
                    ))}
                </div>
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500">
              Live forecast = Dixon-Coles
              {data.decision.xg?.weight ? ` on ${Math.round((1 - data.decision.xg.weight) * 100)}% goals / ${Math.round(data.decision.xg.weight * 100)}% xG` : ""}
              {data.decision.rest.adopted ? " with short-rest adjustment" : ""}
              {data.decision.elo.weight > 0 ? `, ${Math.round(data.decision.elo.weight * 100)}% Elo blend` : ""}
              {data.decision.calibration.adopted ? ", isotonic-calibrated" : ""}. Each step is adopted only if it lowers log-loss on the most recent 30% of backtest matches.
              {data.decision.xg ? ` xG: ${data.decision.xg.reason}.` : ""}
              {" "}Rest: {data.decision.rest.reason}. Elo: {data.decision.elo.reason}. Calibration: {data.decision.calibration.reason}
              {data.decision.calibration.holdout ? ` (${f3(data.decision.calibration.holdout.raw)} raw vs ${f3(data.decision.calibration.holdout.calibrated)} calibrated, ${data.decision.calibration.holdout.n} matches)` : ""}.
              {data.pending.length ? ` Still loading: ${data.pending.join(", ")}.` : ""} Past accuracy does not guarantee future results.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
