import type { Metadata } from "next";
import JackpotsView from "@/src/components/JackpotsView";
import { pageMetadata } from "@/src/lib/site";
import { turnstileSiteKey } from "@/src/lib/turnstile";

export const metadata: Metadata = pageMetadata({
  title: "Jackpot analyzer",
  description:
    "Analyse a 13 to 17 match football jackpot: one 1, X or 2 pick per match with probabilities, confidence and the main reason, lower leagues included.",
  path: "/jackpots",
});

export default function Page() {
  // Read per request (pages are dynamic), so the key can be set as a Worker variable.
  return <JackpotsView turnstileSiteKey={turnstileSiteKey()} />;
}
