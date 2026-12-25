import * as THREE from 'three';
import { clock } from './clock.ts';
import type { Frame } from './frame.ts';
import { GLOW, Kit, type Coat } from './kit.ts';
import { material, shared } from './light.ts';

const GLASS: Coat = { c: '#1a2830', g: GLOW.glass };

/** Sunset red granite, a cruciform plan and a dome taller than the one in Washington. */
function capitol(): Kit {
  const k = new Kit();
  const R: Coat = { c: '#c08f7c' };
  const D: Coat = { c: '#a97766' };
  const W: Coat = { c: '#e6dccb' };
  // The long side runs east-west (x). South is +z, where the great walk arrives.
  const wing = (x0: number, x1: number, z0: number, z1: number, h: number) => {
    k.box(x0, x1, 0, h, z0, z1, R);
    k.box(x0 - 0.8, x1 + 0.8, h, h + 1.2, z0 - 0.8, z1 + 0.8, D);
    k.box(x0 - 0.5, x1 + 0.5, 6.2, 6.8, z0 - 0.5, z1 + 0.5, D);
    const holes = (n: number, put: (f: number, y0: number, y1: number) => void) => {
      for (let f = 0; f < 3; f++) for (let i = 0; i < n; i++) put((i + 0.5) / n, 1.8 + f * 6.2 + (f ? 1 : 0), 4.8 + f * 6.2 + (f ? 1.4 : 0));
    };
    holes(Math.round((x1 - x0) / 5), (t, y0, y1) => {
      const x = x0 + t * (x1 - x0);
      if (y1 > h) return;
      for (const [z, s] of [[z0, -1], [z1, 1]]) k.box(x - 0.8, x + 0.8, y0, y1, z + s * 0.06 - 0.05, z + s * 0.06 + 0.05, GLASS);
    });
    holes(Math.round((z1 - z0) / 5), (t, y0, y1) => {
      const z = z0 + t * (z1 - z0);
      if (y1 > h) return;
      for (const [x, s] of [[x0, -1], [x1, 1]]) k.box(x + s * 0.06 - 0.05, x + s * 0.06 + 0.05, y0, y1, z - 0.8, z + 0.8, GLASS);
    });
  };
  wing(-86, -58, -20, 20, 23);
  wing(58, 86, -20, 20, 23);
  wing(-58, 58, -14, 14, 20);
  wing(-19, 19, -44, 44, 23);
  for (const z of [-1, 1]) {
    k.tri([-19, 24, z * 44.5], [19, 24, z * 44.5], [0, 31, z * 44.5], [0, 25, 0], R);
    k.quad([-19, 24, z * 44.5], [0, 31, z * 44.5], [0, 31, 0], [-19, 24, 0], [0, 20, 0], D);
    k.quad([19, 24, z * 44.5], [0, 31, z * 44.5], [0, 31, 0], [19, 24, 0], [0, 20, 0], D);
    for (let i = 0; i < 6; i++) k.lathe([[0.75, 7], [0.62, 20]], -12.5 + i * 5, z * 46, W, 8);
    k.box(-15, 15, 20, 21.6, z * 46 - 1.2, z * 46 + 1.2, D);
  }
  k.box(-15, 15, 23, 33, -15, 15, R);
  k.lathe([[14, 33], [14, 36]], 0, 0, D, 36);
  k.lathe([[10.8, 36], [10.8, 48]], 0, 0, (_, i) => (i % 3 === 1 ? GLASS : R), 36);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    k.bar([Math.cos(a) * 13, 36, Math.sin(a) * 13], [Math.cos(a) * 13, 47, Math.sin(a) * 13], 0.5, W, 6);
  }
  k.lathe([[14, 47], [14, 49], [11.4, 49], [11.4, 56]], 0, 0, (i, n) => (i === 2 && n % 3 === 1 ? GLASS : R), 36);
  const dome: [number, number][] = [];
  for (let i = 0; i <= 9; i++) dome.push([11.6 * Math.cos((i / 9) * 1.32), 56 + 17 * Math.sin((i / 9) * 1.32)]);
  k.lathe(dome, 0, 0, (_, i) => (i % 3 ? D : R), 36);
  k.lathe([[2.9, 72.4], [2.6, 79], [3.2, 79.3], [0.8, 82.6]], 0, 0, (i, n) => (i === 0 && n % 2 ? GLASS : W), 12);
  k.lathe([[0.8, 82.6], [0.55, 87], [0.3, 88]], 0, 0, W, 8);
  k.bar([0, 86, 0], [0.6, 91, 0], 0.22, W);
  k.lathe([[0.7, 90.8], [0.05, 92.2]], 0.6, 0, { c: '#e8c15a' }, 5);
  return k;
}

