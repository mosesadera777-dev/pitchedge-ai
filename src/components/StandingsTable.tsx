"use client";

import { useState } from "react";
import { Table2 } from "lucide-react";
import { useStandings } from "../hooks/use-api";
import { LEAGUES } from "../lib/leagues";
import FormBadges from "./FormBadges";
import { TableSkeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

export default function StandingsTable() {
  const [league, setLeague] = useState(LEAGUES[0].code);
  const { data, error, isLoading, mutate } = useStandings(league);
  const rows = data?.standings ?? [];

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40">
      <div className="flex flex-col gap-3 border-b border-slate-800/80 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h2 className="text-sm font-semibold text-white">
            {data?.competition ?? LEAGUES.find((l) => l.code === league)?.name}
          </h2>
          <p className="text-[11px] text-slate-500">
            Season table: the strength inputs behind every prediction
            {data?.source === "demo" && <span className="ml-1 text-amber-300/90">· demo data</span>}
          </p>
        </div>
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1" role="tablist" aria-label="League">
          {LEAGUES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="tab"
              aria-selected={league === l.code}
              onClick={() => setLeague(l.code)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                league === l.code ? "bg-emerald-500 text-slate-950" : "bg-slate-800/60 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {l.name}
            </button>
          ))}
        </div>
      </div>

      <div className="p-2 sm:p-3">
        {isLoading && !data ? (
          <div className="p-2"><TableSkeleton rows={10} /></div>
        ) : error ? (
          <ErrorState message={error.message} onRetry={() => void mutate()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Table2 size={20} />} title="No table available" description="This competition has not published standings yet." />
        ) : (
          <div className="overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60" tabIndex={0} role="region" aria-label="League table">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-[11px] text-slate-500">
                <tr className="border-b border-slate-800/80">
                  <th scope="col" className="px-2 py-2.5 font-medium">#</th>
                  <th scope="col" className="px-2 py-2.5 font-medium">Club</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">P</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">W</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">D</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">L</th>
                  <th scope="col" className="hidden px-2 py-2.5 text-center font-medium sm:table-cell">GF:GA</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">GD</th>
                  <th scope="col" className="px-2 py-2.5 text-center font-medium">Pts</th>
                  <th scope="col" className="px-2 py-2.5 font-medium">Form</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map((row) => (
                  <tr key={row.team.id} className="border-b border-slate-800/40 last:border-0 hover:bg-slate-800/20">
                    <td className="px-2 py-2.5">
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold ${
                          row.position <= 4 ? "bg-emerald-500/15 text-emerald-300" : "text-slate-400"
                        }`}
                      >
                        {row.position}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 font-medium text-slate-100">
                      <span className="flex items-center gap-2">
                        {row.team.crest && (
                          // eslint-disable-next-line @next/next/no-img-element -- remote crests from many hosts
                          <img src={row.team.crest} alt="" width={16} height={16} className="h-4 w-4 object-contain" loading="lazy" />
                        )}
                        {row.team.shortName}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-center text-slate-400">{row.playedGames}</td>
                    <td className="px-2 py-2.5 text-center text-slate-300">{row.won}</td>
                    <td className="px-2 py-2.5 text-center text-slate-300">{row.draw}</td>
                    <td className="px-2 py-2.5 text-center text-slate-300">{row.lost}</td>
                    <td className="hidden px-2 py-2.5 text-center text-slate-400 sm:table-cell">{row.goalsFor}:{row.goalsAgainst}</td>
                    <td className={`px-2 py-2.5 text-center ${row.goalDifference > 0 ? "text-emerald-300" : row.goalDifference < 0 ? "text-rose-300" : "text-slate-400"}`}>
                      {row.goalDifference > 0 ? "+" : ""}{row.goalDifference}
                    </td>
                    <td className="px-2 py-2.5 text-center font-semibold text-white">{row.points}</td>
                    <td className="px-2 py-2.5"><FormBadges form={row.form} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
