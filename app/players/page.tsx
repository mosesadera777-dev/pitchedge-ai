import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import PlayersView from "@/src/components/PlayersView";

export const metadata: Metadata = pageMetadata({
  title: "Player props",
  description:
    "Anytime goalscorer, shots on target, assist and card projections for players in upcoming top-flight fixtures.",
  path: "/players",
});

export default function Page() {
  return <PlayersView />;
}
