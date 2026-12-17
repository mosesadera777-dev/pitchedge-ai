import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import AnalyticsView from "@/src/components/AnalyticsView";

export const metadata: Metadata = pageMetadata({
  title: "Analytics",
  description:
    "Model calibration, confidence distribution and tier breakdowns for upcoming football fixtures.",
  path: "/analytics",
});

export default function Page() {
  return <AnalyticsView />;
}
