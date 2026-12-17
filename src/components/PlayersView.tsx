"use client";

import { useMemo, useState } from "react";
import { Info, Search, Users } from "lucide-react";
import { usePlayers } from "../hooks/use-api";
import { formatKickoff } from "../lib/format";
import { LEAGUES } from "../lib/leagues";
import type { PlayerProjection } from "../types/football";
import { Skeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

type Market = "anytimeGoal" | "shotOnTarget" | "assist" | "card";

const MARKETS: Array<{ id: Market; label: string; short: string; hint: string }> = [
  { id: "anytimeGoal", label: "Anytime goalscorer", short: "Goal", hint: "Probability the player scores at least once (penalties included, own goals excluded)." },
  { id: "shotOnTarget", label: "1+ shot on target", short: "SoT", hint: "Probability of at least one shot on target; the expected count is shown alongside." },
  { id: "assist", label: "Anytime assist", short: "Assist", hint: "Probability of at least one assist." },
  { id: "card", label: "To be carded", short: "Card", hint: "Probability of a yellow or red card, adjusted for the referee where known." },
];

const PAGE_SIZE = 40;

function fairOdds(pct: number) {
  return pct > 0 ? (100 / pct).toFixed(2) : "—";
}

function ProbabilityCell({ value, tone }: { value: number; tone: string }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-800 sm:block" aria-hidden>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <span className="w-9 text-right font-semibold tabular-nums text-white">{value}%</span>
    </div>
  );
}

function PlayerRow({ p, market }: { p: PlayerProjection; market: Market }) {
  const ko = formatKickoff(p.kickoff);
  const value = p[market];
  const tone = market === "card" ? "bg-amber-400" : "bg-emerald-400";
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-xs sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_auto]">
      <div className="min-w-0">
        <div className="truncate font-medium text-white">{p.name}</div>
        <div className="text-[11px] text-slate-500">
          {p.teamCode} · {p.position}
          {p.notes.length > 0 && <span className="text-slate-400"> · {p.notes.join(" · ")}</span>}
        </div>
      </div>
      <div className="col-start-1 row-start-2 min-w-0 text-[11px] text-slate-400 sm:col-start-auto sm:row-start-auto">
        <span className="text-slate-300">{p.isHome ? "vs" : "@"} {p.opponent}</span>
        <span className="text-slate-500"> · {ko.day} {ko.time}</span>
      </div>
      <div className="col-start-1 row-start-3 text-[11px] text-slate-500 sm:col-start-auto sm:row-start-auto">
        {p.form.starts}/{p.form.appearances} starts · {p.form.avgMinutes}′ avg · ~{p.expectedMinutes}′ exp.
        <br className="hidden sm:block" />
        <span className="sm:hidden"> · </span>
        {p.form.goalsPer90.toFixed(2)} G/90 · {p.form.assistsPer90.toFixed(2)} A/90
        {p.form.rating !== null && ` · ${p.form.rating.toFixed(2)} rtg`}
      </div>
      <div className="col-start-2 row-span-3 row-start-1 text-right sm:col-start-auto sm:row-span-1 sm:row-start-auto">
        <ProbabilityCell value={value} tone={tone} />
        <div className="mt-0.5 text-[10px] tabular-nums text-slate-500">
          {market === "shotOnTarget" ? `${p.shotsOnTargetExpected.toFixed(1)} exp. · ` : ""}fair {fairOdds(value)}
        </div>
      </div>
    </li>
  );
}

