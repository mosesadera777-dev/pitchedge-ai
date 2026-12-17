import type { MetadataRoute } from "next";
import { getSiteUrl, PUBLIC_ROUTES } from "@/src/lib/site";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = await getSiteUrl();
  const lastModified = new Date();
  return PUBLIC_ROUTES.map((r) => ({
    url: r.path === "/" ? siteUrl : `${siteUrl}${r.path}`,
    lastModified,
    changeFrequency: r.changeFrequency,
    priority: r.priority,
  }));
}
