import type { ReactNode } from "react";
import Link from "next/link";

export const LEGAL_LAST_UPDATED = "17 December 2026";

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <div className="space-y-2 text-[13px] leading-relaxed text-slate-300 [&_a]:text-emerald-300 [&_a]:underline-offset-2 hover:[&_a]:underline [&_li]:ml-4 [&_li]:list-disc [&_strong]:text-slate-100">
        {children}
      </div>
    </section>
  );
}

export default function LegalPage({ title, intro, children }: { title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl space-y-6 rounded-2xl border border-slate-800/80 bg-slate-900/40 p-5 sm:p-8">
      <header className="space-y-2 border-b border-slate-800/80 pb-5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">PitchEdge AI</p>
        <h2 className="text-xl font-semibold tracking-tight text-white">{title}</h2>
        <p className="text-[13px] leading-relaxed text-slate-400">{intro}</p>
        <p className="text-[11px] text-slate-500">Last updated {LEGAL_LAST_UPDATED}</p>
      </header>
      {children}
      <nav className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-800/80 pt-5 text-xs text-slate-400" aria-label="Legal">
        <Link href="/methodology" className="hover:text-white">Methodology</Link>
        <Link href="/privacy" className="hover:text-white">Privacy Policy</Link>
        <Link href="/terms" className="hover:text-white">Terms of Use</Link>
        <Link href="/" className="hover:text-white">Back to fixtures</Link>
      </nav>
    </article>
  );
}
