"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { CalendarDays, Search, SearchX, TriangleAlert } from "lucide-react";
import { useMatches } from "../hooks/use-api";
import { getMatchCounts } from "../lib/analytics";
import { CATEGORY_META, CATEGORY_ORDER } from "../lib/categories";
import { localDayKey, relativeDayLabel } from "../lib/format";
import type { FootballMatch, MatchCategory } from "../types/football";
import MatchCard from "./MatchCard";
import MatchDetail from "./MatchDetail";
import MatchdayHero from "./MatchdayHero";
import Reveal from "./motion/Reveal";
import { Flip, ScrollTrigger, gsap, prefersReducedMotion, useGSAP } from "../lib/motion";
import { MatchCardSkeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

type DateFilter = "all" | "today" | "tomorrow";
const DATE_FILTERS: Array<{ id: DateFilter; label: string }> = [
  { id: "all", label: "Next 7 days" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
];

function groupByDay(matches: FootballMatch[]) {
  const groups = new Map<string, FootballMatch[]>();
  for (const m of matches) {
    const key = localDayKey(new Date(m.kickoff));
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.entries()];
}

export default function Dashboard() {
  const { data, error, isLoading, mutate } = useMatches();
  const [query, setQuery] = useState("");
  const [league, setLeague] = useState("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [tier, setTier] = useState<MatchCategory | "all">("all");
  const [selected, setSelected] = useState<FootballMatch | null>(null);
  const closeDetail = useCallback(() => setSelected(null), []);
  const grid = useRef<HTMLDivElement>(null);
  const flipState = useRef<ReturnType<typeof Flip.getState> | null>(null);

  /** Records card positions before a filter change, so the re-layout can be animated (GSAP Flip). */
  const withFlip = <T,>(apply: (v: T) => void) => (v: T) => {
    if (grid.current && !prefersReducedMotion()) flipState.current = Flip.getState(grid.current.querySelectorAll("[data-flip-id]"));
    apply(v);
  };

  const matches = useMemo(() => data?.matches ?? [], [data]);
  const counts = getMatchCounts(matches);
  const leagues = useMemo(
    () => [...new Set(matches.map((m) => m.league))].sort((a, b) => a.localeCompare(b)),
    [matches]
  );

  const filtered = useMemo(() => {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const dayKey = dateFilter === "today" ? localDayKey(now) : dateFilter === "tomorrow" ? localDayKey(tomorrow) : null;
    const q = query.trim().toLowerCase();
    return matches.filter((m) => {
      if (tier !== "all" && m.category !== tier) return false;
      if (league !== "all" && m.league !== league) return false;
      if (dayKey && localDayKey(new Date(m.kickoff)) !== dayKey) return false;
      if (q && ![m.homeTeam, m.awayTeam, m.league].some((s) => s.toLowerCase().includes(q))) return false;
      return true;
    });
  }, [matches, tier, league, dateFilter, query]);

  const avgConfidence = matches.length
    ? Math.round(matches.reduce((s, m) => s + m.confidence, 0) / matches.length)
    : 0;
  const filtersActive = query !== "" || league !== "all" || dateFilter !== "all" || tier !== "all";
  const resetFilters = () => {
    setQuery("");
    setLeague("all");
    setDateFilter("all");
    setTier("all");
  };

  const loading = isLoading && !data;

  useGSAP(
    () => {
      const state = flipState.current;
      flipState.current = null;
      if (!state || !grid.current) return;
      Flip.from(state, {
        targets: grid.current.querySelectorAll("[data-flip-id]"),
        duration: 0.45,
        ease: "power3.inOut",
        stagger: 0.012,
        absolute: true,
        prune: true,
        onEnter: (els) => gsap.fromTo(els, { autoAlpha: 0, scale: 0.97 }, { autoAlpha: 1, scale: 1, duration: 0.35, delay: 0.1 }),
        onLeave: (els) => gsap.to(els, { autoAlpha: 0, scale: 0.97, duration: 0.2 }),
        onComplete: () => ScrollTrigger.refresh(),
      });
    },
    { dependencies: [filtered], scope: grid }
  );

  return (
    <div className="space-y-6">
      {data && data.source !== "live" && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 px-4 py-3 text-xs text-amber-200/90">
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber-400" />
          <p>
            <strong className="font-semibold text-amber-200">Demo data.</strong>{" "}
            {data.reason ?? ""} Fixtures and tables are synthetic samples that run through the real model.
          </p>
        </div>
      )}

      <MatchdayHero matches={matches} loading={loading} counts={counts} avgConfidence={avgConfidence} onSelect={setSelected} />

      <div className="surface z-10 space-y-3 lg:sticky lg:top-14 rounded-2xl border border-slate-800/80 p-3 backdrop-blur-md sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="flex flex-1 items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 focus-within:border-emerald-500/60">
            <Search size={15} className="shrink-0 text-slate-500" />
            <span className="sr-only">Search teams or leagues</span>
            <input
              type="search"
              value={query}
              onChange={(e) => withFlip(setQuery)(e.target.value)}
              placeholder="Search teams or leagues…"
              className="w-full bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
            />
          </label>
          <label className="sr-only" htmlFor="league-filter">League</label>
          <select
            id="league-filter"
            value={league}
            onChange={(e) => withFlip(setLeague)(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500/60 focus:outline-none"
          >
            <option value="all">All leagues</option>
            {leagues.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5" role="group" aria-label="Date range">
            {DATE_FILTERS.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => withFlip(setDateFilter)(d.id)}
                aria-pressed={dateFilter === d.id}
                className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  dateFilter === d.id ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Signal tier">
          <button
            type="button"
            data-active={tier === "all"}
            aria-pressed={tier === "all"}
            onClick={() => withFlip(setTier)("all")}
            className="shrink-0 rounded-full bg-slate-800/60 px-3 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800 data-[active=true]:bg-white data-[active=true]:text-slate-950"
          >
            All · {counts.total}
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              type="button"
              data-active={tier === c}
              aria-pressed={tier === c}
              onClick={() => withFlip(setTier)(c)}
              className={`shrink-0 rounded-full bg-slate-800/60 px-3 py-1 text-xs font-medium transition hover:bg-slate-800 ${CATEGORY_META[c].chip}`}
            >
              {CATEGORY_META[c].label} · {counts[c]}
            </button>
          ))}
        </div>
      </div>

      {error && !data ? (
        <ErrorState message={error.message} onRetry={() => void mutate()} />
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Loading fixtures">
          {Array.from({ length: 4 }).map((_, i) => <MatchCardSkeleton key={i} />)}
        </div>
      ) : matches.length === 0 ? (
        <EmptyState
          icon={<CalendarDays size={20} />}
          title="No upcoming fixtures"
          description={data?.reason ?? "There are no fixtures scheduled in the next 7 days for the tracked competitions."}
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<SearchX size={20} />}
          title="No fixtures match your filters"
          description="Try a different league, date or tier."
          action={
            filtersActive && (
              <button type="button" onClick={resetFilters} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700">
                Clear filters
              </button>
            )
          }
        />
      ) : (
        <Reveal deps={[loading]}>
        <div ref={grid} className="space-y-8">
          {groupByDay(filtered).map(([day, dayMatches]) => (
            <section key={day} aria-label={relativeDayLabel(dayMatches[0].kickoff)}>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-300">
                {relativeDayLabel(dayMatches[0].kickoff)}
                <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{dayMatches.length}</span>
              </h2>
              <div className="grid gap-4 md:grid-cols-2">
                {dayMatches.map((m) => (
                  <MatchCard key={m.id} match={m} onSelect={setSelected} />
                ))}
              </div>
            </section>
          ))}
        </div>
        </Reveal>
      )}

      {selected && <MatchDetail key={selected.id} match={selected} onClose={closeDetail} />}
    </div>
  );
}
