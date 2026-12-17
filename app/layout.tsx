import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { headers } from "next/headers";
import AppShell from "@/src/components/AppShell";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "PitchEdge AI · Football analytics", template: "%s · PitchEdge AI" },
  description:
    "Football match probabilities, confidence scores and key factors from a transparent statistical model — with a verifiable track record.",
  applicationName: "PitchEdge AI",
  manifest: "/manifest.json",
  openGraph: {
    title: "PitchEdge AI",
    description: "Transparent football match probabilities and model track record.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading request headers opts every page into dynamic rendering, which the per-request
  // CSP nonce set in proxy.ts requires (static HTML can't carry a fresh nonce).
  await headers();
  return (
    <html lang="en" className={`dark ${inter.variable}`}>
      <body className="min-h-screen bg-slate-950 font-sans text-slate-100 antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
