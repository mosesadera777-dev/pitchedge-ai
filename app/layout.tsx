import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PitchEdge AI | Football Intelligence",
  description:
    "Global football statistics, probability models, and staking analytics.",
  applicationName: "PitchEdge AI",
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        {children}
      </body>
    </html>
  );
}
