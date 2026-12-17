"use client";

import { Info, Users } from "lucide-react";
import { useMatches } from "../hooks/use-api";
import type { PlayerProp } from "../types/football";
import { Skeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

type Row = PlayerProp & { match: string };

function PropList({ title, rows, tone }: { title: string; rows: Row[]; tone: "emerald" | "amber" }) {
  const color = tone === "emerald" ? "text-emerald-300" : "text-amber-300";
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
      <h2 className={`text-sm font-semibold ${color}`}>{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">No props flagged for upcoming fixtures.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((p) => (
            <li key={`${p.match}-${p.name}`} className="rounded-lg bg-slate-950/60 px-3 py-2.5 text-xs">
              <div className="flex justify-between gap-2 font-medium text-white">
                <span>{p.name} <span className="text-slate-500">({p.team})</span></span>
                <span className={`tabular-nums ${color}`}>{p.probability}%</span>
              </div>
              <div className="text-[11px] text-slate-500">{p.match}</div>
              <p className="mt-1 text-slate-400">{p.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PlayersView() {
  const { data, error, isLoading, mutate } = useMatches();
  if (isLoading && !data) return <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-64 rounded-2xl" /><Skeleton className="h-64 rounded-2xl" /></div>;
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void mutate()} />;

  const matches = data?.matches ?? [];
  const label = (m: (typeof matches)[number]) => `${m.homeTeam} vs ${m.awayTeam}`;
  const scorers = matches.flatMap((m) => m.likelyScorers.map((p) => ({ ...p, match: label(m) }))).sort((a, b) => b.probability - a.probability);
  const carded = matches.flatMap((m) => m.likelyCarded.map((p) => ({ ...p, match: label(m) }))).sort((a, b) => b.probability - a.probability);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-sky-500/20 bg-sky-500/5 px-4 py-3 text-xs text-sky-200/90">
        <Info size={15} className="mt-0.5 shrink-0 text-sky-400" />
        <p>
          Player-level data (shots, cards, lineups) is not included in the football-data.org free tier, so player
          props are only populated in demo mode. Switch data mode in Settings to preview them.
        </p>
      </div>
      {scorers.length === 0 && carded.length === 0 ? (
        <EmptyState icon={<Users size={20} />} title="No player props available" description="Connect a provider with player statistics to enable this view." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <PropList title="Anytime goalscorer" rows={scorers} tone="emerald" />
          <PropList title="Card candidates" rows={carded} tone="amber" />
        </div>
      )}
    </div>
  );
}
