"use client";

import { useRef, type ReactNode } from "react";
import { SplitText, gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";

/** A heading whose words rise in from a mask on mount (GSAP SplitText). */
export default function SplitHeading({ children, className, as: Tag = "h2" }: { children: ReactNode; className?: string; as?: "h1" | "h2" | "p" }) {
  const el = useRef<HTMLHeadingElement>(null);

  useGSAP(
    () => {
      if (!el.current || prefersReducedMotion()) return;
      const split = SplitText.create(el.current, { type: "words", mask: "words", aria: "auto" });
      gsap.from(split.words, { yPercent: 110, duration: 0.8, ease: "expo.out", stagger: 0.045 });
      return () => split.revert();
    },
    { scope: el }
  );

  return (
    <Tag ref={el} className={className}>
      {children}
    </Tag>
  );
}
