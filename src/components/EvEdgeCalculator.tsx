"use client";

import { useId, useState } from "react";
import { Calculator } from "lucide-react";
import { useBankroll } from "../hooks/use-preferences";
import { calculateKellyUnits, evEdge, parseDecimalOdds, type EvVerdict } from "../lib/analytics";
import { formatMoney } from "../lib/format";
import type { FootballMatch } from "../types/football";

type OutcomeKey = "pick" | "home" | "draw" | "away";

export function outcomeOptions(match: FootballMatch): Array<{ key: OutcomeKey; label: string; probability: number }> {
  const options: Array<{ key: OutcomeKey; label: string; probability: number }> = [
    { key: "home", label: `${match.homeTeam} win`, probability: match.homeProbability },
    { key: "draw", label: "Draw", probability: match.drawProbability },
    { key: "away", label: `${match.awayTeam} win`, probability: match.awayProbability },
  ];
  if (match.category !== "avoid") {
    options.unshift({ key: "pick", label: `Model pick: ${match.recommendedPick}`, probability: match.pickProbability });
  }
  return options;
}

const VERDICT_STYLE: Record<EvVerdict, string> = {
  "+EV": "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  "-EV": "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  "Break-even": "bg-slate-500/15 text-slate-300 ring-slate-500/30",
};

function Stat({ label, value, tone = "text-white" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md bg-slate-900 p-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

/**
 * "Compare Bookmaker Odds (+EV Edge)": any visitor types a decimal price and sees what it
 * implies against PitchEdge AI's calibrated probability. Purely client-side — no API calls.
 */
export default function EvEdgeCalculator({ match, compact = false }: { match: FootballMatch; compact?: boolean }) {
  const options = outcomeOptions(match);
  const [outcome, setOutcome] = useState<OutcomeKey>(options[0].key);
  const [raw, setRaw] = useState("");
  const [bankroll] = useBankroll();
  const inputId = useId();
  const selectId = useId();

  const selected = options.find((o) => o.key === outcome) ?? options[0];
  const odds = parseDecimalOdds(raw);
  const edge = odds === null ? null : evEdge(selected.probability, odds);
  const units = odds === null ? 0 : calculateKellyUnits(selected.probability, odds);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      {!compact && (
        <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
          <Calculator size={14} className="text-slate-400" />
          Compare Bookmaker Odds (+EV Edge)
        </div>
      )}
      <div className={`${compact ? "" : "mt-2"} flex flex-wrap items-end gap-2`}>
        <div className="min-w-0 flex-1">
          <label htmlFor={selectId} className="block text-[10px] uppercase tracking-wider text-slate-500">
            Outcome
          </label>
          <select
            id={selectId}
            value={selected.key}
            onChange={(e) => setOutcome(e.target.value as OutcomeKey)}
            className="mt-1 w-full truncate rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          >
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label} ({o.probability}%)
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={inputId} className="block text-[10px] uppercase tracking-wider text-slate-500">
            Decimal odds
          </label>
          <input
            id={inputId}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 2.15"
            maxLength={8}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            className="mt-1 w-24 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-sm text-white tabular-nums placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
          />
        </div>
      </div>

      <div aria-live="polite">
        {raw.trim() !== "" && odds === null && (
          <p className="mt-2 text-[11px] text-amber-300">Enter decimal odds between 1.01 and 1000 (e.g. 2.15).</p>
        )}
        {edge && (
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${VERDICT_STYLE[edge.verdict]}`}>
                {edge.verdict === "Break-even" ? "Break-even" : `${edge.expectedValue > 0 ? "+" : ""}${edge.expectedValue}% EV`}
              </span>
              <span className="text-[11px] text-slate-400">
                {edge.verdict === "+EV"
                  ? `Model sees ${edge.edge} pts more chance than the price implies.`
                  : edge.verdict === "-EV"
                  ? `Price is shorter than the model's fair odds of ${edge.fairOdds.toFixed(2)}.`
                  : "Price matches the model's fair odds."}
              </span>
            </div>
            <div className={`grid gap-2 text-xs ${compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"}`}>
              <Stat label="Bookmaker implied" value={`${edge.impliedProbability}%`} />
              <Stat label="PitchEdge AI" value={`${edge.modelProbability}%`} tone="text-emerald-300" />
              {!compact && <Stat label="Fair odds" value={edge.fairOdds.toFixed(2)} />}
              {!compact && (
                <Stat
                  label="¼-Kelly size"
                  value={units > 0 ? `${units}u · ${formatMoney((units * bankroll) / 100)}` : "No edge"}
                />
              )}
            </div>
          </div>
        )}
      </div>
      {!compact && (
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
          Implied probability includes the bookmaker&apos;s margin. EV = model probability × odds − 1. A positive edge is an
          estimate, not a guarantee.
        </p>
      )}
    </div>
  );
}
