/**
 * Cache headers for public JSON endpoints.
 *
 * Browsers always revalidate (SWR already caches in memory on the client), while
 * shared caches/CDNs may serve a response for `sMaxAge` seconds and then stale for
 * `swr` seconds while refreshing in the background. The stale-while-revalidate policy
 * lives in CDN-Cache-Control so browsers don't apply it too.
 */
export function cdnCacheHeaders(sMaxAge: number, swr: number): Record<string, string> {
  return {
    "Cache-Control": `public, max-age=0, s-maxage=${sMaxAge}`,
    "CDN-Cache-Control": `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swr}`,
  };
}
