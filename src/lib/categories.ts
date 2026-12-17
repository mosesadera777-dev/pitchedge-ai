import type { MatchCategory } from "../types/football";

export const CATEGORY_META: Record<
  MatchCategory,
  { label: string; short: string; description: string; badge: string; dot: string; chip: string }
> = {
  safe: {
    label: "Strong signal",
    short: "Strong",
    description: "High model probability backed by solid data",
    badge: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    dot: "bg-emerald-400",
    chip: "data-[active=true]:bg-emerald-500 data-[active=true]:text-slate-950 text-emerald-300",
  },
  value: {
    label: "Lean",
    short: "Lean",
    description: "Clear favourite, moderate certainty",
    badge: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
    dot: "bg-sky-400",
    chip: "data-[active=true]:bg-sky-500 data-[active=true]:text-slate-950 text-sky-300",
  },
  risky: {
    label: "Volatile",
    short: "Volatile",
    description: "Favourite exists but variance is high",
    badge: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    dot: "bg-amber-400",
    chip: "data-[active=true]:bg-amber-500 data-[active=true]:text-slate-950 text-amber-300",
  },
  avoid: {
    label: "No edge",
    short: "No edge",
    description: "Too close to call or too little data",
    badge: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    dot: "bg-rose-400",
    chip: "data-[active=true]:bg-rose-500 data-[active=true]:text-white text-rose-300",
  },
};

export const CATEGORY_ORDER: MatchCategory[] = ["safe", "value", "risky", "avoid"];
