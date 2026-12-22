"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { gsap, prefersReducedMotion, useGSAP } from "../lib/motion";
import { formatKickoff } from "../lib/format";
import type { FootballMatch } from "../types/football";
import CountUp from "./motion/CountUp";
import FixtureTicker from "./motion/FixtureTicker";
import SplitHeading from "./motion/SplitHeading";
import { Skeleton } from "./ui/Skeleton";

const FieldCanvas = dynamic(() => import("./motion/FieldCanvas"), { ssr: false });

/** "live" animates, "still" draws one frame (reduced motion or Save-Data), "off" has no WebGL. */
function fieldMode(): "live" | "still" | "off" {
  try {
    const c = document.createElement("canvas");
    if (!(c.getContext("webgl2") ?? c.getContext("webgl"))) return "off";
  } catch {
    return "off";
  }
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return prefersReducedMotion() || conn?.saveData ? "still" : "live";
}

interface HeroProps {
  matches: FootballMatch[];
  loading: boolean;
  counts: { total: number; safe: number; avoid: number };
  avgConfidence: number;
  onSelect: (m: FootballMatch) => void;
}

function Stat({ label, value, suffix, hint }: { label: string; value: number; suffix?: string; hint: string }) {
  return (
    <div className="min-w-0" data-hero-item>
      <dt className="text-[11px] text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-[28px] font-semibold leading-none tracking-tight text-white tabular-nums sm:text-[32px]">
        <CountUp value={value} suffix={suffix} />
      </dd>
      <dd className="mt-1 text-[11px] leading-snug text-slate-500">{hint}</dd>
    </div>
  );
}

/**
 * The fixtures page masthead: this week's numbers, the three strongest calls, and a
 * live WebGL probability field behind them (static backdrop when motion is reduced).
 */
export default function MatchdayHero({ matches, loading, counts, avgConfidence, onSelect }: HeroProps) {
  const root = useRef<HTMLElement>(null);
  const [field, setField] = useState<"live" | "still" | "off">("off");
  // The clock and WebGL support are only known in the browser; reading them after mount keeps SSR and hydration identical.
  const [now, setNow] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setField(fieldMode());
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const top = matches
    // Upcoming only: kickoff still ahead, even if the provider's status lags behind.
    .filter((m) => m.status === "scheduled" && Date.parse(m.kickoff) > now && (m.category === "safe" || m.category === "value"))
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  useGSAP(
    () => {
      if (loading) return;
      // Reduced motion: a plain fade, no travel.
      const still = prefersReducedMotion();
      gsap.fromTo(
        "[data-hero-item]",
        { autoAlpha: 0, y: still ? 0 : 24 },
        { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.09, delay: 0.2, ease: "expo.out", clearProps: "opacity,visibility,transform" }
      );
      gsap.fromTo(
        "[data-hero-pick]",
        { autoAlpha: 0, x: still ? 0 : 40 },
        { autoAlpha: 1, x: 0, duration: 0.9, stagger: 0.1, delay: 0.35, ease: "expo.out", clearProps: "opacity,visibility,transform" }
      );
    },
    { scope: root, dependencies: [loading] }
  );

  return (
    <section
      ref={root}
      aria-label="This week at a glance"
      className="relative isolate overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950"
    >
      {/* Static backdrop: pitch lines and a soft green bloom. Always present; WebGL draws above it. */}
      <div aria-hidden className="hero-backdrop absolute inset-0 -z-20" />
      {field !== "off" && <FieldCanvas still={field === "still"} className="absolute inset-x-0 top-0 -z-10 h-[300px] lg:inset-0 lg:h-auto" />}
      {/* Keeps the copy legible: from the bottom on phones (scene shows above), from the left on desktop. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,transparent_0,transparent_150px,rgb(14_14_13/0.85)_300px,rgb(14_14_13)_100%)] lg:bg-gradient-to-r lg:from-slate-950/95 lg:from-0% lg:via-slate-950/55 lg:via-45% lg:to-transparent" />

      <div className={`grid gap-8 p-5 sm:p-7 lg:min-h-[420px] ${field === "off" ? "" : "pt-48 sm:pt-52"} lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10 lg:p-10`}>
        <div className="flex min-w-0 flex-col justify-between gap-7">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-medium text-emerald-300/90">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/60 motion-reduce:hidden" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </span>
              Matchday board · next 7 days
            </p>
            {loading ? (
              <Skeleton className="mt-3 h-9 w-72 max-w-full" />
            ) : (
              <SplitHeading key={counts.total} className="mt-3 max-w-xl text-[30px] font-semibold leading-[1.08] tracking-[-0.03em] text-white sm:text-[44px]">
                {counts.total === 0
                  ? "No fixtures in the next seven days."
                  : `${counts.safe} strong ${counts.safe === 1 ? "signal" : "signals"} across ${counts.total} fixtures.`}
              </SplitHeading>
            )}
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
              Probabilities from a Dixon-Coles model fitted to this season&apos;s results, checked daily against what actually happened.
            </p>
          </div>

          <dl className="grid grid-cols-3 gap-4 border-t border-slate-800/80 pt-5 sm:max-w-lg">
            {loading ? (
              Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-20" />)
            ) : (
              <>
                <Stat label="Fixtures" value={counts.total} hint="Analysed this week" />
                <Stat label="Avg. confidence" value={avgConfidence} suffix="%" hint="Certainty, not hit rate" />
                <Stat label="No edge" value={counts.avoid} hint="Too close to call" />
              </>
            )}
          </dl>
        </div>

        <div className="min-w-0 lg:self-end">
          <h2 className="mb-2.5 text-[11px] font-medium text-slate-400">Strongest calls</h2>
          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-[58px] w-full" />)}
            </div>
          ) : top.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-800 px-3 py-4 text-xs text-slate-500">No strong calls in this window yet.</p>
          ) : (
            <ol className="space-y-2">
              {top.map((m, i) => (
                <li key={m.id} data-hero-pick>
                  <button
                    type="button"
                    onClick={() => onSelect(m)}
                    className="group flex w-full items-center gap-3 rounded-lg border border-slate-800/90 bg-slate-900/70 px-3 py-2.5 text-left backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:border-slate-700 hover:bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 active:translate-y-0"
                  >
                    <span className="w-4 text-[11px] font-semibold tabular-nums text-slate-500">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-white">
                        {m.homeTeam} <span className="font-normal text-slate-500">v</span> {m.awayTeam}
                      </span>
                      <span className="block truncate text-[11px] text-slate-400">
                        {m.recommendedPick} · {formatKickoff(m.kickoff).day} {formatKickoff(m.kickoff).time}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block text-sm font-semibold tabular-nums text-emerald-300">{m.confidence}%</span>
                    </span>
                    <ArrowUpRight size={14} aria-hidden className="text-slate-600 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-slate-300" />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      {!loading && <FixtureTicker matches={matches} />}
    </section>
  );
}
