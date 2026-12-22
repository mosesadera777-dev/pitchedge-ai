"use client";

/**
 * GSAP set-up, shared by every animated component: plugins are registered once, and
 * all motion is skipped for people who ask their OS for reduced motion.
 */
import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { useGSAP } from "@gsap/react";

let registered = false;
if (typeof window !== "undefined" && !registered) {
  gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText, Flip);
  gsap.defaults({ ease: "power3.out", duration: 0.6 });
  registered = true;
}

export const REDUCED = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(REDUCED).matches;
}

export { Flip, ScrollTrigger, SplitText, gsap, useGSAP };
