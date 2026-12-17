"use client";

import {
  Activity,
  LayoutDashboard,
  Trophy,
  Users,
  Radar,
  History,
  Settings,
  X,
} from "lucide-react";

const navigation = [
  { label: "Dashboard", icon: LayoutDashboard },
  { label: "Fixtures", icon: Trophy },
  { label: "Live Analytics", icon: Activity },
  { label: "Players", icon: Users },
  { label: "Tactical Radar", icon: Radar },
  { label: "Model History", icon: History },
  { label: "Settings", icon: Settings },
];

interface SidebarProps {
  activePage: string;
  onSelectPage: (label: string) => void;
  isLive: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export default function Sidebar({
  activePage,
  onSelectPage,
  isLive,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const handleSelect = (label: string) => {
    onSelectPage(label);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 flex-col justify-between border-r border-slate-800 bg-slate-900 p-5 transition-transform duration-200 lg:static lg:flex lg:translate-x-0 ${
          mobileOpen ? "flex translate-x-0" : "hidden -translate-x-full"
        }`}
      >
        <div>
          <div className="flex items-center justify-between pb-6 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 font-black text-slate-950 text-lg">
                P
              </div>
              <div>
                <h2 className="font-bold text-white leading-tight">PitchEdge AI</h2>
                <span className="text-[10px] font-semibold tracking-widest text-emerald-400">
                  FOOTBALL INTELLIGENCE
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:text-white"
              aria-label="Close menu"
            >
              <X size={20} />
            </button>
          </div>

          <div className="mt-6 mb-2 px-2 text-[11px] font-bold tracking-wider text-slate-500">
            WORKSPACE
          </div>

          <nav className="space-y-1">
            {navigation.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.label;

              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleSelect(item.label)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    isActive
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : "text-slate-400 hover:bg-slate-800/70 hover:text-white"
                  }`}
                >
                  <Icon size={18} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2.5 text-xs text-slate-400">
          <span
            className={`h-2 w-2 rounded-full ${
              isLive ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
            }`}
          />
          <span>{isLive ? "Live Free API active" : "Demo environment active"}</span>
        </div>
      </aside>
    </>
  );
}
