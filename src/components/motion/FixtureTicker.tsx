"use client";

import { useRef } from "react";
import { gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";
import type { FootballMatch } from "../../types/football";


function Item({ m }: { m: FootballMatch }) {
  const fav = Math.max(m.homeProbability, m.drawProbability, m.awayProbability);
  return (
    <span className="flex shrink-0 items-center gap-2.5 whitespace-nowrap px-5 text-[12px]">
      <span className="font-semibold text-slate-200">
        {m.homeTeam} <span className="font-normal text-slate-500">v</span> {m.awayTeam}
      </span>
      <span className="flex items-center gap-1.5 tabular-nums">
        <span className={m.homeProbability === fav ? "text-emerald-300" : "text-slate-500"}>1 {m.homeProbability}</span>
        <span className={m.drawProbability === fav ? "text-emerald-300" : "text-slate-500"}>X {m.drawProbability}</span>
        <span className={m.awayProbability === fav ? "text-emerald-300" : "text-slate-500"}>2 {m.awayProbability}</span>
      </span>
      <span aria-hidden className="h-1 w-1 rounded-full bg-slate-700" />
    </span>
  );
}

/** A scrolling strip of upcoming fixtures and their 1-X-2 probabilities; slows on hover. */
export default function FixtureTicker({ matches }: { matches: FootballMatch[] }) {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const items = matches.filter((m) => m.status === "scheduled").slice(0, 14);

  useGSAP(
    () => {
      if (!track.current || items.length < 3 || prefersReducedMotion()) return;
      const tween = gsap.to(track.current, { xPercent: -50, duration: items.length * 4.5, ease: "none", repeat: -1 });
      const slow = () => gsap.to(tween, { timeScale: 0.15, duration: 0.6 });
      const resume = () => gsap.to(tween, { timeScale: 1, duration: 0.6 });
      root.current?.addEventListener("pointerenter", slow);
      root.current?.addEventListener("pointerleave", resume);
      return () => {
        root.current?.removeEventListener("pointerenter", slow);
        root.current?.removeEventListener("pointerleave", resume);
      };
    },
    { scope: root, dependencies: [items.length] }
  );

  if (items.length < 3) return null;
  return (
    <div
      ref={root}
      className="relative overflow-hidden border-t border-slate-800/80 bg-slate-950/60 py-2.5 backdrop-blur-sm [mask-image:linear-gradient(to_right,transparent,black_6%,black_94%,transparent)] motion-reduce:overflow-x-auto"
      aria-label="Upcoming fixtures: home, draw and away probabilities"
      role="region"
    >
      <div ref={track} className="flex w-max">
        {items.map((m) => <Item key={m.id} m={m} />)}
        <div aria-hidden className="flex motion-reduce:hidden">
          {items.map((m) => <Item key={`dup-${m.id}`} m={m} />)}
        </div>
      </div>
    </div>
  );
}
