import Link from "next/link";

/** Responsible-gambling note for slip and jackpot pages. */
export default function ResponsibleBanner({ subject }: { subject: string }) {
  return (
    <aside
      aria-label="Responsible gambling notice"
      className="border-l-2 border-amber-500/60 py-1 pl-3 text-xs leading-relaxed text-slate-400"
    >
      <p>
        {subject} are statistical estimates, not betting advice, and no outcome is guaranteed. Accumulators and
        jackpots lose far more often than they win.{" "}
        <span className="text-slate-300">18+ only.</span> Never stake more than you can afford to lose. Free, confidential
        help: begambleaware.org, ncpgambling.org. See the{" "}
        <Link href="/methodology" className="underline underline-offset-2 hover:text-white">methodology</Link> and{" "}
        <Link href="/terms" className="underline underline-offset-2 hover:text-white">terms</Link>.
      </p>
    </aside>
  );
}
