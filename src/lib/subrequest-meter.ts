import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Counts outgoing fetches (Cloudflare "subrequests") made inside {@link metered}, by
 * destination category only: never a URL, host or header. Used to explain a run that
 * hits the Workers per-invocation subrequest limit.
 */
const store = new AsyncLocalStorage<Map<string, number>>();
let installedOn: typeof fetch | null = null;

function category(input: RequestInfo | URL): string {
  let host = "";
  try {
    host = new URL(input instanceof Request ? input.url : String(input)).hostname;
  } catch {
    return "other";
  }
  if (host.endsWith(".neon.tech") || host.includes("neon")) return "database";
  if (host === "api.telegram.org") return "telegram";
  if (host.endsWith("football-data.org")) return "football-data";
  return "other";
}

function install() {
  if (installedOn && globalThis.fetch === installedOn) return;
  const original = globalThis.fetch;
  const wrapped = ((input: RequestInfo | URL, init?: RequestInit) => {
    const counts = store.getStore();
    if (counts) {
      const k = category(input);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return original(input, init);
  }) as typeof fetch;
  globalThis.fetch = wrapped;
  installedOn = wrapped;
}

export interface Meter {
  /** e.g. "3 subrequests: database 2, telegram 1". */
  describe(): string;
  total(): number;
}

export function metered<T>(fn: (meter: Meter) => Promise<T>): Promise<T> {
  install();
  const counts = new Map<string, number>();
  const meter: Meter = {
    total: () => [...counts.values()].reduce((a, b) => a + b, 0),
    describe: () => {
      const n = meter.total();
      const parts = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k} ${v}`);
      return `${n} subrequest${n === 1 ? "" : "s"}${parts.length ? `: ${parts.join(", ")}` : ""}`;
    },
  };
  return store.run(counts, () => fn(meter));
}
