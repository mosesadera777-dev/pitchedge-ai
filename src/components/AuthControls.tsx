"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { LogIn, LogOut, ShieldCheck } from "lucide-react";
import { fetchJson, useSession } from "../hooks/use-api";

export default function AuthControls() {
  const { authenticated, isLoading, mutate } = useSession();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  if (isLoading) return null;

  if (!authenticated) {
    if (pathname === "/login") return null;
    return (
      <Link
        href={`/login?next=${encodeURIComponent(pathname)}`}
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 px-3 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white"
      >
        <LogIn size={13} /> Sign in
      </Link>
    );
  }

  const signOut = async () => {
    setSigningOut(true);
    try {
      await fetchJson("/api/auth/logout", { method: "POST" });
    } finally {
      await mutate();
      setSigningOut(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <span className="hidden items-center gap-1 text-xs font-medium text-emerald-300 sm:inline-flex">
        <ShieldCheck size={13} /> Admin
      </span>
      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-800 px-3 py-1 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white disabled:opacity-60"
      >
        <LogOut size={13} /> {signingOut ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}