export default function PlayersView() {
  const { data, error, isLoading, mutate } = usePlayers();
  const [market, setMarket] = useState<Market>("anytimeGoal");
  const [league, setLeague] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);

  const players = data?.players;
  const leaguesPresent = useMemo(() => new Set((players ?? []).map((p) => p.leagueCode)), [players]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (players ?? [])
      .filter((p) => league === "all" || p.leagueCode === league)
      .filter((p) => !q || `${p.name} ${p.team} ${p.opponent}`.toLowerCase().includes(q))
      .sort((a, b) => b[market] - a[market]);
  }, [players, league, query, market]);

  if (isLoading && !data) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading player props">
        <Skeleton className="h-10 rounded-xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }
  if (error && !data) return <ErrorState message="Player props could not be loaded. Please try again." onRetry={() => void mutate()} />;

  const live = data?.source === "live";
  const activeMarket = MARKETS.find((m) => m.id === market)!;
  const asOf = data?.statsAsOf ? new Date(data.statsAsOf) : null;

  return (
    <div className="space-y-4">
      <div
        className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs ${
          live ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-100/90" : "border-sky-500/20 bg-sky-500/5 text-sky-100/90"
        }`}
      >
        <Info size={15} className={`mt-0.5 shrink-0 ${live ? "text-emerald-400" : "text-sky-400"}`} />
        <div className="space-y-1">
          {live ? (
            <p>
              Live projections from season-to-date player statistics (API-Football) and PitchEdge&apos;s team model.
              {asOf && !Number.isNaN(asOf.getTime()) && (
                <> Stats refreshed {asOf.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</>
              )}
            </p>
          ) : (
            <p>
              <span className="font-semibold">Demo props.</span> Players are synthetic role profiles (e.g. &ldquo;MCI Striker&rdquo;)
              run through the same projection maths — not real squads.
            </p>
          )}
          {data?.reason && <p className="text-[11px] opacity-80">{data.reason}</p>}
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Market">
          {MARKETS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={market === m.id}
              onClick={() => setMarket(m.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                market === m.id ? "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40" : "bg-slate-800/60 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="relative flex-1 lg:w-56 lg:flex-none">
            <span className="sr-only">Search players or teams</span>
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE_SIZE);
              }}
              placeholder="Search player or team"
              maxLength={60}
              className="w-full rounded-lg bg-slate-900 py-1.5 pl-8 pr-2 text-xs text-white ring-1 ring-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-emerald-500/50"
            />
          </label>
          <label>
            <span className="sr-only">League</span>
            <select
              value={league}
              onChange={(e) => {
                setLeague(e.target.value);
                setLimit(PAGE_SIZE);
              }}
              className="rounded-lg bg-slate-900 px-2 py-1.5 text-xs text-white ring-1 ring-slate-800 focus:outline-none focus:ring-emerald-500/50"
            >
              <option value="all">All leagues</option>
              {LEAGUES.filter((l) => leaguesPresent.has(l.code)).map((l) => (
                <option key={l.code} value={l.code}>{l.name}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={<Users size={20} />}
          title={players?.length ? "No players match your filters" : "No player props for upcoming fixtures"}
          description={
            players?.length
              ? "Try another league or clear the search."
              : "Projections appear once fixtures are scheduled in a supported league and player statistics are available."
          }
        />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/40" aria-label={activeMarket.label}>
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
            <h2 className="text-sm font-semibold text-white">{activeMarket.label}</h2>
            <p className="text-[11px] text-slate-500">{activeMarket.hint}</p>
          </header>
          <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_auto] gap-x-3 border-b border-slate-800/60 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:grid">
            <span>Player</span>
            <span>Fixture</span>
            <span>Season form &amp; minutes</span>
            <span className="text-right">{activeMarket.short} probability</span>
          </div>
          <ul className="divide-y divide-slate-800/60">
            {rows.slice(0, limit).map((p) => (
              <PlayerRow key={p.key} p={p} market={market} />
            ))}
          </ul>
          {rows.length > limit && (
            <div className="border-t border-slate-800/60 p-3 text-center">
              <button
                type="button"
                onClick={() => setLimit((l) => l + PAGE_SIZE)}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Show more ({rows.length - limit} remaining)
              </button>
            </div>
          )}
        </section>
      )}

      <p className="text-[11px] leading-relaxed text-slate-500">
        Projections combine each player&apos;s per-90 rates (shrunk toward positional averages), expected minutes from
        season usage, the team&apos;s expected goals in the fixture and, for cards, the referee&apos;s average. Lineups,
        injuries and suspensions are not known in advance — check team news before relying on any projection.
      </p>
    </div>
  );
}
