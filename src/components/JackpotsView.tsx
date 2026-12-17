"use client";

import { useId, useState } from "react";
import { Check, ClipboardCopy, Download, Info, LoaderCircle, Sparkles, Trophy, Wand2 } from "lucide-react";
import { ApiError, fetchJson } from "../hooks/use-api";
import { useCopy } from "../hooks/use-copy";
import { useDataMode } from "../hooks/use-preferences";
import { formatKickoff } from "../lib/format";
import {
  formatJackpotTicket,
  MAX_JACKPOT_LEGS,
  parseJackpotText,
  type AnalyzeResponse,
  type JackpotBadge,
  type JackpotLeg,
  type Outcome,
} from "../lib/jackpot";
import ResponsibleBanner from "./ui/ResponsibleBanner";

/** Suggestions only — any operator or custom jackpot name can be typed. */
const OPERATOR_PRESETS = [
  "SportPesa Mega Jackpot",
  "SportPesa Midweek Jackpot",
  "Betika Grand Jackpot",
  "Betika Midweek Jackpot",
  "Odibets Jackpot",
  "MozzartBet Jackpot",
  "1xBet Toto",
  "Betway Jackpot",
  "DraftKings Pool",
  "FanDuel Pool",
  "Custom jackpot",
];
const SLATE_SIZES = [13, 14, 15, 16, 17];

const BADGE_STYLE: Record<JackpotBadge, string> = {
  ANCHOR: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  "DRAW WATCH": "bg-slate-500/20 text-slate-200 ring-slate-400/30",
  "UPSET ALERT": "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  "DOUBLE CHANCE COVER": "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  "FULL COVER": "bg-violet-500/15 text-violet-300 ring-violet-500/30",
};

interface SlateResponse {
  source: string;
  reason?: string;
  windowLabel: string;
  fixtures: Array<{ home: string; away: string; league: string; kickoff: string }>;
}

const pctText = (v: number) => (v < 0.001 ? `${(v * 100).toFixed(4)}%` : v < 0.01 ? `${(v * 100).toFixed(3)}%` : `${(v * 100).toFixed(1)}%`);

function OutcomeBar({ leg }: { leg: JackpotLeg }) {
  const seg = (o: Outcome, v: number, color: string, label: string) => {
    const picked = leg.selection.includes(o);
    return (
      <div
        style={{ width: `${Math.max(v * 100, 6)}%` }}
        className={`flex h-6 items-center justify-center text-[10px] font-semibold tabular-nums transition ${color} ${
          picked ? "text-slate-950 ring-2 ring-inset ring-white/70" : "text-slate-950/70 opacity-45"
        }`}
        title={`${label} ${Math.round(v * 100)}%${picked ? " (selected)" : ""}`}
      >
        {o} {Math.round(v * 100)}%
      </div>
    );
  };
  return (
    <div
      className="flex w-full gap-0.5 overflow-hidden rounded-md"
      role="img"
      aria-label={`Home ${Math.round(leg.probs.home * 100)}%, draw ${Math.round(leg.probs.draw * 100)}%, away ${Math.round(leg.probs.away * 100)}%; selection ${leg.selectionLabel}`}
    >
      {seg("1", leg.probs.home, "bg-emerald-400", leg.home)}
      {seg("X", leg.probs.draw, "bg-slate-400", "Draw")}
      {seg("2", leg.probs.away, "bg-sky-400", leg.away)}
    </div>
  );
}

