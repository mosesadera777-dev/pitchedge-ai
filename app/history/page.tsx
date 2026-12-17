import type { Metadata } from "next";
import HistoryLedger from "@/src/components/HistoryLedger";

export const metadata: Metadata = { title: "Track record" };

export default function Page() {
  return <HistoryLedger />;
}
