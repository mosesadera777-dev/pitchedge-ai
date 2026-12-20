"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ChartColumn, History, LayoutDashboard, Settings, Table2, Ticket, Trophy, Users, X } from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Fixtures", icon: LayoutDashboard },
  { href: "/standings", label: "Standings", icon: Table2 },
  { href: "/analytics", label: "Analytics", icon: ChartColumn },
  { href: "/players", label: "Player props", icon: Users },
  { href: "/betslips", label: "Betslips", icon: Ticket },
  { href: "/jackpots", label: "Jackpots", icon: Trophy },
  { href: "/history", label: "Track record", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function pageTitle(pathname: string): string {
  const extra: Record<string, string> = {
    "/login": "Sign in",
    "/methodology": "Methodology",
    "/privacy": "Privacy Policy",
    "/terms": "Terms of Use",
  };
  if (extra[pathname]) return extra[pathname];
  return NAV_ITEMS.find((n) => n.href === pathname)?.label ?? "PitchEdge";
}

/** A plain pitch outline: halfway line and centre circle. */
function BrandMark() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden className="shrink-0 text-emerald-400">
      <rect x="1.5" y="5.5" width="27" height="19" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <line x1="15" y1="5.5" x2="15" y2="24.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="15" cy="15" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export default function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseMobile();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      <div
        aria-hidden
        onClick={onCloseMobile}
        className={`fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden ${
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />

      <aside
        aria-label="Main navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-800/80 bg-slate-950 px-4 py-5 transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-2 pb-6">
          <Link href="/" onClick={onCloseMobile} className="flex items-center gap-3">
            <BrandMark />
            <div className="leading-tight">
              <div className="text-[15px] font-semibold tracking-tight text-white">PitchEdge</div>
              <div className="text-[11px] text-slate-500">Football probabilities</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                onClick={onCloseMobile}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? "bg-slate-800/70 text-white"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                }`}
              >
                <Icon size={16} className={active ? "text-emerald-400" : undefined} />
                {label}
              </Link>
            );
          })}
        </nav>

        <p className="px-2 text-[10px] leading-relaxed text-slate-500">
          Statistical estimates only. Not betting advice.
        </p>
      </aside>
    </>
  );
}
