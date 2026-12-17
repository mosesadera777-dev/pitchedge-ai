"use client";

import { useMatches } from "../hooks/use-api";

export default function DataStatus() {
  const { data, error, isLoading } = useMatches();

  let tone = "bg-slate-500";
  let label = "Connecting…";
  let title = "";
  if (error) {
    tone = "bg-rose-400";
    label = "Offline";
    title = error.message;
  } else if (!isLoading && data) {
    if (data.source === "live") {
      tone = "bg-emerald-400";
      label = "Live data";
    } else {
      tone = "bg-amber-400";
      label = data.source === "demo-fallback" ? "Demo (fallback)" : "Demo data";
    }
    title = data.reason ?? "";
  }

  return (
    <span
      title={title}
      className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-300"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${tone} ${data?.source === "live" ? "animate-pulse" : ""}`} />
      {label}
    </span>
  );
}
