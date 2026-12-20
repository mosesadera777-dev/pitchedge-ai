"use client";

import { useState } from "react";
import Link from "next/link";
import { Database, History, LoaderCircle, Trash2, Undo2 } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ApiError, HISTORY_KEY, fetchJson, useHistory, useSession } from "../hooks/use-api";
import { formatUnits } from "../lib/format";
import type { PredictionResult, SavedPrediction } from "../types/football";
import AutoSettleButton from "./AutoSettleButton";
import StatsCard from "./StatsCard";
import ReadOnlyBadge from "./ui/ReadOnlyBadge";
import { TableSkeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

const RESULT_STYLE: Record<PredictionResult, string> = {
  PENDING: "bg-slate-500/15 text-slate-300",
  WON: "bg-emerald-500/15 text-emerald-300",
  LOST: "bg-rose-500/15 text-rose-300",
  VOID: "bg-slate-500/15 text-slate-400",
};

function SetupGuide({ isAdmin }: { isAdmin: boolean }) {
  if (!isAdmin) {
    return (
      <EmptyState
        icon={<History size={20} />}
        title="Track record coming soon"
        description="The public ledger of tracked picks isn't enabled on this site yet. Fixtures, standings, analytics and player props are fully available."
        action={<Link href="/" className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400">Browse fixtures</Link>}
      />
    );
  }
  return (
    <EmptyState
      icon={<Database size={20} />}
      title="Track record needs a database"
      description={
        <>
          Set <code className="rounded bg-slate-800 px-1 text-slate-200">DATABASE_URL</code> to a Postgres (Neon)
          connection string and run <code className="rounded bg-slate-800 px-1 text-slate-200">db/schema.sql</code> once.
          See the README for step-by-step setup.
        </>
      }
    />
  );
}

function RowActions({ row, busy, onSettle, onDelete }: {
  row: SavedPrediction;
  busy: boolean;
  onSettle: (row: SavedPrediction, result: PredictionResult) => void;
  onDelete: (row: SavedPrediction) => void;
}) {
  if (busy) return <LoaderCircle size={15} className="animate-spin text-slate-400" aria-label="Updating" />;
  const btn = "rounded-md px-2 py-1 text-[11px] font-semibold ring-1 ring-inset transition";
  return (
    <div className="flex flex-wrap items-center gap-1">
      {row.result === "PENDING" ? (
        <>
          <button type="button" onClick={() => onSettle(row, "WON")} className={`${btn} bg-emerald-500/10 text-emerald-300 ring-emerald-500/30 hover:bg-emerald-500/20`}>Won</button>
          <button type="button" onClick={() => onSettle(row, "LOST")} className={`${btn} bg-rose-500/10 text-rose-300 ring-rose-500/30 hover:bg-rose-500/20`}>Lost</button>
          <button type="button" onClick={() => onSettle(row, "VOID")} className={`${btn} text-slate-400 ring-slate-700 hover:bg-slate-800`}>Void</button>
        </>
      ) : (
        <button type="button" onClick={() => onSettle(row, "PENDING")} aria-label="Undo settlement" title="Undo settlement" className={`${btn} inline-flex items-center gap-1 text-slate-400 ring-slate-700 hover:bg-slate-800`}>
          <Undo2 size={12} /> Undo
        </button>
      )}
      <button type="button" onClick={() => onDelete(row)} aria-label={`Delete ${row.match_label}`} title="Delete" className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/**
 * The operator's hand-tracked picks. With `hideWhenEmpty` (the public Track record page)
 * it renders nothing for visitors until there is something to show.
 */
export default function HistoryLedger({ hideWhenEmpty = false }: { hideWhenEmpty?: boolean }) {
  const { data, error, isLoading, mutate } = useHistory();
  const session = useSession();
  const canEdit = session.authenticated;
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const run = async (id: number, action: () => Promise<unknown>) => {
    setBusyId(id);
    setActionError(null);
    try {
      await action();
      await mutate();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) void session.mutate();
      setActionError(err instanceof ApiError && err.status !== 500 ? err.message : "Update failed.");
    } finally {
      setBusyId(null);
    }
  };

  const settle = (row: SavedPrediction, result: PredictionResult) =>
    run(row.id, () =>
      fetchJson(HISTORY_KEY, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, result }),
      })
    );

  const remove = (row: SavedPrediction) => {
    if (!window.confirm(`Remove "${row.match_label}" from your track record?`)) return;
    void run(row.id, () => fetchJson(`${HISTORY_KEY}?id=${row.id}`, { method: "DELETE" }));
  };

  if (hideWhenEmpty && !canEdit && (!data?.configured || data.predictions.length === 0)) return null;

  if (isLoading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <StatsCard key={i} title="Loading" value="" loading />)}
        </div>
        <TableSkeleton rows={6} />
      </div>
    );
  }
  if (error && !data) return <ErrorState message="The track record could not be loaded. Please try again." onRetry={() => void mutate()} />;
  if (!data?.configured) return <SetupGuide isAdmin={canEdit} />;

  const { predictions, stats } = data;

  return (
    <div className="space-y-6">
      {hideWhenEmpty && (
        <div>
          <h2 className="text-base font-semibold text-white">Operator picks</h2>
          <p className="text-xs text-slate-500">Picks the site operator tracked by hand, settled after full time.</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatsCard title="Hit rate" value={stats.hitRate === null ? "—" : `${stats.hitRate}%`} description={`${stats.won} won / ${stats.settled} settled`} />
        <StatsCard title="Net units" value={formatUnits(stats.netUnits)} description={`Flat stakes · ${stats.staked}u risked`} />
        <StatsCard title="ROI" value={stats.roi === null ? "—" : `${stats.roi > 0 ? "+" : ""}${stats.roi}%`} description="Return per unit staked" />
        <StatsCard title="Pending" value={stats.pending} description={`${stats.total} tracked · ${stats.void} void`} />
      </div>

      {stats.cumulative.length >= 2 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-white">Cumulative units</h2>
          <p className="text-[11px] text-slate-500">Running profit/loss across settled picks</p>
          <div className="mt-4 h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={stats.cumulative} margin={{ top: 5, right: 8, bottom: 0, left: -18 }}>
                <defs>
                  <linearGradient id="netFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#55ad82" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#55ad82" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#2a2a27" vertical={false} />
                <XAxis dataKey="n" tick={{ fill: "#77776f", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fill: "#77776f", fontSize: 11 }} tickLine={false} axisLine={false} />
                <ReferenceLine y={0} stroke="#595953" />
                <Tooltip
                  contentStyle={{ background: "#191917", border: "1px solid #2a2a27", borderRadius: 8, fontSize: 12 }}
                  labelFormatter={(_, p) => p?.[0]?.payload?.label ?? ""}
                  formatter={(v) => [`${v}u`, "Net"]}
                />
                <Area type="monotone" dataKey="net" stroke="#55ad82" strokeWidth={2} fill="url(#netFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {stats.byTier.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-white">Accuracy by signal tier</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {stats.byTier.map((t) => (
              <div key={t.tier} className="rounded-lg bg-slate-950/60 px-3 py-2.5">
                <div className="text-[11px] text-slate-400">{t.tier}</div>
                <div className="text-sm font-semibold tabular-nums text-white">{t.hitRate}% <span className="text-[11px] font-normal text-slate-500">({t.won}/{t.settled})</span></div>
                <div className="mt-1.5 h-1 rounded-full bg-slate-800">
                  <div className="h-1 rounded-full bg-emerald-400" style={{ width: `${t.hitRate ?? 0}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40">
        <div className="border-b border-slate-800/80 p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-white">Tracked picks</h2>
          <p className="text-[11px] text-slate-500">Settle each pick after full time to keep the hit rate honest.</p>
          {canEdit && <AutoSettleButton pending={stats.pending} />}
          {!canEdit && !session.isLoading && (
            <div className="mt-2">
              <ReadOnlyBadge next="/history" action="settle or remove picks" />
            </div>
          )}
          {actionError && <p role="alert" className="mt-2 text-xs text-rose-300">{actionError}</p>}
        </div>

        {predictions.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={<History size={20} />}
              title="No tracked picks yet"
              description={
                canEdit
                  ? "Open any fixture and choose “Track this pick” to add it here."
                  : "No picks have been published yet. Check back after the next round of fixtures."
              }
              action={<Link href="/" className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400">Browse fixtures</Link>}
            />
          </div>
        ) : (
          <>
            {/* Mobile: cards */}
            <ul className="divide-y divide-slate-800/60 md:hidden">
              {predictions.map((row) => (
                <li key={row.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-white">{row.match_label}</div>
                      <div className="text-[11px] text-slate-500">{row.league} · {row.tier}</div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${RESULT_STYLE[row.result]}`}>{row.result}</span>
                  </div>
                  <div className="text-xs text-emerald-300">{row.ai_assessment}</div>
                  <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                    <span>@ {row.odds.toFixed(2)} · {row.stake_units}u · {row.confidence}% conf</span>
                    <span className={row.net_units > 0 ? "text-emerald-300" : row.net_units < 0 ? "text-rose-300" : ""}>{formatUnits(row.net_units)}</span>
                  </div>
                  {canEdit && <RowActions row={row} busy={busyId === row.id} onSettle={settle} onDelete={remove} />}
                </li>
              ))}
            </ul>

            {/* Desktop: table */}
            <div className="hidden overflow-x-auto md:block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60" tabIndex={0} role="region" aria-label="Operator picks">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-slate-500">
                  <tr className="border-b border-slate-800/80">
                    <th scope="col" className="px-5 py-2.5 font-medium">Match</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Pick</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Odds</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Conf.</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Net</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Result</th>
                    <th scope="col" className="px-5 py-2.5 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {predictions.map((row) => (
                    <tr key={row.id} className="border-b border-slate-800/40 last:border-0">
                      <td className="px-5 py-3">
                        <div className="font-medium text-white">{row.match_label}</div>
                        <div className="text-[11px] text-slate-500">{row.league} · {row.tier}</div>
                      </td>
                      <td className="px-3 py-3 text-emerald-300">{row.ai_assessment}</td>
                      <td className="px-3 py-3 text-right text-slate-200">{row.odds.toFixed(2)}</td>
                      <td className="px-3 py-3 text-right text-slate-400">{row.confidence}%</td>
                      <td className={`px-3 py-3 text-right font-medium ${row.net_units > 0 ? "text-emerald-300" : row.net_units < 0 ? "text-rose-300" : "text-slate-400"}`}>{formatUnits(row.net_units)}</td>
                      <td className="px-3 py-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${RESULT_STYLE[row.result]}`}>{row.result}</span></td>
                      <td className="px-5 py-3">{canEdit && <RowActions row={row} busy={busyId === row.id} onSettle={settle} onDelete={remove} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