/** Four concrete shafts and a ball of 259 lights. */
function reunion(): Kit {
  const k = new Kit();
  const C: Coat = { c: '#b9b4ab' };
  k.lathe([[3.6, 0], [3.6, 150]], 0, 0, C, 16);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    k.lathe([[1.9, 0], [1.9, 146]], Math.cos(a) * 8, Math.sin(a) * 8, C, 12);
    for (let y = 18; y < 140; y += 24) k.bar([Math.cos(a) * 8, y, Math.sin(a) * 8], [0, y, 0], 0.8, C, 4);
  }
  k.lathe([[5, 141], [14, 143.5], [14.4, 147], [14.4, 150], [15.2, 150.4], [15.2, 154], [12, 154.6], [12, 158], [4, 159.5]], 0, 0, (i) => (i === 2 || i === 4 || i === 6 ? GLASS : C), 32);
  const r = 18;
  const at = (la: number, lo: number): [number, number, number] => [Math.cos(la) * Math.cos(lo) * r, 151 + Math.sin(la) * r, Math.cos(la) * Math.sin(lo) * r];
  for (let i = -4; i <= 4; i++) {
    for (let j = 0; j < 24; j++) {
      const la = (i / 4.6) * 1.35;
      const lo = ((j + (i & 1) * 0.5) / 24) * Math.PI * 2;
      const up = ((i + 1) / 4.6) * 1.35;
      const p = at(la, lo);
      for (const s of [-0.5, 0.5]) if (i < 4) k.bar(p, at(up, lo + (s / 24) * Math.PI * 2), 0.14, { c: '#8d9399' }, 3);
      k.box(p[0] - 0.42, p[0] + 0.42, p[1] - 0.42, p[1] + 0.42, p[2] - 0.42, p[2] + 0.42, { c: '#f4efe0', g: GLOW.head });
    }
  }
  return k;
}

/** Built for HemisFair '68: a slim fluted shaft with a revolving restaurant. */
function towerOfTheAmericas(): Kit {
  const k = new Kit();
  const C: Coat = { c: '#cfc8ba' };
  k.lathe([[9, 0], [6, 10], [5.2, 40], [5.2, 168]], 0, 0, (_, i) => ({ c: i % 2 ? '#cfc8ba' : '#b7b0a2' }), 24);
  k.lathe([[5.2, 166], [15, 172], [19.5, 174], [19.5, 178], [20.6, 178.4], [20.6, 183], [18, 183.6], [18, 187], [12, 189], [3, 190]], 0, 0, (i) => (i === 2 || i === 4 || i === 6 ? GLASS : C), 36);
  k.lathe([[1.6, 190], [0.9, 208], [0.25, 229]], 0, 0, { c: '#d9dcde' }, 8);
  k.box(-0.4, 0.4, 228.6, 229.4, -0.4, 0.4, { c: '#ff3a2a', g: GLOW.tail });
  return k;
}

/** The tallest monumental column in the world, with a 220-ton star. */
function sanJacinto(): Kit {
  const k = new Kit();
  const L: Coat = { c: '#e2d8bf' };
  const D: Coat = { c: '#cdc1a4' };
  k.box(-19, 19, 0, 9, -19, 19, L);
  k.box(-15, 15, 9, 11.5, -15, 15, D);
  const oct = (r: number): number => r / Math.cos(Math.PI / 8);
  k.lathe([[oct(7.3), 11.5], [oct(7), 30], [oct(4.6), 158], [oct(5.2), 159], [oct(5.2), 163], [oct(3), 164.5]], 0, 0, (i, n) => (i === 1 && n % 2 ? D : i === 3 && n % 2 ? GLASS : L), 8);
  for (let i = 0; i < 3; i++) {
    const t = (i / 3) * Math.PI;
    const p = (a: number, r: number): [number, number, number] => [Math.sin(a) * r * Math.cos(t), 168.4 + Math.cos(a) * r, Math.sin(a) * r * Math.sin(t)];
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * Math.PI * 2;
      const b = ((j + 1) / 10) * Math.PI * 2;
      k.tri([0, 168.4, 0], p(a, j % 2 ? 2.1 : 5.2), p(b, j % 2 ? 5.2 : 2.1), null, { c: '#f1e7cd', g: GLOW.sign });
    }
  }
  return k;
}

