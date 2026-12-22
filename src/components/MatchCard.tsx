"use client";

import { useId, useState } from "react";
import { Calculator, ChevronDown, ChevronRight } from "lucide-react";
import { CATEGORY_META } from "../lib/categories";
import { formatKickoff } from "../lib/format";
import type { FootballMatch } from "../types/football";
import EvEdgeCalculator from "./EvEdgeCalculator";
import ProbabilityBar from "./ProbabilityBar";
import { useTilt } from "./motion/useTilt";

function TeamRow({ code, name, score }: { code: string; name: string; score?: number | null }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-7 w-9 shrink-0 items-center justify-center rounded bg-slate-800/80 text-[10px] font-semibold text-slate-300">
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
  const tilt = useTilt<HTMLDivElement>(4);

  return (
    <div
      ref={tilt}
      data-reveal
      data-flip-id={match.id}
      className="surface spotlight rounded-xl border border-slate-800 transition-[border-color,box-shadow] duration-300 hover:border-slate-700 hover:shadow-[0_24px_40px_-24px_rgb(0_0_0/0.95)]"
    >
      <button
        type="button"
        onClick={() => onSelect(match)}
        className="group w-full rounded-2xl p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 sm:p-5"
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate text-slate-400">
            <span className="font-medium text-slate-300">{match.league}</span> · {time}
            {match.status === "live" && <span className="ml-2 font-semibold text-rose-400">Live</span>}
            {match.status === "postponed" && <span className="ml-2 font-semibold text-amber-400">Postponed</span>}
          </span>
          <span className={`shrink-0 rounded px-1.5 py-0.5 font-medium ring-1 ring-inset ${meta.badge}`}>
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
            <div className="text-[11px] text-slate-500">Pick</div>
            <div className={`truncate text-sm font-semibold ${match.category === "avoid" ? "text-slate-400" : "text-emerald-300"}`}>
              {match.recommendedPick}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-4 text-right">
            <div>
              <div className="text-[11px] text-slate-500">Confidence</div>
              <div className="text-sm font-semibold tabular-nums text-white">{match.confidence}%</div>
            </div>
            <span className="sr-only">View breakdown</span>
            <ChevronRight size={16} aria-hidden className="text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-slate-300" />
          </div>
        </div>
      </button>
      {canPrice && (
        <div className="border-t border-dashed border-slate-800/80 px-4 pb-2.5 pt-1.5 sm:px-5">
          <button
            type="button"
            onClick={() => setEvOpen((o) => !o)}
            aria-expanded={evOpen}
            aria-controls={panelId}
            className="flex w-full items-center justify-between gap-2 rounded-md py-1 text-[11px] font-medium text-slate-400 transition hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
          >
            <span className="flex items-center gap-1.5">
              <Calculator size={13} aria-hidden /> Check a bookmaker price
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
