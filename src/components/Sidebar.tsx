"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { gsap, prefersReducedMotion, useGSAP } from "../lib/motion";
import {
  AnalyticsIcon,
  BetslipsIcon,
  BrandMark,
  FixturesIcon,
  JackpotsIcon,
  PlayersIcon,
  RecordIcon,
  SettingsIcon,
  StandingsIcon,
} from "./icons/NavIcons";

export const NAV_ITEMS = [
  { href: "/", label: "Fixtures", icon: FixturesIcon },
  { href: "/standings", label: "Standings", icon: StandingsIcon },
  { href: "/analytics", label: "Analytics", icon: AnalyticsIcon },
  { href: "/players", label: "Player props", icon: PlayersIcon },
  { href: "/betslips", label: "Betslips", icon: BetslipsIcon },
  { href: "/jackpots", label: "Jackpots", icon: JackpotsIcon },
  { href: "/history", label: "Track record", icon: RecordIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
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

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export default function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  // The active marker glides to the current page (snaps on first paint and for reduced motion).
  useGSAP(
    () => {
      const active = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
      const mark = indicator.current;
      if (!mark) return;
      if (!active) {
        gsap.to(mark, { autoAlpha: 0, duration: 0.2 });
        return;
      }
      const to = { y: active.offsetTop, height: active.offsetHeight, autoAlpha: 1 };
      if (!placed.current || prefersReducedMotion()) {
        gsap.set(mark, to);
        placed.current = true;
      } else {
        gsap.to(mark, { ...to, duration: 0.45, ease: "expo.out" });
      }
    },
    { dependencies: [pathname], scope: nav }
  );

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
            <BrandMark className="shrink-0 text-emerald-400" />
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

        <nav ref={nav} className="relative flex-1 space-y-0.5">
          <span
            ref={indicator}
            aria-hidden
            className="pointer-events-none invisible absolute left-0 right-0 top-0 rounded-lg bg-slate-800/70 shadow-[inset_2px_0_0_var(--color-emerald-400)]"
          />
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                onClick={onCloseMobile}
                aria-current={active ? "page" : undefined}
                className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 ${
                  active ? "text-white" : "text-slate-400 hover:bg-slate-900/80 hover:text-slate-100"
                }`}
              >
                <Icon
                  size={18}
                  className={`transition-transform duration-300 group-hover:-translate-y-px ${active ? "text-emerald-400" : "text-slate-500 group-hover:text-slate-300"}`}
                />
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
