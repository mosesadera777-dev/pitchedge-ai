import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import SettingsView from "@/src/components/SettingsView";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Settings",
    description: "Data sources, service status and display preferences for PitchEdge AI.",
    path: "/settings",
  }),
  // Per-browser preferences: useful to visitors, not to search results.
  robots: { index: false, follow: true },
};

export default function Page() {
  return <SettingsView />;
}
