"use client";

import { useEffect, useState } from "react";

interface SavedPrediction {
  id: number;
  match_label: string;
  league: string;
  tier: string;
  ai_assessment: string;
  odds: string;
  stake_units: number;
  confidence: number;
  result: string;
  net_units: string;
}

export default function HistoryLedger() {
  const [history, setHistory] = useState<SavedPrediction[]>([]);
  const [loading, setLoading] = useState(true);

  const loadHistory = () => {
    setLoading(true);
    fetch("/api/history")
      .then((res) => res.json())
      .then((data) => {
        setHistory(data.predictions || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const settlePick = async (row: SavedPrediction, outcome: "WON" | "LOST") => {
    const stake = Number(row.stake_units || 1);
    const odds = Number(row.odds || 1);
    const netUnits =
      outcome === "WON" ? Number((stake * (odds - 1)).toFixed(2)) : -stake;

    await fetch("/api/history", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: row.id, result: outcome, net_units: netUnits }),
    });

    loadHistory();
  };

  const settled = history.filter((h) => h.result === "WON" || h.result === "LOST");
  const wonCount = history.filter((h) => h.result === "WON").length;
  const winRate =
    settled.length > 0 ? ((wonCount / settled.length) * 100).toFixed(1) + "%" : "Pending";
  const totalNet = history
    .reduce((sum, h) => sum + Number(h.net_units || 0), 0)
    .toFixed(2);

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6">
        <h2 className="text-lg font-bold text-white">Neon Postgres Live Track Record</h2>
        <p className="mt-1 text-xs text-slate-400">
          Verified database ledger of saved assessments and settled outcomes.
        </p>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <span className="text-xs text-slate-400">Total Saved Picks</span>
            <p className="mt-1 text-2xl font-black text-emerald-400">{history.length}</p>
            <span className="text-[11px] text-slate-500">Synced with Neon DB</span>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <span className="text-xs text-slate-400">Settled Win Rate</span>
            <p className="mt-1 text-2xl font-black text-sky-400">{winRate}</p>
            <span className="text-[11px] text-slate-500">
              {wonCount} Won / {settled.length} Settled
            </span>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <span className="text-xs text-slate-400">Net Units Profit</span>
            <p className="mt-1 text-2xl font-black text-amber-400">{totalNet}u</p>
            <span className="text-[11px] text-slate-500">100-unit bankroll scale</span>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 overflow-x-auto">
        <h3 className="text-sm font-bold text-white mb-4">Saved Picks Ledger</h3>
        {loading ? (
          <p className="text-xs text-slate-400">Loading Neon database records...</p>
        ) : history.length === 0 ? (
          <p className="text-xs text-slate-400">
            No picks saved yet. Click + Save Pick on any match card in the Dashboard to log it here!
          </p>
        ) : (
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="pb-3 pr-4">Match</th>
                <th className="pb-3 pr-4">Pick</th>
                <th className="pb-3 pr-4">Odds</th>
                <th className="pb-3 pr-4">Stake</th>
                <th className="pb-3 pr-4">Net</th>
                <th className="pb-3">Settle Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {history.map((row) => (
                <tr key={row.id}>
                  <td className="py-3 pr-4 font-bold text-white">
                    {row.match_label}
                    <span className="block text-[10px] font-normal text-slate-400">
                      {row.league}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-emerald-400">{row.ai_assessment}</td>
                  <td className="py-3 pr-4 font-bold">{Number(row.odds).toFixed(2)}</td>
                  <td className="py-3 pr-4 text-amber-400">{row.stake_units}u</td>
                  <td className="py-3 pr-4 font-bold text-white">
                    {Number(row.net_units || 0).toFixed(2)}u
                  </td>
                  <td className="py-3">
                    {row.result === "PENDING" ? (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => settlePick(row, "WON")}
                          className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-2.5 py-1 text-[10px] font-bold text-emerald-400 hover:bg-emerald-500 hover:text-slate-950 transition"
                        >
                          Won
                        </button>
                        <button
                          onClick={() => settlePick(row, "LOST")}
                          className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2.5 py-1 text-[10px] font-bold text-rose-400 hover:bg-rose-500 hover:text-white transition"
                        >
                          Lost
                        </button>
                      </div>
                    ) : (
                      <span
                        className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                          row.result === "WON"
                            ? "bg-emerald-500/20 text-emerald-400"
                            : "bg-rose-500/20 text-rose-400"
                        }`}
                      >
                        {row.result}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