function LegCard({ leg }: { leg: JackpotLeg }) {
  const ko = leg.kickoff ? formatKickoff(leg.kickoff) : null;
  return (
    <li className="space-y-2.5 px-4 py-3.5 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] text-slate-500">
            <span className="mr-1.5 font-semibold text-slate-400">#{leg.index + 1}</span>
            {[leg.league, ko ? `${ko.day} ${ko.time}` : null, leg.source === "model" ? "model" : leg.source === "blend" ? "model + odds" : leg.source === "odds" ? "odds only" : "priors only"]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <div className="truncate text-sm font-medium text-white">
            {leg.home} <span className="text-slate-500">vs</span> {leg.away}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="rounded-lg bg-slate-800 px-2.5 py-1 text-sm font-bold tracking-wider text-white">{leg.selectionLabel}</div>
          <div className="mt-0.5 text-[10px] tabular-nums text-slate-400">{Math.round(leg.selectionProbability * 100)}% covered</div>
        </div>
      </div>
      <OutcomeBar leg={leg} />
      <div className="flex flex-wrap gap-1.5">
        {leg.badges.map((b) => (
          <span key={b} className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ring-1 ring-inset ${BADGE_STYLE[b]}`}>
            {b}
          </span>
        ))}
        <span className="rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-inset ring-slate-800">confidence {leg.confidence}</span>
      </div>
      <ul className="space-y-0.5 text-[11px] leading-relaxed text-slate-400">
        {leg.reasons.map((r) => (
          <li key={r}>• {r}</li>
        ))}
      </ul>
    </li>
  );
}

function Summary({ result }: { result: AnalyzeResponse }) {
  const s = result.analysis.summary;
  const { copy, state } = useCopy();
  const text = formatJackpotTicket(result.operator, result.analysis);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${result.operator.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "jackpot"}-ticket.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const stat = (label: string, value: string, tone = "text-white") => (
    <div className="rounded-lg bg-slate-950/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`text-sm font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
  return (
    <section className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5" aria-label="Ticket summary">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">{result.operator}</h2>
          <p className="text-[11px] text-slate-500">
            {s.legs} legs · {s.combinations} combination{s.combinations === 1 ? "" : "s"} ({s.doublesUsed} double
            {s.doublesUsed === 1 ? "" : "s"}, {s.triplesUsed} full cover{s.triplesUsed === 1 ? "" : "s"})
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void copy(text)} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700" aria-live="polite">
            {state === "copied" ? <Check size={13} className="text-emerald-300" /> : <ClipboardCopy size={13} />}
            {state === "copied" ? "Copied" : state === "error" ? "Copy failed" : "Copy ticket"}
          </button>
          <button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700">
            <Download size={13} /> .txt
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stat("Ticket probability", pctText(s.ticketProbability), "text-emerald-300")}
        {stat("Single line", pctText(s.singleLineProbability))}
        {stat("Expected correct", `${s.expectedCorrect.toFixed(1)} / ${s.legs}`)}
        {stat("Anchors · draws · upsets", `${s.anchors} · ${s.drawWatch} · ${s.upsetAlerts}`)}
      </div>
      <div className="flex flex-wrap gap-2 text-[11px]">
        {s.atLeast.map((a) => (
          <span key={a.correct} className="rounded-full bg-slate-950/60 px-2.5 py-1 tabular-nums text-slate-300 ring-1 ring-inset ring-slate-800">
            ≥ {a.correct} correct: <strong className="text-white">{pctText(a.probability)}</strong>
          </span>
        ))}
      </div>
      {result.notes.map((n) => (
        <p key={n} className="flex gap-1.5 text-[11px] text-slate-400">
          <Info size={12} className="mt-0.5 shrink-0" /> {n}
        </p>
      ))}
    </section>
  );
}

export default function JackpotsView() {
  const [mode] = useDataMode();
  const ids = { operator: useId(), size: useId(), text: useId(), doubles: useId(), triples: useId() };
  const [operator, setOperator] = useState("");
  const [size, setSize] = useState(13);
  const [text, setText] = useState("");
  const [doubles, setDoubles] = useState(3);
  const [triples, setTriples] = useState(0);
  const [slateInfo, setSlateInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState<"slate" | "analyze" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);

  const parsed = parseJackpotText(text);

  const loadSlate = async () => {
    setBusy("slate");
    setError(null);
    try {
      const data = await fetchJson<SlateResponse>(`/api/jackpots/slate?size=${size}${mode === "demo" ? "&demo=1" : ""}`);
      if (data.fixtures.length === 0) {
        setError("No upcoming fixtures available to build a slate right now.");
        return;
      }
      setText(data.fixtures.map((f) => `${f.home} vs ${f.away}`).join("\n"));
      setSlateInfo(
        `${data.fixtures.length} fixtures · ${data.windowLabel}${data.source !== "live" ? " · demo fixtures" : ""}` +
          (data.fixtures.length < size ? ` (only ${data.fixtures.length} available)` : "")
      );
      if (!operator) setOperator("Weekend jackpot");
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : "Could not load the slate. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const analyze = async () => {
    if (parsed.fixtures.length === 0) {
      setError("Add at least one fixture, one per line: “Home vs Away”.");
      return;
    }
    setBusy("analyze");
    setError(null);
    try {
      const data = await fetchJson<AnalyzeResponse>("/api/jackpots/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operator: operator.trim() || undefined,
          fixtures: parsed.fixtures,
          doubles,
          triples,
          demo: mode === "demo",
        }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError && err.status < 500 ? err.message : "Analysis failed. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const inputCls =
    "w-full rounded-lg bg-slate-950 px-3 py-2 text-sm text-white ring-1 ring-slate-800 placeholder:text-slate-600 focus:outline-none focus:ring-emerald-500/50";

  return (
    <div className="space-y-5">
      <ResponsibleBanner subject="Jackpot projections and tickets" />

      <section className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5" aria-label="Jackpot input">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <div>
            <label htmlFor={ids.operator} className="mb-1 block text-xs font-medium text-slate-300">Sportsbook / jackpot</label>
            <input
              id={ids.operator}
              list={`${ids.operator}-presets`}
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              maxLength={60}
              placeholder="Type any operator, e.g. SportPesa Mega Jackpot"
              className={inputCls}
            />
            <datalist id={`${ids.operator}-presets`}>
              {OPERATOR_PRESETS.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor={ids.size} className="mb-1 block text-xs font-medium text-slate-300">Slate size</label>
            <select id={ids.size} value={size} onChange={(e) => setSize(Number(e.target.value))} className={inputCls}>
              {SLATE_SIZES.map((n) => (
                <option key={n} value={n}>{n} matches</option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void loadSlate()}
              disabled={busy !== null}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-60"
            >
              {busy === "slate" ? <LoaderCircle size={14} className="animate-spin" /> : <Wand2 size={14} />} Auto-load weekend slate
            </button>
          </div>
        </div>

        <div>
          <label htmlFor={ids.text} className="mb-1 flex items-baseline justify-between text-xs font-medium text-slate-300">
            <span>Fixture list</span>
            <span className="text-[11px] font-normal text-slate-500">
              {parsed.fixtures.length}/{MAX_JACKPOT_LEGS} parsed{slateInfo ? ` · ${slateInfo}` : ""}
            </span>
          </label>
          <textarea
            id={ids.text}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSlateInfo(null);
            }}
            rows={9}
            maxLength={4000}
            spellCheck={false}
            placeholder={"One fixture per line — paste straight from your operator:\n1. Arsenal vs Chelsea\n2. Inter - Milan 1.95 3.40 4.10   ← optional 1X2 odds\n3. Lyon v Nice"}
            className={`${inputCls} font-mono text-xs leading-relaxed`}
          />
          {parsed.errors.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-[11px] text-amber-300">
              {parsed.errors.slice(0, 4).map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={ids.doubles} className="mb-1 block text-xs font-medium text-slate-300">Double-chance covers</label>
            <select id={ids.doubles} value={doubles} onChange={(e) => setDoubles(Number(e.target.value))} className={inputCls}>
              {Array.from({ length: 11 }, (_, i) => (
                <option key={i} value={i}>{i} (×{2 ** i} lines)</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.triples} className="mb-1 block text-xs font-medium text-slate-300">Full 1X2 covers</label>
            <select id={ids.triples} value={triples} onChange={(e) => setTriples(Number(e.target.value))} className={inputCls}>
              {Array.from({ length: 6 }, (_, i) => (
                <option key={i} value={i}>{i} (×{3 ** i} lines)</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void analyze()}
            disabled={busy !== null}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
          >
            {busy === "analyze" ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />} Analyze jackpot
          </button>
        </div>
        <p className="text-[11px] text-slate-500">
          Covers multiply the number of lines you would need to buy. The optimizer places them where they add the most
          ticket probability — usually the draw-prone and upset-prone legs.
        </p>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </section>

      {result ? (
        <>
          <Summary result={result} />
          {result.analysis.summary.recommendedDoubles !== result.analysis.summary.doublesUsed && (
            <p className="flex items-start gap-2 text-[11px] text-slate-400">
              <Info size={12} className="mt-0.5 shrink-0" />
              {result.analysis.summary.recommendedDoubles} leg{result.analysis.summary.recommendedDoubles === 1 ? " is" : "s are"} flagged
              draw- or upset-prone; {result.analysis.summary.recommendedDoubles} double-chance cover
              {result.analysis.summary.recommendedDoubles === 1 ? "" : "s"} would protect them.
            </p>
          )}
          <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/40" aria-label="Jackpot legs">
            <ol className="divide-y divide-slate-800/60">
              {result.analysis.legs.map((leg) => (
                <LegCard key={leg.index} leg={leg} />
              ))}
            </ol>
          </section>
        </>
      ) : (
        <div className="flex items-start gap-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 px-5 py-6 text-xs leading-relaxed text-slate-400">
          <Trophy size={18} className="mt-0.5 shrink-0 text-slate-500" />
          <p>
            Paste your operator&apos;s fixture list or auto-load a weekend slate, then analyze. Each leg is classified as an{" "}
            <strong className="text-emerald-300">ANCHOR</strong>, <strong className="text-slate-200">DRAW WATCH</strong> or{" "}
            <strong className="text-rose-300">UPSET ALERT</strong>, and your cover budget is spent exactly where it raises
            the chance of a winning ticket the most.
          </p>
        </div>
      )}
    </div>
  );
}
