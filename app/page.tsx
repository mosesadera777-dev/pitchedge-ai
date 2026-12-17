"use client";

import { useEffect, useState } from "react";
import { Activity, Trophy, ShieldCheck, AlertTriangle } from "lucide-react";
import Header from "../src/components/Header";
import MatchCard from "../src/components/MatchCard";
import Sidebar from "../src/components/Sidebar";
import StandingsTable from "../src/components/StandingsTable";
import StatsCard from "../src/components/StatsCard";
import WorkspaceViews from "../src/components/WorkspaceViews";
import { getMatchCounts } from "../src/lib/analytics";
import { MOCK_MATCHES } from "../src/lib/mock-data";
import { FootballMatch, MatchCategory } from "../src/types/football";

export default function HomePage() {
  const [liveMatches, setLiveMatches] = useState<FootballMatch[]>([]);
  const [source, setSource] = useState<string>("loading");
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<MatchCategory | "all">("all");
  const [activePage, setActivePage] = useState<string>("Dashboard");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [bankroll, setBankroll] = useState<number>(1000);
  const [mobileOpen, setMobileOpen] = useState<boolean>(false);

  useEffect(() => {
    fetch("/api/matches")
      .then((res) => res.json())
      .then((data) => {
        setLiveMatches(data.matches || []);
        setSource(data.source || "demo");
        if (data.source === "live") setDemoMode(false);
      })
      .catch(() => setSource("error"));
  }, []);

  const activeMatches = demoMode ? MOCK_MATCHES : liveMatches;
  const counts = getMatchCounts(activeMatches);

  const filteredMatches = activeMatches.filter((m) => {
    const matchesTab = activeTab === "all" || m.category === activeTab;
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      m.homeTeam.toLowerCase().includes(q) ||
      m.awayTeam.toLowerCase().includes(q) ||
      m.league.toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });

  const isLive = !demoMode && source === "live";
  const isMatchView = activePage === "Dashboard" || activePage === "Fixtures";

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        isLive={isLive}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <Header
          activePage={activePage}
          demoMode={demoMode}
          onToggleDemo={() => setDemoMode((prev) => !prev)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          bankroll={bankroll}
          onBankrollChange={setBankroll}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-8">
          {activePage === "Fixtures" && (
            <div className="mb-8">
              <StandingsTable />
            </div>
          )}

          {isMatchView ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 pb-8">
                <StatsCard
                  title="Total Matches"
                  value={String(counts.total)}
                  description="Global fixtures analyzed"
                  icon={<Trophy size={18} />}
                />
                <StatsCard
                  title="Safe Picks"
                  value={String(counts.safe)}
                  description="High probability signals"
                  icon={<ShieldCheck size={18} />}
                />
                <StatsCard
                  title="Profitable +EV"
                  value={String(counts.value)}
                  description="Mispriced bookmaker odds"
                  icon={<Activity size={18} />}
                />
                <StatsCard
                  title="Traps Avoided"
                  value={String(counts.avoid)}
                  description="Flagged do-not-bet games"
                  icon={<AlertTriangle size={18} />}
                />
              </div>

              <div className="flex flex-wrap gap-2 pb-6">
                <button
                  onClick={() => setActiveTab("all")}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === "all" ? "bg-white text-slate-950" : "bg-slate-900 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  All Matches ({counts.total})
                </button>
                <button
                  onClick={() => setActiveTab("safe")}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === "safe" ? "bg-emerald-500 text-slate-950" : "bg-slate-900 text-emerald-400 hover:bg-slate-800"
                  }`}
                >
                  Safe Picks ({counts.safe})
                </button>
                <button
                  onClick={() => setActiveTab("value")}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === "value" ? "bg-sky-500 text-slate-950" : "bg-slate-900 text-sky-400 hover:bg-slate-800"
                  }`}
                >
                  Profitable +EV ({counts.value})
                </button>
                <button
                  onClick={() => setActiveTab("risky")}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === "risky" ? "bg-amber-500 text-slate-950" : "bg-slate-900 text-amber-400 hover:bg-slate-800"
                  }`}
                >
                  High Risk ({counts.risky})
                </button>
                <button
                  onClick={() => setActiveTab("avoid")}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    activeTab === "avoid" ? "bg-rose-500 text-white" : "bg-slate-900 text-rose-400 hover:bg-slate-800"
                  }`}
                >
                  Do Not Bet ({counts.avoid})
                </button>
              </div>

              {source === "loading" ? (
                <p className="text-center text-slate-400 py-12">Analyzing global football fixtures...</p>
              ) : filteredMatches.length > 0 ? (
                <div className="grid gap-5 md:grid-cols-2">
                  {filteredMatches.map((match) => (
                    <MatchCard key={match.id} match={match} />
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-10 text-center text-xs text-slate-400">
                  No matches found matching your current filter or search.
                </div>
              )}
            </>
          ) : (
            <WorkspaceViews activePage={activePage} matches={activeMatches} />
          )}

          <footer className="mt-12 border-t border-slate-800/80 pt-6 text-center text-xs text-slate-500">
            PitchEdge AI provides statistical probability models for informational purposes only. No prediction is 100% guaranteed. Football data provided by the Football-Data.org API.
          </footer>
        </main>
      </div>
    </div>
  );
}