/** Santiago Calatrava's arch over the Trinity: 58 cables in a twisted sheet. */
function calatrava(): Kit {
  const k = new Kit();
  const W: Coat = { c: '#f3f4f2' };
  // x runs along the deck. The arch stands across it, wide enough for the road to pass between its feet.
  const arch = (t: number): [number, number, number] => [0, 122 * (1 - (2 * t - 1) ** 2), (2 * t - 1) * 27];
  for (let i = 0; i < 28; i++) k.bar(arch(i / 28), arch((i + 1) / 28), 2.1 - Math.sin((i / 28) * Math.PI) * 0.6, W, 8);
  k.box(-190, 190, 8.6, 10.2, -16, 16, { c: '#cfd0cc' });
  for (const z of [-15.8, 15.8]) k.box(-190, 190, 10.2, 11.1, z - 0.15, z + 0.15, W);
  for (let i = 0; i < 29; i++) {
    const f = (i + 1) / 30;
    for (const s of [-1, 1]) k.bar(arch(0.14 + 0.72 * (s > 0 ? f : 1 - f)), [s * (12 + f * 170), 10.4, 0], 0.13, W, 3);
  }
  for (const x of [-140, -90, 90, 140]) for (const z of [-9, 9]) k.lathe([[1.3, 0], [1.3, 8.6]], x, z, { c: '#bdbdb8' }, 8);
  return k;
}

/** Ten Cadillacs, nose down at the angle of the Great Pyramid, as Ant Farm left them in 1974. */
function cadillacRanch(): Kit {
  const k = new Kit();
  const paints = ['#e43f6f', '#2fb7c4', '#f4c430', '#7b4fc9', '#ef6c2f', '#39a85b', '#3a62d8', '#d94fb0', '#c9d63a', '#e8483f'];
  paints.forEach((c, i) => {
    const x = (i - 4.5) * 4.6;
    const d = [0.62, 0.78];
    const p = (a: number, h: number, z: number): [number, number, number] => [x + z, a * d[1] + h * d[0] - 0.3, a * d[0] - h * d[1]];
    const slab = (a0: number, a1: number, h0: number, h1: number, w: number, coat: Coat) => {
      const m = p((a0 + a1) / 2, (h0 + h1) / 2, 0);
      const q = (a: number, h: number, s: number) => p(a, h, s * w);
      k.quad(q(a0, h0, -1), q(a1, h0, -1), q(a1, h1, -1), q(a0, h1, -1), m, coat);
      k.quad(q(a0, h0, 1), q(a1, h0, 1), q(a1, h1, 1), q(a0, h1, 1), m, coat);
      k.quad(q(a0, h1, -1), q(a1, h1, -1), q(a1, h1, 1), q(a0, h1, 1), m, coat);
      k.quad(q(a0, h0, -1), q(a1, h0, -1), q(a1, h0, 1), q(a0, h0, 1), m, coat);
      k.quad(q(a1, h0, -1), q(a1, h1, -1), q(a1, h1, 1), q(a1, h0, 1), m, coat);
    };
    slab(0, 3.6, 0.1, 0.75, 0.98, { c });
    slab(0, 1.4, 0.75, 1.25, 0.8, { c: paints[(i + 3) % 10] });
    for (const z of [-0.86, 0.86]) k.tri(p(2.2, 0.75, z), p(3.75, 0.75, z), p(3.8, 1.35, z), null, { c: paints[(i + 6) % 10] });
    for (const z of [-0.95, 0.95]) k.bar(p(2.3, 0.1, z - 0.08), p(2.3, 0.1, z + 0.08), 0.36, { c: '#1b1b1c' }, 10);
  });
  return k;
}

