import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import Dashboard from "@/src/components/Dashboard";

export const metadata: Metadata = pageMetadata({
  title: "Fixtures & match predictions",
  description:
    "Win, draw and loss probabilities, confidence scores and key factors for upcoming Premier League, La Liga, Bundesliga, Serie A and Ligue 1 fixtures.",
  path: "/",
});

export default function FixturesPage() {
  return <Dashboard />;
}
