import Link from "next/link";
import { ShieldAlert } from "lucide-react";

/** Prominent responsible-analytics notice for slip and jackpot pages. */
export default function ResponsibleBanner({ subject }: { subject: string }) {
  return (
    <aside
      aria-label="Responsible analytics disclaimer"
      className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-4 py-3 text-xs leading-relaxed text-amber-100/90"
    >
      <ShieldAlert size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden />
      <div className="space-y-1">
        <p>
          <strong className="font-semibold text-amber-200">Responsible analytics.</strong> {subject} are statistical
          model outputs for information and entertainment only. They are <strong>not</strong> financial or betting
          advice and <strong>not</strong> guaranteed outcomes — accumulators and jackpots lose far more often than they
          win.
        </p>
        <p className="text-[11px] text-amber-100/70">
          <span className="font-semibold text-amber-200">18+ only.</span> Never stake more than you can afford to lose
          or chase losses. Free help: begambleaware.org · ncpgambling.org. See our{" "}
          <Link href="/methodology" className="underline underline-offset-2 hover:text-white">methodology</Link> and{" "}
          <Link href="/terms" className="underline underline-offset-2 hover:text-white">terms</Link>.
        </p>
      </div>
    </aside>
  );
}
