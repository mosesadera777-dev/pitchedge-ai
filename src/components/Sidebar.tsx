"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ChartColumn, History, LayoutDashboard, Settings, Table2, Ticket, Trophy, Users, X } from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Fixtures", icon: LayoutDashboard },
  { href: "/standings", label: "Standings", icon: Table2 },
  { href: "/analytics", label: "Analytics", icon: ChartColumn },
  { href: "/players", label: "Player Props", icon: Users },
  { href: "/betslips", label: "Betslips", icon: Ticket },
  { href: "/jackpots", label: "Jackpot Analyzer", icon: Trophy },
  { href: "/history", label: "Track Record", icon: History },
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
  return NAV_ITEMS.find((n) => n.href === pathname)?.label ?? "PitchEdge AI";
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
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-base font-black text-slate-950 shadow-lg shadow-emerald-500/20">
              P
            </div>
            <div className="leading-tight">
              <div className="text-sm font-bold text-white">PitchEdge AI</div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-400/90">
                Football analytics
              </div>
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
                    ? "bg-emerald-500/10 text-emerald-300 ring-1 ring-inset ring-emerald-500/20"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-100"
                }`}
              >
                <Icon size={17} />
                {label}
              </Link>
            );
          })}
        </nav>

        <p className="px-2 text-[10px] leading-relaxed text-slate-600">
          Statistical estimates only. Not betting advice.
        </p>
      </aside>
    </>
  );
}
