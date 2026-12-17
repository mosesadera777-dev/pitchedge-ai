import type { Metadata } from "next";
import BetslipsView from "@/src/components/BetslipsView";
import { pageMetadata } from "@/src/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Daily & weekly betslips",
  description:
    "A model-curated Daily Top-5 slip and a conservative Safe Weekly slip with per-leg probabilities, fair odds, confidence and risk-variance metrics.",
  path: "/betslips",
});

export default function Page() {
  return <BetslipsView />;
}
