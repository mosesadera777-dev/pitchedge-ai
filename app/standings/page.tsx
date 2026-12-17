import type { Metadata } from "next";
import { pageMetadata } from "@/src/lib/site";
import StandingsTable from "@/src/components/StandingsTable";

export const metadata: Metadata = pageMetadata({
  title: "Standings",
  description:
    "Live league tables with points per game, goal difference and recent form for Europe’s top five leagues.",
  path: "/standings",
});

export default function Page() {
  return <StandingsTable />;
}
