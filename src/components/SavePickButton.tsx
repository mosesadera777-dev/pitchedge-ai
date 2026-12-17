"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { Check, LoaderCircle, Save } from "lucide-react";
import { ApiError, HISTORY_KEY, fetchJson } from "../hooks/use-api";
import { CATEGORY_META } from "../lib/categories";
import type { FootballMatch } from "../types/football";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

export default function SavePickButton({
  match,
  odds,
  stakeUnits,
}: {
  match: FootballMatch;
  odds: number;
  stakeUnits: number;
}) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const { mutate } = useSWRConfig();
  const disabled = match.category === "avoid" || state.kind === "saving" || state.kind === "saved";

  const save = async () => {
    setState({ kind: "saving" });
    try {
      await fetchJson(HISTORY_KEY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          match_id: match.id,
          match_label: `${match.homeTeam} vs ${match.awayTeam}`,
          league: match.league,
          tier: CATEGORY_META[match.category].label,
          ai_assessment: match.recommendedPick,
          odds,
          stake_units: stakeUnits,
          confidence: match.confidence,
          kickoff: match.kickoff,
        }),
      });
      setState({ kind: "saved" });
      void mutate(HISTORY_KEY);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setState({ kind: "saved" });
        return;
      }
      setState({
        kind: "error",
        message:
          err instanceof ApiError && err.status === 503
            ? err.message
            : "Could not save. Please try again.",
      });
    }
  };

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={save}
        disabled={disabled}
        className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed ${
          state.kind === "saved"
            ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
            : "bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500"
        }`}
      >
        {state.kind === "saving" ? (
          <LoaderCircle size={16} className="animate-spin" />
        ) : state.kind === "saved" ? (
          <Check size={16} />
        ) : (
          <Save size={16} />
        )}
        {state.kind === "saved"
          ? "In your track record"
          : match.category === "avoid"
          ? "No pick to track"
          : "Track this pick"}
      </button>
      {state.kind === "error" && (
        <p role="alert" className="text-center text-[11px] text-rose-300">
          {state.message}
        </p>
      )}
    </div>
  );
}
