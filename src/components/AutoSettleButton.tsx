"use client";

import { useState } from "react";
import { CheckCheck, LoaderCircle } from "lucide-react";
import { ApiError, HISTORY_KEY, fetchJson, useSession } from "../hooks/use-api";
import { useSWRConfig } from "swr";

interface AutoSettleResult {
  checked: number;
  won: number;
  lost: number;
  void: number;
  stillPending: number;
  settled: Array<{ id: number; matchLabel: string; pick: string; result: string; score: string | null }>;
  needsManual: Array<{ id: number; matchLabel: string; reason: string }>;
  slips: { checked: number; graded: number };
}

type State =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "done"; result: AutoSettleResult }
  | { kind: "error"; message: string };

/** Admin action: grade every pending pick from official football-data.org full-time scores. */
export default function AutoSettleButton({ pending }: { pending: number }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const session = useSession();
  const { mutate } = useSWRConfig();

  const run = async () => {
    setState({ kind: "running" });
    try {
      const result = await fetchJson<AutoSettleResult>("/api/settle/auto", { method: "POST" });
      setState({ kind: "done", result });
      void mutate(HISTORY_KEY);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) void session.mutate();
      setState({
        kind: "error",
        message: err instanceof ApiError && err.status !== 500 ? err.message : "Automatic settlement failed. Settle manually below.",
      });
    }
  };

  const settledCount = state.kind === "done" ? state.result.won + state.result.lost + state.result.void : 0;

  return (
    <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400">
          Grade {pending > 0 ? `${pending} pending pick${pending === 1 ? "" : "s"}` : "pending picks"} from official full-time scores.
          Manual buttons stay available as a fallback.
        </p>
        <button
          type="button"
          onClick={() => void run()}
          disabled={state.kind === "running"}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-wait disabled:opacity-60"
        >
          {state.kind === "running" ? <LoaderCircle size={14} className="animate-spin" /> : <CheckCheck size={14} />}
          Auto-Settle Finished Matches
        </button>
      </div>
      <div aria-live="polite">
        {state.kind === "error" && <p role="alert" className="mt-2 text-xs text-rose-300">{state.message}</p>}
        {state.kind === "done" && (
          <div className="mt-2 space-y-1 text-xs text-slate-300">
            <p>
              {settledCount === 0
                ? `No finished fixtures to settle (${state.result.checked} checked).`
                : `Settled ${settledCount}: ${state.result.won} won · ${state.result.lost} lost · ${state.result.void} void.`}
              {state.result.stillPending > 0 && ` ${state.result.stillPending} not finished yet.`}
              {state.result.slips.graded > 0 && ` ${state.result.slips.graded} archived slip${state.result.slips.graded === 1 ? "" : "s"} updated.`}
            </p>
            {state.result.settled.length > 0 && (
              <ul className="space-y-0.5 text-[11px] text-slate-400">
                {state.result.settled.slice(0, 8).map((s) => (
                  <li key={s.id}>
                    {s.matchLabel} {s.score ? `(${s.score})` : ""} — {s.pick}: <span className="font-semibold text-white">{s.result}</span>
                  </li>
                ))}
              </ul>
            )}
            {state.result.needsManual.length > 0 && (
              <p className="text-[11px] text-amber-300">
                {state.result.needsManual.length} pick{state.result.needsManual.length === 1 ? " needs" : "s need"} manual settlement
                (demo fixtures or unrecognised wording).
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
