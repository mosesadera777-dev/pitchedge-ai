import type { Metadata } from "next";
import PlayersView from "@/src/components/PlayersView";

export const metadata: Metadata = { title: "Player props" };

export default function Page() {
  return <PlayersView />;
}
