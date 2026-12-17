"use client";

import { useEffect, useState } from "react";

interface StandingRow {
  position: number;
  team: { name: string; shortName?: string; crest?: string };
  playedGames: number;
  won: number;
  draw: number;
  lost: number;
  goalDifference: number;
  points: number;
}

const LEAGUES = [
  { code: "PL", label: "Premier League" },
  { code: "PD", label: "La Liga" },
  { code: "BL1", label: "Bundesliga" },
  { code: "SA", label: "Serie A" },
  { code: "FL1", label: "Ligue 1" },
];

export default function StandingsTable() {
  const [selectedLeague, setSelectedLeague] = useState("PL");
  const [rows, setRows] = useState<StandingRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/standings?league=${selectedLeague}`)
      .then((res) => res.json())
      .then((data) => {
        setRows(data.standings || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [selectedLeague]);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h2 className="text-lg font-bold text-white">Live League Standings</h2>
          <p className="text-xs text-slate-400">Real-time table metrics powering model probabilities</p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {LEAGUES.map((lg) => (
            <button
              key={lg.code}
              onClick={() => setSelectedLeague(lg.code)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                selectedLeague === lg.code
                  ? "bg-emerald-500 text-slate-950"
                  : "bg-slate-950 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {lg.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="py-8 text-center text-xs text-slate-400">Loading live table...</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-xs text-slate-400">
          No standings returned. Ensure FOOTBALL_DATA_API_KEY is active in .env.local.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="pb-2.5 pr-3">#</th>
                <th className="pb-2.5 pr-4">Club</th>
                <th className="pb-2.5 px-2 text-center">MP</th>
                <th className="pb-2.5 px-2 text-center">W</th>
                <th className="pb-2.5 px-2 text-center">D</th>
                <th className="pb-2.5 px-2 text-center">L</th>
                <th className="pb-2.5 px-2 text-center">GD</th>
                <th className="pb-2.5 pl-2 text-right">PTS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
                            {rows.map((row, idx) => (
                <tr key={`${row.team.name}-${idx}`} className="hover:bg-slate-800/30">

                  <td className="py-2.5 pr-3 font-bold text-slate-400">{row.position}</td>
                  <td className="py-2.5 pr-4 font-bold text-white">
                    {row.team.shortName || row.team.name}
                  </td>
                  <td className="py-2.5 px-2 text-center">{row.playedGames}</td>
                  <td className="py-2.5 px-2 text-center text-emerald-400">{row.won}</td>
                  <td className="py-2.5 px-2 text-center">{row.draw}</td>
                  <td className="py-2.5 px-2 text-center text-rose-400">{row.lost}</td>
                  <td className="py-2.5 px-2 text-center">{row.goalDifference}</td>
                  <td className="py-2.5 pl-2 text-right font-black text-white">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
