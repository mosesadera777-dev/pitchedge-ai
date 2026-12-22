"use client";

/**
 * The hero's WebGL layer: a grid of points shaped like a probability surface that
 * breathes slowly and lifts toward the cursor. Loaded on demand (three.js is ~130 kB
 * gzipped), rendered at a capped pixel ratio, paused when off screen or in a hidden tab,
 * and disposed on unmount. Callers skip it for reduced motion and when WebGL is missing.
 */
import { useEffect, useRef } from "react";

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uScroll;
  attribute float aSeed;
  varying float vLift;
  void main() {
    vec3 p = position;
    float wave = sin(p.x * 0.55 + uTime * 0.6) * 0.32 + cos(p.z * 0.7 - uTime * 0.45) * 0.24;
    float d = distance(p.xz, uPointer * vec2(9.0, 4.5));
    float lift = exp(-d * d * 0.09) * 1.25;
    p.y += wave + lift - uScroll * 1.4;
    vLift = clamp(lift * 0.8 + (wave + 0.56) * 0.35, 0.0, 1.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (1.6 + aSeed * 1.4 + lift * 2.2) * (9.0 / -mv.z);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uHot;
  varying float vLift;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    float alpha = smoothstep(0.5, 0.1, r) * (0.28 + vLift * 0.72);
    gl_FragColor = vec4(mix(uBase, uHot, vLift), alpha);
  }
`;

export default function FieldCanvas({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    void import("three").then((THREE) => {
      if (disposed || !el) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
      } catch {
        return; // no WebGL: the CSS backdrop stays
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity .9s ease";
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      camera.position.set(0, 5.2, 11);
      camera.lookAt(0, 0, 0);

      const small = el.clientWidth < 640;
      const cols = small ? 64 : 120;
      const rows = small ? 26 : 44;
      const positions = new Float32Array(cols * rows * 3);
      const seeds = new Float32Array(cols * rows);
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const k = i * rows + j;
          positions[k * 3] = (i / (cols - 1) - 0.5) * 22;
          positions[k * 3 + 1] = 0;
          positions[k * 3 + 2] = (j / (rows - 1) - 0.5) * 10;
          seeds[k] = Math.random();
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
      const uniforms = {
        uTime: { value: 0 },
        uPointer: { value: new THREE.Vector2(0.25, -0.1) },
        uScroll: { value: 0 },
        uBase: { value: new THREE.Color("#3f3f3b") },
        uHot: { value: new THREE.Color("#55ad82") },
      };
      const material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, transparent: true, depthWrite: false });
      const points = new THREE.Points(geometry, material);
      points.rotation.x = -0.08;
      scene.add(points);

      const resize = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      // Pointer target eases toward the cursor; the surface follows it, never snaps.
      const target = new THREE.Vector2(0.25, -0.1);
      const onPointer = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        target.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
      };
      const onScroll = () => {
        const r = el.getBoundingClientRect();
        uniforms.uScroll.value = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
      };
      window.addEventListener("pointermove", onPointer, { passive: true });
      window.addEventListener("scroll", onScroll, { passive: true });

      let visible = true;
      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) loop();
      });
      io.observe(el);

      let last = performance.now();
      const delta = () => {
        const t = performance.now();
        const d = (t - last) / 1000;
        last = t;
        return d;
      };
      let frame = 0;
      let shown = false;
      function loop() {
        cancelAnimationFrame(frame);
        if (disposed || !visible || document.hidden) return;
        frame = requestAnimationFrame(loop);
        uniforms.uTime.value += Math.min(delta(), 0.05);
        uniforms.uPointer.value.lerp(target, 0.06);
        points.rotation.y = uniforms.uPointer.value.x * 0.06;
        renderer.render(scene, camera);
        if (!shown) {
          shown = true;
          renderer.domElement.style.opacity = "1";
        }
      }
      const onVisibility = () => {
        delta();
        loop();
      };
      document.addEventListener("visibilitychange", onVisibility);
      loop();

      cleanup = () => {
        cancelAnimationFrame(frame);
        io.disconnect();
        ro.disconnect();
        window.removeEventListener("pointermove", onPointer);
        window.removeEventListener("scroll", onScroll);
        document.removeEventListener("visibilitychange", onVisibility);
        geometry.dispose();
        material.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div ref={host} className={className} aria-hidden />;
}
