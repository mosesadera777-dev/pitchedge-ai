"use client";

/**
 * The hero's WebGL scene: a glowing probability surface of points and a wireframe
 * football floating above it. The surface breathes and lifts toward the cursor; the
 * ball spins slowly and leans toward the pointer. three.js is loaded on demand, the
 * pixel ratio is capped, rendering pauses off screen or in a hidden tab, and everything
 * is disposed on unmount. With `still`, a single frame is drawn and nothing moves.
 */
import { useEffect, useRef } from "react";

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uScroll;
  uniform float uScale;
  attribute float aSeed;
  varying float vLift;
  void main() {
    vec3 p = position;
    float wave = sin(p.x * 0.5 + uTime * 0.7) * 0.38 + cos(p.z * 0.65 - uTime * 0.5) * 0.28;
    float d = distance(p.xz, uPointer * vec2(10.0, 5.0));
    float lift = exp(-d * d * 0.07) * 1.6;
    p.y += wave + lift - uScroll * 1.6;
    vLift = clamp(lift * 0.7 + (wave + 0.66) * 0.45, 0.0, 1.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = (2.2 + aSeed * 1.8 + lift * 3.0) * uScale * (10.0 / -mv.z);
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
    float alpha = smoothstep(0.5, 0.05, r) * (0.45 + vLift * 0.55);
    gl_FragColor = vec4(mix(uBase, uHot, vLift), alpha);
  }
`;

export default function FieldCanvas({ className, still = false }: { className?: string; still?: boolean }) {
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
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch {
        return; // no WebGL: the CSS backdrop stays
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.setClearColor(0x000000, 0);
      renderer.domElement.setAttribute("aria-hidden", "true");
      renderer.domElement.style.cssText = "position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity 1.2s ease";
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);

      // Surface of points.
      const small = el.clientWidth < 640;
      const cols = small ? 70 : 130;
      const rows = small ? 34 : 50;
      const positions = new Float32Array(cols * rows * 3);
      const seeds = new Float32Array(cols * rows);
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const k = i * rows + j;
          positions[k * 3] = (i / (cols - 1) - 0.5) * 24;
          positions[k * 3 + 1] = 0;
          positions[k * 3 + 2] = (j / (rows - 1) - 0.5) * 12;
          seeds[k] = Math.random();
        }
      }
      const fieldGeo = new THREE.BufferGeometry();
      fieldGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      fieldGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 1));
      const uniforms = {
        uTime: { value: 0 },
        uPointer: { value: new THREE.Vector2(0.35, 0.1) },
        uScroll: { value: 0 },
        uScale: { value: Math.min(window.devicePixelRatio, 1.75) },
        uBase: { value: new THREE.Color("#4a4a45") },
        uHot: { value: new THREE.Color("#6fd3a0") },
      };
      const fieldMat = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms, transparent: true, depthWrite: false });
      const field = new THREE.Points(fieldGeo, fieldMat);
      field.position.y = -1.6;
      scene.add(field);

      // Wireframe football: icosahedron edges over a dark core that hides the far side.
      const ball = new THREE.Group();
      const coreGeo = new THREE.IcosahedronGeometry(1.55, 1);
      const coreMat = new THREE.MeshBasicMaterial({ color: 0x0e0e0d, transparent: true, opacity: 0.92 });
      const edgesGeo = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.6, 1));
      const edgesMat = new THREE.LineBasicMaterial({ color: 0x82c9a3, transparent: true, opacity: 0.95 });
      const nodesGeo = new THREE.IcosahedronGeometry(1.6, 1);
      const nodesMat = new THREE.PointsMaterial({ color: 0xd5efe0, size: 0.09 });
      ball.add(new THREE.Mesh(coreGeo, coreMat), new THREE.LineSegments(edgesGeo, edgesMat), new THREE.Points(nodesGeo, nodesMat));
      scene.add(ball);

      // Its shadow: a soft disc on the surface.
      const shadowGeo = new THREE.CircleGeometry(1.5, 48);
      const shadowMat = new THREE.MeshBasicMaterial({ color: 0x55ad82, transparent: true, opacity: 0.12, depthWrite: false });
      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.rotation.x = -Math.PI / 2;
      scene.add(shadow);

      const layout = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        const narrow = w < 768;
        // Mobile: ball top-right above the copy; desktop: ball to the right of it.
        camera.position.set(0, narrow ? 3.6 : 4.6, narrow ? 13 : 11.5);
        camera.lookAt(0, narrow ? 0.6 : 0.2, 0);
        ball.position.set(narrow ? 2.2 : 3.4, narrow ? 1.5 : 2.7, 0);
        ball.scale.setScalar(narrow ? 0.9 : 0.75);
        shadow.position.set(ball.position.x, -1.5, ball.position.z);
        camera.updateProjectionMatrix();
      };
      layout();
      const ro = new ResizeObserver(() => {
        layout();
        if (still) renderer.render(scene, camera);
      });
      ro.observe(el);

      const target = new THREE.Vector2(0.35, 0.1);
      const onPointer = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        target.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
      };
      const onScroll = () => {
        const r = el.getBoundingClientRect();
        uniforms.uScroll.value = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
      };

      const fadeIn = () => (renderer.domElement.style.opacity = "1");

      if (still) {
        uniforms.uTime.value = 2.4;
        ball.rotation.set(0.4, 0.6, 0.1);
        renderer.render(scene, camera);
        fadeIn();
        cleanup = () => {
          ro.disconnect();
          dispose();
        };
        return;
      }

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
        return Math.min(d, 0.05);
      };
      let frame = 0;
      let shown = false;
      const baseY = () => ball.position.y;
      let bobY = baseY();
      function loop() {
        cancelAnimationFrame(frame);
        if (disposed || !visible || document.hidden) return;
        frame = requestAnimationFrame(loop);
        const dt = delta();
        const t = (uniforms.uTime.value += dt);
        uniforms.uPointer.value.lerp(target, 0.06);
        const p = uniforms.uPointer.value;
        ball.rotation.y += dt * 0.35;
        ball.rotation.x += (p.y * 0.5 - ball.rotation.x) * 0.05;
        ball.rotation.z += (-p.x * 0.3 - ball.rotation.z) * 0.05;
        bobY = Math.sin(t * 1.4) * 0.18;
        ball.children.forEach((c) => (c.position.y = bobY));
        shadow.scale.setScalar(1 - bobY * 0.6);
        field.rotation.y = p.x * 0.05;
        renderer.render(scene, camera);
        if (!shown) {
          shown = true;
          fadeIn();
        }
      }
      const onVisibility = () => {
        delta();
        loop();
      };
      document.addEventListener("visibilitychange", onVisibility);
      loop();

      function dispose() {
        for (const o of [fieldGeo, coreGeo, edgesGeo, nodesGeo, shadowGeo]) o.dispose();
        for (const m of [fieldMat, coreMat, edgesMat, nodesMat, shadowMat]) m.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      }

      cleanup = () => {
        cancelAnimationFrame(frame);
        io.disconnect();
        ro.disconnect();
        window.removeEventListener("pointermove", onPointer);
        window.removeEventListener("scroll", onScroll);
        document.removeEventListener("visibilitychange", onVisibility);
        dispose();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, [still]);

  return <div ref={host} className={className} aria-hidden />;
}
