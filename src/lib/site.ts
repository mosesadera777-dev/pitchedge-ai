import type { Metadata } from "next";

export const SITE_NAME = "PitchEdge";
export const SITE_TAGLINE = "Football analytics";
export const SITE_DESCRIPTION =
  "Transparent football match probabilities, player prop projections and a verifiable model track record for Europe's top five leagues.";
export const OG_IMAGE = { url: "/og.png", width: 1200, height: 630, alt: "PitchEdge: football probabilities and a public track record" };

/** Public, indexable routes (used for the sitemap). */
export const PUBLIC_ROUTES: Array<{ path: string; changeFrequency: "hourly" | "daily" | "weekly" | "monthly"; priority: number }> = [
  { path: "/", changeFrequency: "hourly", priority: 1 },
  { path: "/players", changeFrequency: "hourly", priority: 0.9 },
  { path: "/betslips", changeFrequency: "daily", priority: 0.9 },
  { path: "/jackpots", changeFrequency: "weekly", priority: 0.8 },
  { path: "/standings", changeFrequency: "daily", priority: 0.8 },
  { path: "/analytics", changeFrequency: "daily", priority: 0.7 },
  { path: "/history", changeFrequency: "daily", priority: 0.7 },
  { path: "/methodology", changeFrequency: "monthly", priority: 0.5 },
  { path: "/privacy", changeFrequency: "monthly", priority: 0.2 },
  { path: "/terms", changeFrequency: "monthly", priority: 0.2 },
];

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::\d{1,5})?$/i;

/** Validates an absolute http(s) origin (optionally with a base path) and strips the trailing slash. */
export function normalizeSiteUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/**
 * Canonical site URL. Prefer the SITE_URL env var in production so canonical links and
 * social cards never depend on request headers; otherwise derive it from the Host header
 * (validated) so previews and local runs still produce sensible absolute URLs.
 */
export function resolveSiteUrl(env: string | undefined, host: string | null, proto: string | null): string {
  const configured = normalizeSiteUrl(env);
  if (configured) return configured;
  const h = host?.trim().toLowerCase() ?? "";
  if (h && HOST_RE.test(h)) {
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
    const scheme = proto === "http" || (local && proto !== "https") ? "http" : "https";
    return `${scheme}://${h}`;
  }
  return "http://localhost:3000";
}

/** The site URL for a route handler, from SITE_URL or the request's own host. */
export function siteUrlFromRequest(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? url.protocol.replace(":", "");
  return resolveSiteUrl(process.env.SITE_URL, request.headers.get("host") ?? url.host, proto);
}

export async function getSiteUrl(): Promise<string> {
  const { headers } = await import("next/headers");
  const h = await headers();
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? null;
  return resolveSiteUrl(process.env.SITE_URL, h.get("host"), proto);
}

/** Complete per-page metadata: title, description, canonical URL, OpenGraph and Twitter card. */
export function pageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  const fullTitle = `${title} · ${SITE_NAME}`;
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_GB",
      title: fullTitle,
      description,
      url: path,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [OG_IMAGE.url] },
  };
}

/** Cloudflare Web Analytics beacon token (public, cookieless), validated so it can be embedded safely. */
export function webAnalyticsToken(): string | null {
  const t = process.env.CF_WEB_ANALYTICS_TOKEN?.trim();
  return t && /^[0-9a-f]{32}$/i.test(t) ? t : null;
}
