import type { Metadata } from "next";
import JackpotsView from "@/src/components/JackpotsView";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Jackpot analyzer",
  description:
    "Analyze any 13–17 match football jackpot: one data-driven 1, X or 2 pick per match with probabilities, confidence and key reasons — lower leagues included.",
  path: "/jackpots",
});

export default function Page() {
  return <JackpotsView />;
}
