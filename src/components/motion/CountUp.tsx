"use client";

import { useRef } from "react";
import { gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";

/** A number that counts up to `value` the first time it scrolls into view. */
export default function CountUp({ value, decimals = 0, suffix = "", className }: { value: number; decimals?: number; suffix?: string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const format = (n: number) => `${n.toFixed(decimals)}${suffix}`;

  useGSAP(
    () => {
      if (!el.current || prefersReducedMotion() || !Number.isFinite(value)) return;
      const state = { n: 0 };
      gsap.to(state, {
        n: value,
        duration: 1.1,
        ease: "power2.out",
        scrollTrigger: { trigger: el.current, start: "top 95%", once: true },
        onUpdate: () => {
          if (el.current) el.current.textContent = format(state.n);
        },
      });
      el.current.textContent = format(0);
    },
    { dependencies: [value], revertOnUpdate: true }
  );

  // Server and no-JS render the final value; the tween starts from 0 after hydration.
  return (
    <span key={value} ref={el} className={className}>
      {format(value)}
    </span>
  );
}
