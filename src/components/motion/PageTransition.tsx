"use client";

import { useRef, type ReactNode } from "react";
import { gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";

/** Every route change: the new page settles in with a short rise and fade. */
export default function PageTransition({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (!el.current || prefersReducedMotion()) return;
      gsap.fromTo(el.current, { autoAlpha: 0, y: 10 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: "power3.out", clearProps: "all" });
    },
    { scope: el }
  );
  return <div ref={el}>{children}</div>;
}
