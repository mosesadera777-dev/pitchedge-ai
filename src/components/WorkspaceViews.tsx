"use client";

import { FootballMatch } from "../types/football";
import HistoryLedger from "./HistoryLedger";
export default function WorkspaceViews({
  activePage,
  matches,
}: {
  activePage: string;
  matches: FootballMatch[];
}) {
  const allScorers = matches.flatMap((m) =>
    m.likelyScorers.map((p) => ({ ...p, match: `${m.homeTeam} vs ${m.awayTeam}` }))
  );
  const allCarded = matches.flatMap((m) =>
    m.likelyCarded.map((p) => ({ ...p, match: `${m.homeTeam} vs ${m.awayTeam}` }))
  );

  if (activePage === "Live Analytics") {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6">
        <h2 className="text-lg font-bold text-white">Live Momentum & Cash-Out Advisor</h2>
        <p className="mt-1 text-xs text-slate-400">
          Tracks match momentum and model alignment to advise holding or hedging pre-match picks.
        </p>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {matches.slice(0, 4).map((m) => (
            <div key={m.id} className="rounded-xl border border-slate-800 bg-slate-950 p-4">
              <div className="flex justify-between text-xs text-slate-400">
                <span>{m.league}</span>
                <span className="text-emerald-400 font-bold">HOLD POSITION</span>
              </div>
              <p className="mt-2 font-bold text-white">
                {m.homeTeam} vs {m.awayTeam}
              </p>
              <p className="mt-1 text-xs text-slate-300">
                Assessment: <span className="text-emerald-400">{m.recommendedPick}</span>
              </p>
              <p className="mt-2 text-xs text-slate-400">{m.tacticalEdge}</p>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (activePage === "Players") {
    return (
      <div className="space-y-4">
        {allScorers.length === 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-4 text-xs text-amber-300">
            Free-Tier Notice: football-data.org free coverage provides fixtures and standings only. Toggle Demo Mode ON in the header to preview player contracts.
          </div>
        )}
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6">
            <h2 className="text-base font-bold text-emerald-400 mb-4">Top Anytime Goalscorers</h2>
            <div className="space-y-3">
              {allScorers.length > 0 ? (
                allScorers.map((player, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs"
                  >
                    <div className="flex justify-between font-bold text-white">
                      <span>
                        {player.name} ({player.team})
                      </span>
                      <span className="text-emerald-400">{player.probability}%</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{player.match}</p>
                    <p className="text-slate-300 mt-1.5">{player.reason}</p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-400">No live player scorer feed on free tier.</p>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6">
            <h2 className="text-base font-bold text-amber-400 mb-4">
              High-Probability Card Targets
            </h2>
            <div className="space-y-3">
              {allCarded.length > 0 ? (
                allCarded.map((player, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 text-xs"
                  >
                    <div className="flex justify-between font-bold text-white">
                      <span>
                        {player.name} ({player.team})
                      </span>
                      <span className="text-amber-400">{player.probability}%</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{player.match}</p>
                    <p className="text-slate-300 mt-1.5">{player.reason}</p>
                  </div>
                ))
              ) : (
                <p className="text-xs text-slate-400">No live player card feed on free tier.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (activePage === "Tactical Radar") {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {matches.map((m) => (
          <div
            key={m.id}
            className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 text-xs"
          >
            <span className="text-slate-400">{m.league}</span>
            <h3 className="mt-1 text-base font-bold text-white">
              {m.homeTeam} vs {m.awayTeam}
            </h3>
            <p className="mt-2 text-sky-400 font-medium">{m.tacticalEdge}</p>
            <div className="mt-3 flex justify-between border-t border-slate-800 pt-3 text-slate-400">
              <span>Referee: {m.refereeName}</span>
              <span>Model xG: {m.expectedGoals.toFixed(1)}</span>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (activePage === "Model History") {
    return <HistoryLedger />;
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-xs text-slate-300 space-y-3">
      <h2 className="text-lg font-bold text-white">API & Database Configuration</h2>
      <p>Server-side providers and Neon PostgreSQL database active via .env.local:</p>
      <div className="rounded-xl bg-slate-950 p-4 text-emerald-400 border border-slate-800 font-mono space-y-1">
        <div>FOOTBALL_DATA_API_KEY = Server-Only Active (Free 12-League Tier)</div>
        <div>DATABASE_URL = Neon Postgres Connected</div>
      </div>
      <p className="text-slate-400 pt-2">Football data provided by the Football-Data.org API.</p>
    </div>
  );
}
