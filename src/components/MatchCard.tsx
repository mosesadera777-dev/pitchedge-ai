"use client";

import { useId, useState } from "react";
import { Calculator, ChevronDown, ChevronRight } from "lucide-react";
import { CATEGORY_META } from "../lib/categories";
import { formatKickoff } from "../lib/format";
import type { FootballMatch } from "../types/football";
import EvEdgeCalculator from "./EvEdgeCalculator";
import ProbabilityBar from "./ProbabilityBar";

function TeamRow({ code, name, score }: { code: string; name: string; score?: number | null }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-[10px] font-bold tracking-wide text-slate-200 ring-1 ring-slate-700">
        {code}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{name}</span>
      {score !== undefined && <span className="text-sm font-bold tabular-nums text-white">{score ?? "–"}</span>}
    </div>
  );
}

export default function MatchCard({ match, onSelect }: { match: FootballMatch; onSelect: (m: FootballMatch) => void }) {
  const meta = CATEGORY_META[match.category];
  const { time } = formatKickoff(match.kickoff);
  const showScore = match.status === "live" || match.status === "finished";
  const [evOpen, setEvOpen] = useState(false);
  const panelId = useId();
  const canPrice = match.status === "scheduled";

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 transition hover:border-slate-700 hover:bg-slate-900">
      <button
        type="button"
        onClick={() => onSelect(match)}
        className="group w-full rounded-2xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 sm:p-5"
        aria-label={`${match.homeTeam} vs ${match.awayTeam}, ${meta.label}. View prediction breakdown.`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate text-slate-400">
            <span className="font-medium text-slate-300">{match.league}</span> · {time}
            {match.status === "live" && <span className="ml-2 font-bold text-rose-400">● LIVE</span>}
            {match.status === "postponed" && <span className="ml-2 font-semibold text-amber-400">Postponed</span>}
          </span>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 font-semibold ring-1 ring-inset ${meta.badge}`}>
            {meta.label}
          </span>
        </div>

        <div className="mt-4 space-y-2">
          <TeamRow code={match.homeCode} name={match.homeTeam} score={showScore ? match.score?.home : undefined} />
          <TeamRow code={match.awayCode} name={match.awayTeam} score={showScore ? match.score?.away : undefined} />
        </div>

        <div className="mt-4">
          <ProbabilityBar match={match} />
        </div>

        <div className="mt-4 flex items-end justify-between gap-3 border-t border-slate-800/80 pt-3">
          <div className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">Model pick</div>
            <div className={`truncate text-sm font-semibold ${match.category === "avoid" ? "text-slate-400" : "text-emerald-300"}`}>
              {match.recommendedPick}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-4 text-right">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">Confidence</div>
              <div className="text-sm font-semibold tabular-nums text-white">{match.confidence}%</div>
            </div>
            <ChevronRight size={16} className="text-slate-600 transition group-hover:translate-x-0.5 group-hover:text-slate-300" />
          </div>
        </div>
      </button>
      {canPrice && (
        <div className="border-t border-slate-800/80 px-4 pb-3 pt-2 sm:px-5">
          <button
            type="button"
            onClick={() => setEvOpen((o) => !o)}
            aria-expanded={evOpen}
            aria-controls={panelId}
            className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-[11px] font-medium text-slate-400 transition hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
          >
            <span className="flex items-center gap-1.5">
              <Calculator size={13} /> Compare Bookmaker Odds (+EV Edge)
            </span>
            <ChevronDown size={14} className={`transition ${evOpen ? "rotate-180" : ""}`} />
          </button>
          {evOpen && (
            <div id={panelId} className="mt-2">
              <EvEdgeCalculator match={match} compact />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
