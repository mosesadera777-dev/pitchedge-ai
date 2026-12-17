import type { Metadata } from "next";
import JackpotsView from "@/src/components/JackpotsView";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Jackpot analyzer",
  description:
    "Analyze any 13–17 match football jackpot: anchor picks, draw and upset warnings, optimal double-chance covers and win-probability for the whole ticket.",
  path: "/jackpots",
});

export default function Page() {
  return <JackpotsView />;
}
