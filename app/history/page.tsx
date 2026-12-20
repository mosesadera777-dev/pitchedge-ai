import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import HistoryLedger from "@/src/components/HistoryLedger";

export const metadata: Metadata = pageMetadata({
  title: "Track record",
  description:
    "Every tracked PitchEdge pick with its settled result, hit rate and units.",
  path: "/history",
});

export default function Page() {
  return <HistoryLedger />;
}
