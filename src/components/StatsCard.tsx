import type { ReactNode } from "react";
import { Skeleton } from "./ui/Skeleton";

interface StatsCardProps {
  title: string;
  value: ReactNode;
  description?: ReactNode;
  loading?: boolean;
}

export default function StatsCard({ title, value, description, loading }: StatsCardProps) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-3.5">
      <div className="text-xs text-slate-400">{title}</div>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-16" />
      ) : (
        <div className="mt-1 text-2xl font-semibold tracking-tight text-white tabular-nums">{value}</div>
      )}
      {description && <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{description}</p>}
    </div>
  );
}
