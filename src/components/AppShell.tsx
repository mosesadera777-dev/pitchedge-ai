"use client";

import { useCallback, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import Sidebar, { pageTitle } from "./Sidebar";
import AuthControls from "./AuthControls";
import DataStatus from "./DataStatus";
import { DisclaimerFooter } from "./ui/Disclaimer";

export default function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen">
      <Sidebar mobileOpen={mobileOpen} onCloseMobile={closeMobile} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-lg p-2 text-slate-300 hover:bg-slate-800 lg:hidden"
                aria-label="Open menu"
                aria-expanded={mobileOpen}
              >
                <Menu size={19} />
              </button>
              <h1 className="truncate text-base font-semibold tracking-tight text-white">{pageTitle(pathname)}</h1>
            </div>
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
              <DataStatus />
              <AuthControls />
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {children}
          <DisclaimerFooter />
        </main>
      </div>
    </div>
  );
}
