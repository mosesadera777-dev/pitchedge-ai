"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Tiny localStorage-backed preference store. Uses useSyncExternalStore so the server
 * render (and first client render) always use the default — no hydration mismatch.
 */

const listeners = new Set<() => void>();
const KEY_PREFIX = "pitchedge:";

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key?.startsWith(KEY_PREFIX) && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(KEY_PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(KEY_PREFIX + key, value);
  } catch {
    /* storage unavailable (private mode) — keep in-memory default */
  }
  listeners.forEach((l) => l());
}

function usePreference<T extends string>(key: string, fallback: T, isValid: (v: string) => v is T) {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null
  );
  const value: T = raw !== null && isValid(raw) ? raw : fallback;
  const set = useCallback((v: T) => write(key, v), [key]);
  return [value, set] as const;
}

export type DataMode = "auto" | "demo";
const isDataMode = (v: string): v is DataMode => v === "auto" || v === "demo";

export function useDataMode() {
  return usePreference<DataMode>("data-mode", "auto", isDataMode);
}

const isNumeric = (v: string): v is string => /^\d+(\.\d+)?$/.test(v);

export function useBankroll(): [number, (v: number) => void] {
  const [raw, set] = usePreference<string>("bankroll", "1000", isNumeric);
  const setNumber = useCallback(
    (v: number) => set(String(Math.max(0, Math.min(10_000_000, Math.round(v))))),
    [set]
  );
  return [Number(raw), setNumber];
}
