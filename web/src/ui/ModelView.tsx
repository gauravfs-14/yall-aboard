import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Instances, plain, pose } from '../engine/instances.ts';
import type { Unit } from '../engine/models.ts';

/** The vehicle on a turntable. Drag it around. */
export function ModelView({ units, tint, scale = 1 }: { units: Unit[]; tint: string; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = units.map((u) => u.model).join() + tint;
  useEffect(() => {
    const canvas = ref.current!;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(24, 1, 1, 600);
    const sun = new THREE.DirectionalLight('#fff4e2', 3);
    sun.position.set(30, 60, 40);
    scene.add(sun, new THREE.HemisphereLight('#dbe9f5', '#6f7a70', 2.4));
    // Long trains show their first two cars. The rest look the same.
    const show = units.slice(0, units[0].length > 30 ? 1 : 2);
    const length = show.reduce((s, u) => s + u.length, 0);
    const inst = new Instances(4);
    scene.add(inst.group);
    const m = new THREE.Matrix4();
    inst.begin();
    let x = length / 2;
    for (const u of show) {
      inst.add(u.model, pose(m, (x - u.length / 2) * scale, 0, 0, u.flip ? -1 : 1, 0, 0, scale), plain(tint));
      x -= u.length;
    }
    inst.end();
    let yaw = 0.62;
    let held: number | null = null;
    let frame = 0;
    const L = length * scale;
    const draw = () => {
      frame = 0;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w) return;
      renderer.setPixelRatio(Math.min(2, devicePixelRatio));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      const seen = Math.abs(Math.cos(yaw)) * L + Math.abs(Math.sin(yaw)) * Math.min(L, 6) + 3;
      const d = Math.max(seen / 2 / Math.tan((12 * Math.PI) / 180) / camera.aspect, 14) + Math.abs(Math.sin(yaw)) * L * 0.5;
      camera.position.set(Math.sin(yaw) * d, d * 0.2 + 1.5, Math.cos(yaw) * d);
      camera.lookAt(0, units[0].model === 'airliner' ? 4 : 1.7, 0);
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    };
    const ask = () => (frame ||= requestAnimationFrame(draw));
    const down = (e: PointerEvent) => {
      held = e.clientX;
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (held === null) return;
      yaw -= (e.clientX - held) * 0.012;
      held = e.clientX;
      ask();
    };
    const up = () => (held = null);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    const size = new ResizeObserver(ask);
    size.observe(canvas);
    ask();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      inst.group.traverse((o) => o instanceof THREE.InstancedMesh && (o.geometry.dispose(), o.dispose()));
      renderer.dispose();
      renderer.forceContextLoss();
    };
    // The key covers everything that changes the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scale]);
  return <canvas key={key} ref={ref} className="model" aria-label="3D model, drag to turn" />;
}
