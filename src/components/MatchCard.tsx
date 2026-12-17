"use client";

import { useState } from "react";
import { FootballMatch } from "../types/football";

const CATEGORY_STYLES = {
  safe: {
    badge: "bg-emerald-500/20 text-emerald-400 border-emerald-500/40",
    label: "SAFE PICK",
  },
  value: {
    badge: "bg-sky-500/20 text-sky-400 border-sky-500/40",
    label: "PROFITABLE +EV",
  },
  risky: {
    badge: "bg-amber-500/20 text-amber-400 border-amber-500/40",
    label: "HIGH RISK / REWARD",
  },
  avoid: {
    badge: "bg-rose-500/20 text-rose-400 border-rose-500/40",
    label: "DO NOT BET",
  },
};

export default function MatchCard({ match }: { match: FootballMatch }) {
  const [expanded, setExpanded] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const style = CATEGORY_STYLES[match.category];

  const handleSaveToLedger = async () => {
    if (saveState === "saving" || saveState === "saved") return;
    setSaveState("saving");

    try {
      const res = await fetch("/api/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          match_label: `${match.homeTeam} vs ${match.awayTeam}`,
          league: match.league,
          tier: style.label,
          ai_assessment: match.recommendedPick,
          odds: match.odds,
          stake_units: match.stakeUnits,
          confidence: match.confidence,
        }),
      });

      if (!res.ok) throw new Error("Save failed");
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  };

  return (
    <article className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg transition hover:border-slate-700">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
        <span className="font-medium text-slate-300">
          {match.league} • {match.kickoff}
        </span>
        <span className={`rounded-full border px-3 py-1 font-bold tracking-wide ${style.badge}`}>
          {style.label}
        </span>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-xs font-black text-white">
            {match.homeCode}
          </div>
          <span className="text-sm sm:text-base font-bold text-white">{match.homeTeam}</span>
        </div>

        <span className="text-xs font-bold text-slate-500">VS</span>

        <div className="flex items-center gap-2.5 text-right">
          <span className="text-sm sm:text-base font-bold text-white">{match.awayTeam}</span>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-xs font-black text-white">
            {match.awayCode}
          </div>
        </div>
      </div>

      <div className="mt-4">
        <div className="flex justify-between text-[11px] text-slate-400 mb-1.5">
          <span>Outcome Probabilities (xG: {match.expectedGoals.toFixed(1)})</span>
          <span className="font-bold text-white">{match.confidence}% Confidence</span>
        </div>
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
          <div style={{ width: `${match.homeProbability}%` }} className="bg-emerald-500" />
          <div style={{ width: `${match.drawProbability}%` }} className="bg-slate-500" />
          <div style={{ width: `${match.awayProbability}%` }} className="bg-sky-500" />
        </div>
        <div className="mt-1.5 flex justify-between text-[11px] font-medium">
          <span className="text-emerald-400">Home {match.homeProbability}%</span>
          <span className="text-slate-400">Draw {match.drawProbability}%</span>
          <span className="text-sky-400">Away {match.awayProbability}%</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/80 p-3.5 border border-slate-800/80">
        <div>
          <span className="text-[11px] uppercase tracking-wider text-slate-400">AI Assessment</span>
          <p className="font-bold text-emerald-400">{match.recommendedPick}</p>
        </div>
        <div className="flex items-center gap-4 text-right">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Odds</span>
            <p className="font-bold text-white">{match.odds.toFixed(2)}</p>
          </div>
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Stake Advice</span>
            <p className="font-bold text-amber-400">
              {match.stakeUnits > 0 ? `${match.stakeUnits} / 100 Units` : "0 Units (Skip)"}
            </p>
          </div>
        </div>
      </div>

      {match.avoidReason && (
        <div className="mt-3 rounded-lg bg-rose-950/50 border border-rose-500/30 p-3 text-xs text-rose-300">
          {match.avoidReason}
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex-1 rounded-lg bg-slate-800/70 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition"
        >
          {expanded ? "Hide Details ▲" : "Scorers & Cards ▼"}
        </button>

        <button
          onClick={handleSaveToLedger}
          disabled={saveState === "saving" || saveState === "saved"}
          className={`rounded-lg px-3.5 py-2 text-xs font-bold transition ${
            saveState === "saved"
              ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40"
              : saveState === "error"
              ? "bg-rose-500/20 text-rose-400 border border-rose-500/40"
              : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
          }`}
        >
          {saveState === "saving"
            ? "Saving..."
            : saveState === "saved"
            ? "Saved to Ledger ✓"
            : saveState === "error"
            ? "Retry Save"
            : "+ Save Pick"}
        </button>
      </div>

      {expanded && (
        <div className="mt-4 space-y-4 border-t border-slate-800 pt-4 text-xs">
          <div className="rounded-lg bg-slate-950/60 p-3 text-slate-300">
            <span className="font-bold text-sky-400">Tactical Edge:</span> {match.tacticalEdge}
            <div className="mt-1 text-slate-400">
              Referee: <span className="text-slate-200 font-medium">{match.refereeName}</span> (Avg{" "}
              {match.refereeAvgCards} cards/game)
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-800 p-3">
              <h4 className="font-bold text-emerald-400 mb-2">Likely to Score</h4>
              {match.likelyScorers.length > 0 ? (
                <ul className="space-y-2">
                  {match.likelyScorers.map((p, idx) => (
                    <li key={idx} className="text-slate-300">
                      <div className="flex justify-between font-semibold text-white">
                        <span>{p.name} ({p.team})</span>
                        <span className="text-emerald-400">{p.probability}%</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{p.reason}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">No high-value scorer props flagged.</p>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 p-3">
              <h4 className="font-bold text-amber-400 mb-2">Likely to Be Carded</h4>
              {match.likelyCarded.length > 0 ? (
                <ul className="space-y-2">
                  {match.likelyCarded.map((p, idx) => (
                    <li key={idx} className="text-slate-300">
                      <div className="flex justify-between font-semibold text-white">
                        <span>{p.name} ({p.team})</span>
                        <span className="text-amber-400">{p.probability}%</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{p.reason}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">No high-probability card targets.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
