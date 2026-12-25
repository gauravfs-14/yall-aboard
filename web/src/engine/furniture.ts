import * as THREE from 'three';
import { CYCLE } from '../../../shared/roads.ts';
import { GLOW, Kit, type Coat } from './kit.ts';
import { plain } from './instances.ts';
import { material } from './light.ts';
import { car, pickup } from './models.ts';

const GALV: Coat = { c: '#8d9396' };
const BLACK: Coat = { c: '#1b1c1d' };
const GREY: Coat = { c: '#8f9499' };

/** Cobra-head street light. The arm reaches along x, over the road. */
function lamp(arm: number): Kit {
  const k = new Kit();
  k.bar([0, 0, 0], [0, 8.4, 0], 0.09, GALV, 7);
  k.bar([0, 8.1, 0], [arm, 8.8, 0], 0.05, GALV, 5);
  k.box(arm - 0.1, arm + 0.65, 8.72, 8.88, -0.14, 0.14, GREY);
  k.box(arm, arm + 0.55, 8.68, 8.72, -0.11, 0.11, { c: '#fff1cf', g: GLOW.head });
  return k;
}

/** Texas mast arm: a signal head over every lane, on black backplates, with the street sign bracket at the pole. */
function mast(lanes: number): Kit {
  const k = new Kit();
  const L = lanes * 3.6 + 1.4;
  k.bar([0, 0, 0], [0, 6.6, 0], 0.15, GALV, 8);
  k.bar([0, 6, 0], [0, 6.5, -L], 0.09, GALV, 7);
  const heads = Array.from({ length: Math.max(2, lanes) }, (_, i) => -L + 0.5 + (i * (L - 2.6)) / Math.max(1, Math.max(2, lanes) - 1));
  for (const z of heads) {
    const y = 6 + (0.5 * -z) / L - 0.1;
    k.box(-0.02, 0.02, y - 0.78, y + 0.68, -0.42 + z, 0.42 + z, BLACK);
    k.box(-0.2, 0.02, y - 0.62, y + 0.52, -0.18 + z, 0.18 + z, { c: '#24272a' });
    for (const [i, c] of (['#ff2a1c', '#ffb400', '#12f29a'] as const).entries()) {
      const cy = y + 0.33 - i * 0.37;
      const p = (t: number): [number, number, number] => [-0.215, cy + Math.cos(t) * 0.14, z + Math.sin(t) * 0.14];
      for (let a = 0; a < 10; a++) k.tri([-0.215, cy, z], p((a / 10) * 2 * Math.PI), p(((a + 1) / 10) * 2 * Math.PI), [0, cy, z], { c, g: [GLOW.red, GLOW.yellow, GLOW.green][i] });
      k.box(-0.36, -0.2, cy + 0.14, cy + 0.17, z - 0.15, z + 0.15, BLACK);
    }
  }
  k.box(-0.02, 0.02, 5.35, 5.85, -2.6, -0.5, { c: '#0b6b3a' });
  k.box(-0.18, 0.18, 0, 0.25, -0.18, 0.18, GREY);
  return k;
}

function stopSign(): Kit {
  const k = new Kit();
  k.bar([0, 0, 0], [0, 2.1, 0], 0.03, GALV, 5);
  const p = (i: number, r: number, x: number): [number, number, number] => [x, 2.4 + Math.sin(((i + 0.5) / 8) * 2 * Math.PI) * r, Math.cos(((i + 0.5) / 8) * 2 * Math.PI) * r];
  for (let i = 0; i < 8; i++) {
    k.tri([-0.04, 2.4, 0], p(i, 0.41, -0.04), p(i + 1, 0.41, -0.04), [0, 2.4, 0], { c: '#f3f1ec' });
    k.tri([-0.045, 2.4, 0], p(i, 0.37, -0.045), p(i + 1, 0.37, -0.045), [0, 2.4, 0], { c: '#b3151c' });
    k.tri([-0.03, 2.4, 0], p(i, 0.41, -0.03), p(i + 1, 0.41, -0.03), [-0.04, 2.4, 0], GREY);
  }
  // STOP in four white strokes, legible as lettering from a few metres on.
  for (const z of [-0.21, -0.07, 0.07, 0.21]) k.box(-0.052, -0.046, 2.32, 2.48, z - 0.035, z + 0.035, { c: '#f3f1ec' });
  return k;
}

function busStop(): Kit {
  const k = new Kit();
  k.bar([0, 0, 0], [0, 2.9, 0], 0.035, GALV, 6);
  k.box(-0.02, 0.02, 2.2, 2.9, -0.42, -0.04, { c: '#0d4f9e' });
  for (const s of [-0.024, 0.021]) {
    k.box(s, s + 0.003, 2.52, 2.8, -0.36, -0.1, { c: '#f4f4f2' });
    k.box(s - 0.001, s + 0.004, 2.6, 2.72, -0.33, -0.13, { c: '#0d4f9e' });
    k.box(s, s + 0.003, 2.28, 2.42, -0.36, -0.1, { c: '#f4f4f2' });
  }
  return k;
}

