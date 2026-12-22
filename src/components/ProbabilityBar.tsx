import type { FootballMatch } from "../types/football";

export default function ProbabilityBar({ match, size = "sm" }: { match: FootballMatch; size?: "sm" | "lg" }) {
  const h = size === "lg" ? "h-3" : "h-1.5";
  return (
    <div>
      <div
        className={`flex ${h} w-full gap-0.5 overflow-hidden rounded-full`}
        role="img"
        aria-label={`Home ${match.homeProbability}%, draw ${match.drawProbability}%, away ${match.awayProbability}%`}
      >
        <div style={{ width: `${match.homeProbability}%` }} className="bg-emerald-400" data-bar />
        <div style={{ width: `${match.drawProbability}%` }} className="bg-slate-500" data-bar />
        <div style={{ width: `${match.awayProbability}%` }} className="bg-sky-400" data-bar />
      </div>
      <div className={`mt-1.5 flex justify-between font-medium tabular-nums ${size === "lg" ? "text-xs" : "text-[11px]"}`}>
        <span className="text-emerald-300">
          {size === "lg" ? `${match.homeTeam} ` : "1 · "}
          {match.homeProbability}%
        </span>
        <span className="text-slate-400">Draw {match.drawProbability}%</span>
        <span className="text-sky-300">
          {size === "lg" ? `${match.awayTeam} ` : "2 · "}
          {match.awayProbability}%
        </span>
      </div>
    </div>
  );
}
