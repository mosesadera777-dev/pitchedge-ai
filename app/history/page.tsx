import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import TrackRecordView from "@/src/components/TrackRecordView";

export const metadata: Metadata = pageMetadata({
  title: "Track record",
  description:
    "Every PitchEdge forecast saved before kickoff and graded from the official result, compared with a naive baseline and ClubElo, plus the record of every published slip.",
  path: "/history",
});

export default function Page() {
  return <TrackRecordView />;
}
