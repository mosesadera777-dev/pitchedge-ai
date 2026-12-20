import type { Instrumentation } from "next";

/**
 * Error reporting (Sentry, only when SENTRY_DSN is set). Unhandled request errors come
 * through `onRequestError`; errors the app catches and logs with `console.error("[area] …", err)`
 * are forwarded too, so a degraded upstream shows up even though visitors get a clean
 * fallback. Nothing here changes what the visitor sees.
 */
export async function register() {
  if (!process.env.SENTRY_DSN || process.env.NEXT_RUNTIME === "edge") return;
  const { captureError } = await import("./src/lib/sentry");
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    const err = args.find((a) => a instanceof Error);
    if (!err) return;
    const tag = typeof args[0] === "string" && args[0].startsWith("[") ? args[0].match(/^\[[^\]]{1,40}\]/)?.[0] : undefined;
    try {
      captureError(err, { source: "console", tag });
    } catch {
      // never let reporting break logging
    }
  };
}

export const onRequestError: Instrumentation.onRequestError = async (err, request) => {
  if (!process.env.SENTRY_DSN) return;
  const { sendToSentry } = await import("./src/lib/sentry");
  await sendToSentry(err, { source: "request", path: request.path, method: request.method });
};
