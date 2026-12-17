import { Info } from "lucide-react";

export const DISCLAIMER_TEXT =
  "PitchEdge AI predictions are statistical estimates generated from public league data for informational and educational purposes only. They are not guarantees of any outcome and are not financial or betting advice. Football is unpredictable — past model performance does not indicate future results.";

export function DisclaimerFooter() {
  return (
    <footer className="mt-14 border-t border-slate-800/80 pt-6 pb-4 text-[11px] leading-relaxed text-slate-500">
      <p>
        <strong className="font-semibold text-slate-400">Disclaimer.</strong> {DISCLAIMER_TEXT} If you
        choose to gamble, you must be of legal age in your jurisdiction; only stake what you can afford
        to lose. Support: <span className="text-slate-400">begambleaware.org</span> ·{" "}
        <span className="text-slate-400">ncpgambling.org</span>.
      </p>
      <p className="mt-2">Football data provided by the football-data.org API.</p>
    </footer>
  );
}

export function InlineDisclaimer({ className = "" }: { className?: string }) {
  return (
    <p className={`flex gap-2 text-[11px] leading-relaxed text-slate-500 ${className}`}>
      <Info size={13} className="mt-0.5 shrink-0" />
      <span>
        Model estimate for information only — not a guaranteed outcome or betting advice.
      </span>
    </p>
  );
}
