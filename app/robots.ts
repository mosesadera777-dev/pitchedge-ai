import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/src/lib/site";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const siteUrl = await getSiteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/login", "/settings"] },
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
