"use client";

import { Activity } from "lucide-react";
import { useLiveTrackRecord } from "../hooks/use-api";
import type { LiveTrackRecordGroup } from "../lib/forecast-log";
import type { Scores } from "../lib/model-evaluation";
import { Skeleton } from "./ui/Skeleton";

const f3 = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : "—");
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : "—");
const tone = (model: number, other: number) => (model < other ? "text-emerald-300" : "text-amber-300");
const OUTCOME = { home: "1", draw: "X", away: "2" } as const;

function Row({ label, s, base, strong }: { label: string; s: Scores; base?: Scores | null; strong?: boolean }) {
  return (
    <tr className={`border-b border-slate-800/40 last:border-0 ${strong ? "font-semibold" : ""}`}>
      <td className="py-2 text-slate-200">{label}</td>
      <td className="py-2 text-right text-slate-400">{s.n}</td>
      <td className={`py-2 text-right ${base ? tone(s.logLoss, base.logLoss) : "text-slate-200"}`}>{f3(s.logLoss)}</td>
      <td className="py-2 text-right text-slate-300">{f3(s.brier)}</td>
      <td className="py-2 text-right text-slate-200">{pct(s.accuracy)}</td>
    </tr>
  );
}

function Groups({ title, groups }: { title: string; groups: LiveTrackRecordGroup[] }) {
  if (groups.length < 2) return null;
  return (
    <>
      <tr>
        <td colSpan={5} className="pt-3 pb-1 text-[11px] text-slate-500">{title}</td>
      </tr>
      {groups.map((g) => (
        <Row key={g.key} label={g.label} s={g.scores} />
      ))}
    </>
  );
}

export default function LiveTrackRecord() {
  const { data, error, isLoading } = useLiveTrackRecord();

  return (
    <section className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5" aria-label="Live track record">
      <div className="flex items-start gap-2">
        <Activity size={16} className="mt-0.5 text-emerald-300" />
        <div>
          <h2 className="text-sm font-semibold text-white">Live forecasts</h2>
          <p className="text-[11px] text-slate-500">
            Every live prediction is logged before the match and graded from the official 90-minute score. These are real out-of-sample results, not a backtest.
          </p>
        </div>
      </div>

      <div className="mt-4">
        {isLoading && !data ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : error && !data ? (
          <p className="text-xs text-slate-400">The live track record is unavailable right now.</p>
        ) : !data || !data.configured ? (
          <p className="text-xs text-slate-400">Logging starts once a database is connected (DATABASE_URL).</p>
        ) : data.reason ? (
          <p className="text-xs text-slate-400">{data.reason}</p>
        ) : !data.overall ? (
          <p className="text-xs text-slate-400">
            Logging has started{data.pending ? `; ${data.pending} forecast${data.pending === 1 ? "" : "s"} waiting for results` : ""}. Scores appear here once matches finish.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60" tabIndex={0} role="region" aria-label="Live forecast scores by league">
              <table className="w-full min-w-[420px] text-xs tabular-nums">
                <thead className="text-[11px] text-slate-500">
                  <tr className="border-b border-slate-800/80">
                    <th scope="col" className="py-2 text-left font-medium"></th>
                    <th scope="col" className="py-2 text-right font-medium">Matches</th>
                    <th scope="col" className="py-2 text-right font-medium">Log-loss</th>
                    <th scope="col" className="py-2 text-right font-medium">Brier</th>
                    <th scope="col" className="py-2 text-right font-medium">Fav. won</th>
                  </tr>
                </thead>
                <tbody>
                  <Row label="PitchEdge forecasts" s={data.overall} base={data.baseRate} strong />
                  {data.baseRate && <Row label="Naive 45/27/28 split" s={data.baseRate} />}
                  {data.clubElo && (
                    <>
                      <tr>
                        <td colSpan={5} className="pt-3 pb-1 text-[11px] text-slate-500">
                          Against ClubElo (the {data.clubElo.model.n} matches both priced)
                        </td>
                      </tr>
                      <Row label="PitchEdge" s={data.clubElo.model} base={data.clubElo.clubElo} />
                      <Row label="ClubElo" s={data.clubElo.clubElo} />
                    </>
                  )}
                  <Groups title="By league" groups={data.byLeague} />
                  <Groups title="By model" groups={data.byModel} />
                </tbody>
              </table>
            </div>

            {data.recent.length > 0 && (
              <div>
                <div className="text-[11px] text-slate-500">Latest graded</div>
                <ul className="mt-1.5 divide-y divide-slate-800/60 text-[11px] tabular-nums">
                  {data.recent.slice(0, 8).map((r) => (
                    <li key={r.matchId} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="truncate text-slate-300">
                        {r.label} <span className="text-slate-500">· {r.league}</span>
                      </span>
                      <span className="shrink-0 text-slate-400">
                        1 {pct(r.probs.home)} · X {pct(r.probs.draw)} · 2 {pct(r.probs.away)} → <strong className="text-white">{r.score}</strong>{" "}
                        <span className={r.hit ? "text-emerald-300" : "text-rose-300"}>
                          {OUTCOME[r.outcome]} <span className="sr-only">{r.hit ? "(favourite won)" : "(favourite lost)"}</span>
                          <span aria-hidden>{r.hit ? "✓" : "✗"}</span>
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500">
              {data.graded} graded since {new Date(data.since ?? data.generatedAt).toLocaleDateString()}
              {data.pending ? `, ${data.pending} waiting for results` : ""}. Lower log-loss and Brier are better; green means
              better than the comparison below it. Small samples are noisy; judge after a few hundred matches. Postponed or cancelled
              matches are excluded.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
