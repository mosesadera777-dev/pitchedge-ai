import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { headers } from "next/headers";
import AppShell from "@/src/components/AppShell";
import { CF_BEACON_SRC } from "@/src/lib/csp";
import { getSiteUrl, OG_IMAGE, SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, webAnalyticsToken } from "@/src/lib/site";
import "./globals.css";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-plex" });

export async function generateMetadata(): Promise<Metadata> {
  const siteUrl = await getSiteUrl();
  const title = `${SITE_NAME} · ${SITE_TAGLINE}`;
  return {
    metadataBase: new URL(`${siteUrl}/`),
    title: { default: title, template: `%s · ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    manifest: "/manifest.json",
    keywords: ["football predictions", "match probabilities", "player props", "football analytics", "Premier League", "La Liga", "Bundesliga", "Serie A", "Ligue 1"],
    robots: { index: true, follow: true },
    formatDetection: { telephone: false, email: false, address: false },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_GB",
      title,
      description: SITE_DESCRIPTION,
      url: "/",
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description: SITE_DESCRIPTION, images: [OG_IMAGE.url] },
  };
}

export const viewport: Viewport = {
  themeColor: "#0e0e0d",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading request headers opts every page into dynamic rendering, which the per-request
  // CSP nonce set in proxy.ts requires (static HTML can't carry a fresh nonce).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  // Optional, cookieless Cloudflare Web Analytics (page views only; no personal data).
  const beaconToken = webAnalyticsToken();
  return (
    <html lang="en" className={`dark ${plex.variable}`}>
      <body className="min-h-screen bg-slate-950 font-sans text-slate-100 antialiased">
        <AppShell>{children}</AppShell>
        {beaconToken ? (
          <script defer src={CF_BEACON_SRC} data-cf-beacon={JSON.stringify({ token: beaconToken })} nonce={nonce} />
        ) : null}
      </body>
    </html>
  );
}
