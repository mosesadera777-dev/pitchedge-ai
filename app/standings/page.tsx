import type { Metadata } from "next";
import StandingsTable from "@/src/components/StandingsTable";

export const metadata: Metadata = { title: "Standings" };

export default function Page() {
  return <StandingsTable />;
}
