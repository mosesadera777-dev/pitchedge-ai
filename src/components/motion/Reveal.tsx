"use client";

import { useRef, type ReactNode } from "react";
import { ScrollTrigger, gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";

/**
 * Staggers its `[data-reveal]` descendants in as they scroll into view (ScrollTrigger
 * batches), and grows any `[data-bar]` probability segments inside them. Re-runs when
 * `deps` change (e.g. a new filter result). Content is fully visible without JS.
 */
export default function Reveal({ children, deps = [], className }: { children: ReactNode; deps?: unknown[]; className?: string }) {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      if (!root.current) return;
      // Reduced motion: items fade in place, bars don't grow.
      const still = prefersReducedMotion();
      const items = gsap.utils.toArray<HTMLElement>("[data-reveal]:not([data-revealed])", root.current);
      if (items.length === 0) return;
      gsap.set(items, { autoAlpha: 0, y: still ? 0 : 40, scale: still ? 1 : 0.98 });
      ScrollTrigger.batch(items, {
        start: "top 92%",
        once: true,
        onEnter: (batch) => {
          for (const el of batch) (el as HTMLElement).dataset.revealed = "";
          gsap.to(batch, { autoAlpha: 1, y: 0, scale: 1, duration: 0.9, ease: "expo.out", stagger: 0.08, overwrite: true, clearProps: "y,scale,opacity,visibility" });
          const bars = batch.flatMap((el) => gsap.utils.toArray<HTMLElement>("[data-bar]", el));
          if (bars.length && !still) gsap.from(bars, { scaleX: 0, transformOrigin: "left center", duration: 0.9, ease: "expo.out", stagger: 0.03, delay: 0.1 });
        },
      });
      ScrollTrigger.refresh();
    },
    { scope: root, dependencies: deps, revertOnUpdate: false }
  );

  return (
    <div ref={root} className={className}>
      {children}
    </div>
  );
}
