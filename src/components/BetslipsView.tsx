"use client";

import { Check, ClipboardCopy, Info, ShieldCheck, Ticket } from "lucide-react";
import { useSlips } from "../hooks/use-api";
import { useCopy } from "../hooks/use-copy";
import { formatKickoff } from "../lib/format";
import { formatSlipText, type ConfidenceBadge, type Slip, type SlipLeg } from "../lib/slips";
import { Skeleton } from "./ui/Skeleton";
import SlipArchive from "./SlipArchive";
import ResponsibleBanner from "./ui/ResponsibleBanner";
import { EmptyState, ErrorState } from "./ui/States";

const BADGE: Record<ConfidenceBadge, string> = {
  High: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  Medium: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  Low: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
};

const VARIANCE: Record<Slip["risk"]["variance"], string> = {
  Low: "text-emerald-300",
  Medium: "text-amber-300",
  High: "text-rose-300",
};

function LegRow({ leg, index }: { leg: SlipLeg; index: number }) {
  const ko = formatKickoff(leg.kickoff);
  return (
    <li className="space-y-2 px-4 py-3.5 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500">
            <span className="mr-1.5 font-semibold text-slate-400">#{index + 1}</span>
            {leg.league} · {ko.day} {ko.time}
          </div>
          <div className="truncate text-sm font-medium text-white">
            {leg.homeTeam} <span className="text-slate-500">vs</span> {leg.awayTeam}
          </div>
          <div className="mt-0.5 text-xs font-semibold text-emerald-300">{leg.marketLabel}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-lg font-semibold tabular-nums text-white">{leg.probability}%</div>
          <div className="text-[11px] tabular-nums text-slate-400">fair {leg.fairOdds.toFixed(2)}</div>
        </div>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800" aria-hidden>
        <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.min(100, leg.probability)}%` }} />
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${BADGE[leg.confidenceBadge]}`}>
          {leg.confidenceBadge} confidence · {leg.confidence}
        </span>
        <ul className="min-w-0 flex-1 space-y-0.5 text-[11px] leading-relaxed text-slate-400">
          {leg.reasoning.map((r) => (
            <li key={r}>• {r}</li>
          ))}
        </ul>
      </div>
    </li>
  );
}

function Metric({ label, value, tone = "text-white" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg bg-slate-950/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

function SlipCard({ slip, icon, accent }: { slip: Slip & { generatedAt: string }; icon: React.ReactNode; accent: string }) {
  const { copy, state } = useCopy();
  const generated = new Date(slip.generatedAt);
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/40" aria-label={slip.title}>
      <header className="flex items-start justify-between gap-3 border-b border-slate-800/80 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${accent}`}>{icon}</div>
          <div>
            <h2 className="text-sm font-semibold text-white">{slip.title}</h2>
            <p className="text-[11px] text-slate-500">
              {slip.windowLabel}
              {!Number.isNaN(generated.getTime()) && <> · generated {generated.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</>}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void copy(formatSlipText(slip))}
          disabled={slip.legs.length === 0}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          aria-live="polite"
        >
          {state === "copied" ? <Check size={13} className="text-emerald-300" /> : <ClipboardCopy size={13} />}
          {state === "copied" ? "Copied" : state === "error" ? "Copy failed" : "Copy Slip"}
        </button>
      </header>

      {slip.legs.length === 0 ? (
        <div className="p-4">
          <EmptyState
            icon={<Ticket size={20} />}
            title="No qualifying selections"
            description={slip.notes.at(-1) ?? "No fixtures met the quality bar for this slip."}
          />
        </div>
      ) : (
        <ol className="flex-1 divide-y divide-slate-800/60">
          {slip.legs.map((leg, i) => (
            <LegRow key={leg.matchId} leg={leg} index={i} />
          ))}
        </ol>
      )}

      {slip.legs.length > 0 && (
        <footer className="space-y-3 border-t border-slate-800/80 bg-slate-950/40 px-4 py-4 sm:px-5">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Metric label="Combined" value={`${slip.combinedProbability}%`} tone="text-emerald-300" />
            <Metric label="Fair odds" value={slip.combinedFairOdds.toFixed(2)} />
            <Metric label="Variance" value={slip.risk.variance} tone={VARIANCE[slip.risk.variance]} />
            <Metric label="Weakest leg" value={`${slip.risk.weakestLeg}%`} />
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            Expected losing legs {slip.risk.expectedLosingLegs.toFixed(2)} (σ {slip.risk.legStdDev.toFixed(2)}) · average
            confidence {slip.risk.averageConfidence}. Combined probability is the chance no leg loses, assuming independent
            matches; fair odds are the model price with no bookmaker margin.
          </p>
          {slip.notes.map((n) => (
            <p key={n} className="flex gap-1.5 text-[11px] text-slate-400">
              <Info size={12} className="mt-0.5 shrink-0" /> {n}
            </p>
          ))}
        </footer>
      )}
    </section>
  );
}

export default function BetslipsView() {
  const { data, error, isLoading, mutate } = useSlips();

  return (
    <div className="space-y-5">
      <ResponsibleBanner subject="Daily and weekly slips" />

      {isLoading && !data ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading slips">
          <Skeleton className="h-[30rem] rounded-2xl" />
          <Skeleton className="h-[30rem] rounded-2xl" />
        </div>
      ) : error && !data ? (
        <ErrorState message="Slips could not be loaded. Please try again." onRetry={() => void mutate()} />
      ) : data ? (
        <>
          {data.source !== "live" && (
            <p className="flex items-start gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 px-4 py-2.5 text-xs text-sky-100/90">
              <Info size={14} className="mt-0.5 shrink-0 text-sky-400" />
              <span>
                <strong className="font-semibold">Demo fixtures.</strong> {data.reason ?? "Live fixtures are unavailable."}
              </span>
            </p>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <SlipCard slip={data.daily} icon={<Ticket size={17} />} accent="bg-emerald-500/15 text-emerald-300" />
            <SlipCard slip={data.weekly} icon={<ShieldCheck size={17} />} accent="bg-sky-500/15 text-sky-300" />
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            How it works: every fixture is priced across 1X2, double chance, draw no bet, over 1.5 and under 3.5 goals from
            the calibrated match model (totals via a Poisson model on expected goals). Each fixture contributes its best
            risk-adjusted market — probability weighted by model confidence and data quality, with a minimum fair price.
            Slips are frozen per UTC day and ISO week, so everyone sees the same selections.
          </p>
        </>
      ) : null}

      <SlipArchive />
    </div>
  );
}