export const LANDMARKS: { name: string; at: [number, number]; turn: number; clear: number; make: () => Kit }[] = [
  { name: 'Texas State Capitol', at: [-97.74035, 30.27468], turn: 18, clear: 60, make: capitol },
  { name: 'Reunion Tower', at: [-96.80893, 32.77553], turn: 0, clear: 28, make: reunion },
  { name: 'Tower of the Americas', at: [-98.48357, 29.41896], turn: 0, clear: 26, make: towerOfTheAmericas },
  { name: 'San Jacinto Monument', at: [-95.08073, 29.74988], turn: 0, clear: 45, make: sanJacinto },
  { name: 'Margaret Hunt Hill Bridge', at: [-96.82155, 32.7815], turn: -14, clear: 30, make: calatrava },
  { name: 'Cadillac Ranch', at: [-101.98705, 35.18722], turn: 0, clear: 20, make: cadillacRanch },
];

const BRIDGE: [number, number] = [-97.74513, 30.26165];

export class Landmarks {
  readonly group = new THREE.Group();
  private built = new Map<string, THREE.Mesh>();
  private mat = material('monument');
  private bats: THREE.Points;

  constructor() {
    const n = 2600;
    const seed = new Float32Array(n * 3);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    this.bats = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uPixel: { value: 1 } },
        vertexShader: `uniform float uTime; uniform float uPixel; varying float vF;
          void main(){
            float f = fract(position.x + uTime * 0.014 * (0.8 + position.y * 0.4));
            // A ribbon that leaves the bridge, follows the river east and spreads as it climbs.
            vec3 p = vec3(f * 900.0, 4.0 + f * f * 130.0, 14.0 + sin(f * 7.0 + uTime * 0.12) * 45.0 * f + f * 120.0);
            float w = 3.0 + f * 46.0;
            p += vec3(sin(position.z * 40.0 + uTime * 1.7), sin(position.y * 50.0 + uTime * 2.3) * 0.6, cos(position.z * 61.0 + uTime * 1.4)) * w * (position.y - 0.2);
            vF = fract(uTime * 5.0 + position.z * 9.0);
            vec4 mv = viewMatrix * modelMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(uPixel * 620.0 / -mv.z, 1.2, 14.0) * smoothstep(0.0, 0.02, f);
          }`,
        fragmentShader: `varying float vF;
          void main(){
            vec2 p = (gl_PointCoord - 0.5) * 2.0; p.x = abs(p.x);
            float flap = sin(vF * 6.283) * 0.5;
            float d = abs(p.y + flap * p.x - 0.1 * sin(p.x * 9.0)) - 0.24 * (1.0 - p.x);
            if (d > 0.0) discard; gl_FragColor = vec4(0.07, 0.06, 0.08, 0.92);
          }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.bats.frustumCulled = false;
    this.group.add(this.bats);
  }

  /** Mexican free-tailed bats live under the bridge from March to October and leave at sunset. */
  batsOut(sunAltitude: number): boolean {
    const month = new Date(clock.now() * 1000).getMonth();
    return month >= 2 && month <= 9 && sunAltitude < 0.05 && sunAltitude > -0.2;
  }

  update(frame: Frame, zoom: number, pixel: number, sunAltitude: number) {
    for (const l of LANDMARKS) {
      const x = frame.x(l.at[0]);
      const z = frame.z(l.at[1]);
      const show = zoom > 12.5 && Math.hypot(x, z) < 16000;
      let m = this.built.get(l.name);
      if (!show) {
        if (m) m.visible = false;
        continue;
      }
      if (!m) {
        const g = l.make().build();
        const n = g.getAttribute('position').count;
        g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
        m = new THREE.Mesh(g, this.mat);
        m.castShadow = m.receiveShadow = true;
        m.rotation.y = (l.turn * Math.PI) / 180;
        this.built.set(l.name, m);
        this.group.add(m);
      }
      m.visible = true;
      m.position.set(x, 0, z);
    }
    const x = frame.x(BRIDGE[0]);
    const z = frame.z(BRIDGE[1]);
    this.bats.visible = zoom > 14 && Math.hypot(x, z) < 4000 && this.batsOut(sunAltitude);
    this.bats.position.set(x, 0, z);
    (this.bats.material as THREE.ShaderMaterial).uniforms.uPixel.value = pixel;
  }
}
