"use client";

import { useId } from "react";
import { CircleAlert, Check } from "lucide-react";
import { useHealth, useMatches } from "../hooks/use-api";
import { useBankroll, useDataMode, type DataMode } from "../hooks/use-preferences";
import { formatMoney } from "../lib/format";
import { Skeleton } from "./ui/Skeleton";
import { DISCLAIMER_TEXT } from "./ui/Disclaimer";

function Card({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <p className="mt-0.5 text-[11px] text-slate-500">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function StatusRow({ label, ok, okText, offText }: { label: string; ok: boolean; okText: string; offText: string }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 px-3 py-2.5 text-xs">
      <span className="font-medium text-slate-200">{label}</span>
      <span className={`inline-flex items-center gap-1.5 ${ok ? "text-emerald-300" : "text-amber-300"}`}>
        {ok ? <Check size={13} /> : <CircleAlert size={13} />}
        {ok ? okText : offText}
      </span>
    </li>
  );
}

const MODES: Array<{ id: DataMode; label: string; hint: string }> = [
  { id: "auto", label: "Automatic", hint: "Live data when an API key is configured, demo otherwise" },
  { id: "demo", label: "Demo", hint: "Always use the built-in sample dataset" },
];

export default function SettingsView() {
  const { data: health, isLoading } = useHealth();
  const { data: matches } = useMatches();
  const [mode, setMode] = useDataMode();
  const [bankroll, setBankroll] = useBankroll();
  const bankrollId = useId();

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Service status" description="Server-side configuration. Keys are never sent to the browser.">
        {isLoading || !health ? (
          <div className="space-y-2"><Skeleton className="h-9" /><Skeleton className="h-9" /></div>
        ) : (
          <ul className="space-y-2">
            <StatusRow label="football-data.org" ok={health.services.footballData} okText="API key configured" offText="Not configured — demo data" />
            <StatusRow label="API-Football (player props)" ok={Boolean(health.services.apiFootball)} okText="API key configured" offText="Not configured — demo props" />
            <StatusRow label="Postgres (track record)" ok={health.services.database} okText="DATABASE_URL configured" offText="Not configured — tracking disabled" />
            <li className="flex justify-between px-3 pt-1 text-[11px] text-slate-500">
              <span>Model version {health.modelVersion}</span>
              <span>Current source: {matches?.source ?? "…"}</span>
            </li>
          </ul>
        )}
      </Card>

      <Card title="Data mode" description="Stored in this browser only.">
        <div className="space-y-2" role="radiogroup" aria-label="Data mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left ring-1 ring-inset transition ${
                mode === m.id ? "bg-emerald-500/10 ring-emerald-500/30" : "bg-slate-950/60 ring-slate-800 hover:ring-slate-700"
              }`}
            >
              <span className={`mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 ${mode === m.id ? "border-emerald-400 bg-emerald-400" : "border-slate-600"}`} />
              <span>
                <span className="block text-xs font-medium text-white">{m.label}</span>
                <span className="block text-[11px] text-slate-500">{m.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </Card>

      <Card title="Bankroll" description="Used only to convert ¼-Kelly unit sizes into amounts in the odds calculator.">
        <label htmlFor={bankrollId} className="text-xs text-slate-400">Total bankroll (USD)</label>
        <input
          id={bankrollId}
          type="number"
          min={0}
          step={50}
          value={bankroll}
          onChange={(e) => setBankroll(Number(e.target.value) || 0)}
          className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white tabular-nums focus:border-emerald-500/60 focus:outline-none"
        />
        <p className="mt-2 text-[11px] text-slate-500">1 unit = {formatMoney(bankroll / 100)} (1% of bankroll)</p>
      </Card>

      <Card title="About the model" description="How predictions are produced">
        <p className="text-xs leading-relaxed text-slate-400">
          Each team gets a rating from points per game, goal difference and recent form. The rating gap plus a home-advantage
          term is converted into home/draw/away probabilities, blended with league averages to avoid overconfidence.
          Confidence reflects how decisive the split is and how much data backs it.
        </p>
        <p className="mt-3 text-[11px] leading-relaxed text-slate-500">{DISCLAIMER_TEXT}</p>
      </Card>
    </div>
  );
}
