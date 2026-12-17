/** Client-side formatting helpers. Only call these after mount / with fetched data. */

export function formatKickoff(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { day: "TBC", time: "" };
  return {
    day: d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }),
    time: d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }),
  };
}

/** Local calendar-day key (YYYY-MM-DD) in the viewer's timezone. */
export function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function relativeDayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const today = localDayKey(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const key = localDayKey(d);
  if (key === today) return "Today";
  if (key === localDayKey(tomorrow)) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

export function formatUnits(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}u`;
}

export function formatMoney(v: number): string {
  return v.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}
