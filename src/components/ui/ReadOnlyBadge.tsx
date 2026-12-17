import Link from "next/link";
import { Eye, Lock } from "lucide-react";

/**
 * Shown to public visitors wherever an action needs the site operator to sign in, so
 * read-only access is explicit instead of surfacing as an error.
 */
export default function ReadOnlyBadge({ next, action = "make changes" }: { next?: string; action?: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800/80 px-2 py-0.5 font-medium text-slate-300 ring-1 ring-inset ring-slate-700">
        <Eye size={11} aria-hidden /> Read-only
      </span>
      <span className="inline-flex items-center gap-1">
        <Lock size={11} aria-hidden />
        <Link href={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="text-emerald-300 hover:underline">
          Admin sign-in
        </Link>{" "}
        required to {action}.
      </span>
    </span>
  );
}
