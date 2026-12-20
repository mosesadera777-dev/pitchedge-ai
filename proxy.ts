import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, generateNonce } from "@/src/lib/csp";
import { webAnalyticsToken } from "@/src/lib/site";

/**
 * Generates a fresh CSP nonce for every page request. Next.js reads the nonce from the
 * request's Content-Security-Policy header and applies it to its own scripts.
 */
export function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const csp = buildCsp(nonce, {
    dev: process.env.NODE_ENV === "development",
    https: request.nextUrl.protocol === "https:",
    turnstile: Boolean(process.env.TURNSTILE_SITE_KEY?.trim() && process.env.TURNSTILE_SECRET_KEY?.trim()),
    webAnalytics: webAnalyticsToken() !== null,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: API routes get a static deny-all CSP from next.config.ts.
      source: "/((?!api|_next/static|_next/image|favicon.ico|manifest.json|robots.txt|sitemap.xml|og.png).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