/** Glass shelter with a bench, set back from the kerb. */
function shelter(): Kit {
  const k = busStop();
  const G: Coat = { c: '#2e3438' };
  for (const x of [-4.4, -1]) for (const z of [1.1, 2.3]) k.box(x - 0.04, x + 0.04, 0, 2.45, z - 0.04, z + 0.04, G);
  k.box(-4.7, -0.7, 2.45, 2.55, 0.8, 2.5, G);
  k.box(-4.36, -1.04, 0.35, 2.2, 2.28, 2.3, { c: '#6f8790', g: GLOW.glass });
  k.box(-4, -1.6, 0.44, 0.5, 1.7, 2.1, { c: '#7a4f33' });
  for (const x of [-3.8, -1.8]) k.box(x - 0.03, x + 0.03, 0, 0.44, 1.75, 2.05, G);
  return k;
}

/** What people in Texas drive: mostly white, black, silver and grey. */
const PAINT = ['#eceded', '#eceded', '#17181a', '#8f9497', '#5a5f63', '#b9bdbf', '#7a1f23', '#1f3a63', '#eceded', '#3a3d40', '#c8b996'].map(plain);

const cache = new Map<string, THREE.BufferGeometry>();
const built = (name: string, make: () => Kit) => {
  let g = cache.get(name);
  if (!g) cache.set(name, (g = make().build()));
  return g;
};
let paint: THREE.MeshLambertMaterial | null = null;

/** Instanced street furniture for one tile. `step` numbers per item; x, y, z and heading come first. */
export function furniture(lamps: Float32Array, signals: Float32Array, signs: Float32Array, poles: Float32Array, parked: Float32Array): THREE.InstancedMesh[] {
  paint ??= material('model');
  const out: THREE.InstancedMesh[] = [];
  const m = new THREE.Matrix4();
  const add = (name: string, make: () => Kit, list: { x: number; y: number; z: number; h: number; phase?: number; paint?: THREE.Color }[], shadow = true) => {
    if (!list.length) return;
    const g = built(name, make).clone();
    const tint = new Float32Array(list.length * 3);
    const mesh = new THREE.InstancedMesh(g, paint!, list.length);
    list.forEach((o, i) => {
      // Headings are compass angles. Models point along x.
      m.makeRotationY(Math.PI / 2 - o.h).setPosition(o.x, o.y, o.z);
      mesh.setMatrixAt(i, m);
      if (o.paint) o.paint.toArray(tint, i * 3);
      else tint[i * 3] = o.phase ?? 1;
    });
    g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 3));
    mesh.castShadow = shadow;
    mesh.computeBoundingSphere();
    out.push(mesh);
  };
  const rows = (a: Float32Array, step: number) => Array.from({ length: a.length / step }, (_, i) => ({ x: a[i * step], y: a[i * step + 1], z: a[i * step + 2], h: a[i * step + 3], o: a.subarray(i * step, (i + 1) * step) }));
  for (const arm of [1.6, 2.6]) add(`lamp${arm}`, () => lamp(arm), rows(lamps, 5).filter((r) => Math.abs(r.o[4] - arm) < 0.1));
  for (const n of [1, 2, 3, 4]) add(`mast${n}`, () => mast(n), rows(signals, 8).filter((r) => r.o[5] === n).map((r) => ({ ...r, phase: (r.o[6] * 7.3 + (r.o[7] ? CYCLE / 2 : 0)) % CYCLE })));
  add('stop', stopSign, rows(signs, 4), false);
  const seats = (r: { x: number; z: number }) => Math.abs(Math.round(r.x * 3 + r.z * 7)) % 3 === 0;
  add('pole', busStop, rows(poles, 4).filter((r) => !seats(r)), false);
  add('shelter', shelter, rows(poles, 4).filter(seats));
  const cars = Array.from({ length: parked.length / 4 }, (_, i) => {
    const s = parked[i * 4 + 3];
    return { x: parked[i * 4], y: 0, z: parked[i * 4 + 1], h: parked[i * 4 + 2], paint: PAINT[Math.floor(s * 31) % PAINT.length], big: s > 0.55 };
  });
  const off = (make: () => Kit) => () => {
    const k = make();
    k.dark();
    return k;
  };
  add('parked', off(car), cars.filter((c) => !c.big));
  add('parkedBig', off(pickup), cars.filter((c) => c.big));
  return out;
}
