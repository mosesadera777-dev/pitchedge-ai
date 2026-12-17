"use client";

import { Bell, Search, Menu } from "lucide-react";

interface HeaderProps {
  activePage: string;
  demoMode: boolean;
  onToggleDemo: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  bankroll: number;
  onBankrollChange: (val: number) => void;
  onOpenMobileMenu: () => void;
}

export default function Header({
  activePage,
  demoMode,
  onToggleDemo,
  searchQuery,
  onSearchChange,
  bankroll,
  onBankrollChange,
  onOpenMobileMenu,
}: HeaderProps) {
  const unitValue = (bankroll / 100).toFixed(2);

  return (
    <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 sm:px-6 py-3.5">
        {/* Left: Mobile Menu Button + Page Title */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="lg:hidden rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-300 hover:text-white"
            aria-label="Open menu"
          >
            <Menu size={20} />
          </button>
          <div>
            <h1 className="text-lg sm:text-xl font-black tracking-tight text-white">
              {activePage}
            </h1>
            <p className="hidden sm:block text-[11px] text-slate-400">
              Global Football Probability & Staking Engine
            </p>
          </div>
        </div>

        {/* Center: Live Search Bar */}
        <div className="order-3 w-full md:order-2 md:w-72 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs">
          <Search size={16} className="text-slate-500 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search teams, leagues, matches..."
            className="w-full bg-transparent text-white placeholder-slate-500 focus:outline-none"
          />
        </div>

        {/* Right: Bankroll, Demo Toggle, Bell & Avatar */}
        <div className="order-2 md:order-3 flex items-center gap-2.5">
          {/* Bankroll Box */}
          <div className="hidden sm:flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs">
            <span className="text-slate-400">$</span>
            <input
              type="number"
              value={bankroll}
              onChange={(e) => onBankrollChange(Math.max(0, Number(e.target.value)))}
              className="w-14 bg-transparent font-bold text-white focus:outline-none"
            />
            <span className="text-emerald-400 font-semibold">(1u=${unitValue})</span>
          </div>

          {/* Demo Mode Toggle */}
          <button
            type="button"
            onClick={onToggleDemo}
            aria-pressed={demoMode}
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition ${
              demoMode
                ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                demoMode ? "bg-amber-400" : "bg-emerald-400 animate-pulse"
              }`}
            />
            {demoMode ? "Demo ON" : "Live API"}
          </button>

          {/* Notifications Icon */}
          <button
            type="button"
            aria-label="Notifications"
            className="hidden sm:flex rounded-xl border border-slate-800 bg-slate-950 p-2 text-slate-400 hover:text-white transition"
          >
            <Bell size={17} />
          </button>

          {/* Avatar */}
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-500/40 text-xs font-black text-emerald-400">
            PE
          </div>
        </div>
      </div>
    </header>
  );
}
