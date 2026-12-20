"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ChartColumn } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useMatches } from "../hooks/use-api";
import { CATEGORY_META, CATEGORY_ORDER } from "../lib/categories";
import { formatKickoff } from "../lib/format";
import ModelAccuracy from "./ModelAccuracy";
import { Skeleton } from "./ui/Skeleton";
import { EmptyState, ErrorState } from "./ui/States";

const TIER_COLORS = { safe: "#55ad82", value: "#7199c6", risky: "#fbbf24", avoid: "#fb7185" } as const;
const tooltipStyle = { background: "#191917", border: "1px solid #2a2a27", borderRadius: 8, fontSize: 12 };
const axisTick = { fill: "#77776f", fontSize: 11 };

function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <p className="text-[11px] text-slate-500">{subtitle}</p>
      <div className="mt-4">{children}</div>
    </div>
  );
}

export default function AnalyticsView() {
  const { data, error, isLoading, mutate } = useMatches();
  const matches = useMemo(() => data?.matches ?? [], [data]);

  const tierData = CATEGORY_ORDER.map((c) => ({
    tier: CATEGORY_META[c].short,
    key: c,
    count: matches.filter((m) => m.category === c).length,
  }));

  const leagueData = useMemo(() => {
    const map = new Map<string, { league: string; n: number; conf: number; goals: number }>();
    for (const m of matches) {
      const e = map.get(m.league) ?? { league: m.league, n: 0, conf: 0, goals: 0 };
      e.n += 1;
      e.conf += m.confidence;
      e.goals += m.expectedGoals;
      map.set(m.league, e);
    }
    return [...map.values()]
      .map((e) => ({ league: e.league, fixtures: e.n, confidence: Math.round(e.conf / e.n), goals: Number((e.goals / e.n).toFixed(2)) }))
      .sort((a, b) => b.fixtures - a.fixtures);
  }, [matches]);

  const topPicks = useMemo(
    () => matches.filter((m) => m.category !== "avoid").sort((a, b) => b.pickProbability - a.pickProbability).slice(0, 5),
    [matches]
  );

  if (isLoading && !data) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (error && !data) return <ErrorState message={error.message} onRetry={() => void mutate()} />;
  if (matches.length === 0) {
    return <EmptyState icon={<ChartColumn size={20} />} title="Nothing to analyse yet" description="Analytics appear once fixtures are available." />;
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Signal distribution" subtitle="How the model rates this week's fixtures">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tierData} margin={{ top: 5, right: 5, bottom: 0, left: -24 }}>
                <CartesianGrid stroke="#2a2a27" vertical={false} />
                <XAxis dataKey="tier" tick={axisTick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: "#2a2a2755" }} contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Fixtures" radius={[6, 6, 0, 0]}>
                  {tierData.map((d) => <Cell key={d.key} fill={TIER_COLORS[d.key]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Confidence by league" subtitle="Average model confidence per competition">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={leagueData} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 8 }}>
                <CartesianGrid stroke="#2a2a27" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={axisTick} tickLine={false} axisLine={false} unit="%" />
                <YAxis type="category" dataKey="league" width={110} tick={axisTick} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: "#2a2a2755" }} contentStyle={tooltipStyle} />
                <Bar dataKey="confidence" name="Avg. confidence" fill="#7199c6" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Highest-probability picks" subtitle="Excludes no-edge fixtures">
          <ol className="space-y-2">
            {topPicks.map((m, i) => (
              <li key={m.id} className="flex items-center gap-3 rounded-lg bg-slate-950/60 px-3 py-2.5">
                <span className="w-4 text-xs font-semibold text-slate-500">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-white">{m.recommendedPick}</div>
                  <div className="truncate text-[11px] text-slate-500">
                    {m.homeTeam} vs {m.awayTeam} · {formatKickoff(m.kickoff).day}
                  </div>
                </div>
                <span className="text-sm font-semibold tabular-nums text-emerald-300">{m.pickProbability}%</span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title="League profile" subtitle="Fixtures and expected goals per match">
          <table className="w-full text-xs">
            <thead className="text-[11px] text-slate-500">
              <tr className="border-b border-slate-800/80">
                <th scope="col" className="py-2 text-left font-medium">League</th>
                <th scope="col" className="py-2 text-right font-medium">Fixtures</th>
                <th scope="col" className="py-2 text-right font-medium">Exp. goals</th>
                <th scope="col" className="py-2 text-right font-medium">Avg. conf.</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {leagueData.map((l) => (
                <tr key={l.league} className="border-b border-slate-800/40 last:border-0">
                  <td className="py-2 text-slate-200">{l.league}</td>
                  <td className="py-2 text-right text-slate-400">{l.fixtures}</td>
                  <td className="py-2 text-right text-slate-200">{l.goals.toFixed(2)}</td>
                  <td className="py-2 text-right text-slate-200">{l.confidence}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>

      <p className="text-xs text-slate-500">
        Results of forecasts made before kickoff are on the{" "}
        <Link href="/history" className="text-slate-300 underline underline-offset-2 hover:text-white">Track record</Link> page.
      </p>
      <ModelAccuracy />
    </div>
  );
}
