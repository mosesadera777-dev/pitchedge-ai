import { ReactNode } from "react";
interface StatsCardProps {
  title: string;
  value: string;
  description: string;
  icon: ReactNode;
}

export default function StatsCard({
  title,
  value,
  description,
  icon,
}: StatsCardProps) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-md transition hover:border-slate-700">
      <div className="flex items-center justify-between text-xs font-medium text-slate-400">
        <span>{title}</span>
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
          {icon}
        </div>
      </div>

      <h2 className="mt-3 text-2xl font-black tracking-tight text-white">{value}</h2>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}
