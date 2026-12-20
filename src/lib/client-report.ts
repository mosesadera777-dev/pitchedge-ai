/** Sends a browser error to /api/client-error (relayed to Sentry when configured). Best-effort. */
export function reportClientError(error: Error & { digest?: string }): void {
  try {
    void fetch("/api/client-error", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        name: error.name,
        message: String(error.message || "Unknown error").slice(0, 1000),
        stack: error.stack?.slice(0, 6000),
        path: window.location.pathname,
        ...(error.digest ? { digest: error.digest } : {}),
      }),
    }).catch(() => {});
  } catch {
    // never throw from an error handler
  }
}
