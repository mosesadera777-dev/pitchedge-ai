import type { ReactNode } from "react";
import PageTransition from "@/src/components/motion/PageTransition";

/** Re-mounted on every navigation (unlike layout.tsx), so each page gets its entrance. */
export default function Template({ children }: { children: ReactNode }) {
  return <PageTransition>{children}</PageTransition>;
}
