"use client";

import { useRef } from "react";
import { gsap, prefersReducedMotion, useGSAP } from "../../lib/motion";

/**
 * Pointer-driven 3D tilt with a spring-like follow (gsap.quickTo), plus --mx/--my CSS
 * variables for a cursor spotlight. Only for fine pointers (mouse, trackpad) and never
 * with reduced motion; listeners are removed by the GSAP context on unmount.
 */
export function useTilt<T extends HTMLElement>(max = 5) {
  const ref = useRef<T>(null);
  useGSAP(
    () => {
      const el = ref.current;
      if (!el || prefersReducedMotion() || !window.matchMedia("(pointer: fine)").matches) return;
      gsap.set(el, { transformPerspective: 900, transformStyle: "preserve-3d" });
      const rx = gsap.quickTo(el, "rotationX", { duration: 0.6, ease: "power3.out" });
      const ry = gsap.quickTo(el, "rotationY", { duration: 0.6, ease: "power3.out" });
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        ry((x - 0.5) * max * 2);
        rx(-(y - 0.5) * max * 2);
        el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
        el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      };
      const leave = () => {
        rx(0);
        ry(0);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerleave", leave);
      return () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerleave", leave);
      };
    },
    { scope: ref }
  );
  return ref;
}
