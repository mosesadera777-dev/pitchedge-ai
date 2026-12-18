"use client";

import { useState } from "react";
import { CheckCircle2, CircleDashed, CircleMinus, History, XCircle } from "lucide-react";
import { useSlipArchive } from "../hooks/use-api";
import { formatKickoff } from "../lib/format";
import { hitLabel, type ArchiveSummary, type ArchivedSlip, type LegResult } from "../lib/settlement";
import { Skeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

type Filter = "all" | "daily" | "weekly";

const RESULT_META: Record<LegResult, { label: string; icon: React.ReactNode; tone: string }> = {
  WON: { label: "Won", icon: <CheckCircle2 size={14} />, tone: "text-emerald-300" },
  LOST: { label: "Lost", icon: <XCircle size={14} />, tone: "text-rose-300" },
  VOID: { label: "Void", icon: <CircleMinus size={14} />, tone: "text-slate-400" },
  PENDING: { label: "Pending", icon: <CircleDashed size={14} />, tone: "text-amber-300" },
};

const STATUS_BADGE: Record<LegResult, string> = {
  WON: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  LOST: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  VOID: "bg-slate-500/15 text-slate-300 ring-slate-500/30",
  PENDING: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
};

function SummaryTile({ label, s }: { label: string; s: ArchiveSummary }) {
  return (
    <div className="rounded-lg bg-slate-950/60 px-3 py-2.5">
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className="text-sm font-semibold tabular-nums text-white">
        {s.legHitRate === null ? "—" : `${s.legHitRate}%`}{" "}
        <span className="text-[11px] font-normal text-slate-500">legs hit ({s.legsWon}/{s.legsGraded})</span>
      </div>
      <div className="text-[11px] text-slate-500">
        {s.slipsWon}/{s.settledSlips} settled slips landed · {s.slips} archived
      </div>
    </div>
  );
}

function ArchivedSlipCard({ slip }: { slip: ArchivedSlip }) {
  const [open, setOpen] = useState(false);
  const { tally } = slip;
  const graded = tally.total - tally.pending;
  return (
    <li className="rounded-xl border border-slate-800/80 bg-slate-950/40">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
      >
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white">
            {slip.title} <span className="font-normal text-slate-400">· {slip.key}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            {slip.legs.length} legs · fair odds {slip.combinedFairOdds.toFixed(2)} · model {slip.combinedProbability}%
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs font-semibold tabular-nums text-white">
            {graded === 0 ? "Awaiting results" : hitLabel(tally)}
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${STATUS_BADGE[tally.status]}`}>
            {tally.status === "PENDING" ? `${tally.pending} pending` : RESULT_META[tally.status].label}
          </span>
        </div>
      </button>
      {open && (
        <ul className="divide-y divide-slate-800/70 border-t border-slate-800/80">
          {slip.legs.map((leg, i) => {
            const meta = RESULT_META[leg.result];
            const { day, time } = formatKickoff(leg.kickoff);
            return (
              <li key={`${leg.matchId}-${i}`} className="flex items-start justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-white">
                    {leg.homeTeam} vs {leg.awayTeam}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {leg.marketLabel} · {leg.probability}% · {leg.league} · {day} {time}
                  </div>
                  {leg.note && <div className="text-[10px] text-slate-500">{leg.note}</div>}
                </div>
                <div className={`flex shrink-0 items-center gap-1 text-xs font-semibold ${meta.tone}`}>
                  {leg.finalScore && (
                    <span className="mr-1 tabular-nums text-slate-300">
                      {leg.finalScore.home}–{leg.finalScore.away}
                    </span>
                  )}
                  {meta.icon}
                  {meta.label}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Public, transparent record of every archived Daily and Weekly slip. */
export default function SlipArchive() {
  const { data, error, isLoading, mutate } = useSlipArchive();
  const [filter, setFilter] = useState<Filter>("all");

  const slips = (data?.slips ?? []).filter((s) => filter === "all" || s.kind === filter);

  return (
    <section aria-labelledby="slip-archive-title" className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="slip-archive-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <History size={16} className="text-slate-400" /> Recent Graded Slips
          </h2>
          <p className="text-[11px] text-slate-500">
            Every live slip is archived exactly as published and graded from official full-time scores — wins and losses alike.
          </p>
        </div>
        {data?.configured && (
          <div role="group" aria-label="Filter slips by type" className="flex rounded-lg bg-slate-950/70 p-0.5 text-xs">
            {(["all", "daily", "weekly"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`rounded-md px-2.5 py-1 font-medium capitalize transition ${
                  filter === f ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4">
        {isLoading && !data ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading slip archive">
            <Skeleton className="h-14 rounded-xl" />
            <Skeleton className="h-14 rounded-xl" />
          </div>
        ) : error && !data ? (
          <ErrorState message="The slip archive could not be loaded." onRetry={() => void mutate()} />
        ) : !data?.configured ? (
          <EmptyState
            icon={<History size={20} />}
            title="Slip archive not enabled"
            description="The archive appears once the site owner connects a database. Live slips are archived automatically."
          />
        ) : (
          <>
            <div className="mb-3 grid gap-2 sm:grid-cols-2">
              <SummaryTile label="Daily Top-5 slips" s={data.summary.daily} />
              <SummaryTile label="Safe Weekly slips" s={data.summary.weekly} />
            </div>
            {slips.length === 0 ? (
              <EmptyState
                icon={<History size={20} />}
                title="No archived slips yet"
                description="Live slips are archived the first time they are generated each day and week."
              />
            ) : (
              <ul className="space-y-2">
                {slips.map((s) => (
                  <ArchivedSlipCard key={s.id} slip={s} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
