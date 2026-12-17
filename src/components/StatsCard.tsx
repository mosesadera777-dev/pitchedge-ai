import type { ReactNode } from "react";
import { Skeleton } from "./ui/Skeleton";

interface StatsCardProps {
  title: string;
  value: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  accent?: "emerald" | "sky" | "amber" | "rose" | "slate";
  loading?: boolean;
}

const ACCENTS = {
  emerald: "text-emerald-300 bg-emerald-500/10",
  sky: "text-sky-300 bg-sky-500/10",
  amber: "text-amber-300 bg-amber-500/10",
  rose: "text-rose-300 bg-rose-500/10",
  slate: "text-slate-300 bg-slate-500/10",
};

export default function StatsCard({ title, value, description, icon, accent = "emerald", loading }: StatsCardProps) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 sm:p-5">
      <div className="flex items-center justify-between text-xs font-medium text-slate-400">
        <span>{title}</span>
        {icon && (
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${ACCENTS[accent]}`}>{icon}</span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-3 h-7 w-16" />
      ) : (
        <div className="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums">{value}</div>
      )}
      {description && <p className="mt-1 text-[11px] text-slate-500">{description}</p>}
    </div>
  );
}
