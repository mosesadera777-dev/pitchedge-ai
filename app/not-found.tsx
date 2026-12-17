import Link from "next/link";
import { EmptyState } from "@/src/components/ui/States";

export default function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      description="The page you're looking for doesn't exist."
      action={
        <Link href="/" className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
          Back to fixtures
        </Link>
      }
    />
  );
}
