import type { FormResult } from "../types/football";

const STYLE: Record<FormResult, string> = {
  W: "bg-emerald-500/20 text-emerald-300",
  D: "bg-slate-500/25 text-slate-300",
  L: "bg-rose-500/20 text-rose-300",
};

export default function FormBadges({ form }: { form: FormResult[] }) {
  if (form.length === 0) return <span className="text-[11px] text-slate-500">—</span>;
  return (
    <span className="inline-flex gap-0.5" aria-label={`Recent form ${form.join(" ")}`}>
      {form.map((r, i) => (
        <span key={i} className={`flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold ${STYLE[r]}`}>
          {r}
        </span>
      ))}
    </span>
  );
}
