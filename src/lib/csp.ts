/**
 * Content-Security-Policy for HTML pages. Scripts are locked to a per-request nonce
 * ('strict-dynamic' lets Next's nonce'd bootstrap load its own chunks). Styles allow
 * 'unsafe-inline' because React style attributes (e.g. probability bar widths) and
 * chart libraries need it; style injection cannot execute script.
 */
export interface CspOptions {
  dev?: boolean;
  https?: boolean;
  /** Cloudflare Turnstile widget (script + iframe from challenges.cloudflare.com). */
  turnstile?: boolean;
  /** Cloudflare Web Analytics beacon (script from static.cloudflareinsights.com, reports to cloudflareinsights.com). */
  webAnalytics?: boolean;
}

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const CF_BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

export function buildCsp(nonce: string, options: CspOptions = {}): string {
  const { dev = false, https = true, turnstile = false, webAnalytics = false } = options;
  // Host sources are a fallback for browsers without 'strict-dynamic' (which ignores them).
  const extraScripts = [...(turnstile ? [TURNSTILE_ORIGIN] : []), ...(webAnalytics ? ["https://static.cloudflareinsights.com"] : [])];
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...extraScripts, ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://crests.football-data.org"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(webAnalytics ? ["https://cloudflareinsights.com"] : []), ...(dev ? ["ws:", "wss:"] : [])],
    ...(turnstile ? { "frame-src": [TURNSTILE_ORIGIN] } : {}),
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  if (https && !dev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/** Policy for JSON API responses, which never need to load anything. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
