import * as THREE from 'three';

type V3 = [number, number, number];
/** A colour, or 'tint' for paint that is chosen per vehicle. */
export type Paint = string | 'tint';
export const GLOW = { none: 0, glass: 1, head: 2, tail: 3, sign: 4, green: 5, yellow: 6, red: 7, inside: 8, dial: 9, screen: 10 } as const;
type Glow = (typeof GLOW)[keyof typeof GLOW];

export interface Coat {
  c: Paint;
  g?: Glow;
}

/** Collects coloured faces into one geometry. Models are plain code: x forward, y up, z right, in metres. */
export class Kit {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private a: number[] = [];

  tri(a: V3, b: V3, c: V3, out: V3 | null, coat: Coat) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n);
    if (len < 1e-9) return;
    n = [n[0] / len, n[1] / len, n[2] / len];
    // `out` is a point inside the body: the face must look away from it.
    if (out) {
      const d = (a[0] + b[0] + c[0]) / 3 - out[0];
      const e = (a[1] + b[1] + c[1]) / 3 - out[1];
      const f = (a[2] + b[2] + c[2]) / 3 - out[2];
      if (n[0] * d + n[1] * e + n[2] * f < 0) n = [-n[0], -n[1], -n[2]];
    }
    const rgb = coat.c === 'tint' ? [1, 1, 1] : [1, 3, 5].map((i) => parseInt(coat.c.slice(i, i + 2), 16) / 255);
    for (const q of [a, b, c]) {
      this.p.push(...q);
      this.n.push(...n);
      this.c.push(...rgb);
      this.a.push(coat.g ?? 0, coat.c === 'tint' ? 1 : 0);
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, inside: V3 | null, coat: Coat) {
    this.tri(a, b, c, inside, coat);
    this.tri(a, c, d, inside, coat);
  }

  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, coat: Coat) {
    const m: V3 = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], m, coat);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], m, coat);
    this.quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], m, coat);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], m, coat);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], m, coat);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], m, coat);
  }

  /** Wheel or axle: a cylinder lying across the vehicle. */
  wheel(x: number, y: number, z: number, r: number, width: number, coat: Coat = { c: '#17181a' }, hub = '#8d9194') {
    const N = 14;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const b = ((i + 1) / N) * Math.PI * 2;
      const p = (t: number, zz: number, rr = r): V3 => [x + Math.cos(t) * rr, y + Math.sin(t) * rr, zz];
      this.quad(p(a, z - width / 2), p(b, z - width / 2), p(b, z + width / 2), p(a, z + width / 2), [x, y, z], coat);
      for (const s of [-1, 1]) {
        this.tri([x, y, z + (s * width) / 2], p(a, z + (s * width) / 2), p(b, z + (s * width) / 2), [x, y, z], coat);
        this.tri([x, y, z + s * (width / 2 + 0.01)], p(a, z + s * (width / 2 + 0.01), r * 0.55), p(b, z + s * (width / 2 + 0.01), r * 0.55), [x, y, z], { c: hub });
      }
    }
  }

  /** Surface of revolution around a vertical axis: [radius, height] pairs from the bottom up. */
  lathe(profile: [number, number][], x: number, z: number, coat: Coat | ((i: number, k: number) => Coat), N = 24) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, y0] = profile[i];
      const [r1, y1] = profile[i + 1];
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2;
        const b = ((k + 1) / N) * Math.PI * 2;
        const p = (r: number, t: number, y: number): V3 => [x + Math.cos(t) * r, y, z + Math.sin(t) * r];
        const paint = typeof coat === 'function' ? coat(i, k) : coat;
        const inside: V3 = [x, Math.abs(y1 - y0) < 0.01 ? y0 - 1 : (y0 + y1) / 2, z];
        this.quad(p(r0, a, y0), p(r0, b, y0), p(r1, b, y1), p(r1, a, y1), inside, paint);
      }
    }
  }

  /** Round bar between two points. */
  bar(a: V3, b: V3, r: number, coat: Coat, N = 5) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const u = new THREE.Vector3(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize();
    const v = new THREE.Vector3().crossVectors(d, u);
    for (let i = 0; i < N; i++) {
      const p = (k: number, o: V3): V3 => {
        const t = (k / N) * Math.PI * 2;
        return [o[0] + (u.x * Math.cos(t) + v.x * Math.sin(t)) * r, o[1] + (u.y * Math.cos(t) + v.y * Math.sin(t)) * r, o[2] + (u.z * Math.cos(t) + v.z * Math.sin(t)) * r];
      };
      this.quad(p(i, a), p(i + 1, a), p(i + 1, b), p(i, b), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], coat);
    }
  }

  /** Adds another kit's faces, moved sideways by `dz`. */
  join(o: Kit, dz = 0) {
    for (let i = 0; i < o.p.length; i++) this.p.push(o.p[i] + (i % 3 === 2 ? dz : 0));
    for (const v of o.n) this.n.push(v);
    for (const v of o.c) this.c.push(v);
    for (const v of o.a) this.a.push(v);
  }

  /** Switches the lamps off, for a parked car. */
  dark() {
    for (let i = 0; i < this.a.length; i += 2) if (this.a[i] === GLOW.head || this.a[i] === GLOW.tail) this.a[i] = GLOW.none;
  }

  /** Turns the front lamps red, for a cab that trails. */
  trailing(): this {
    for (let i = 0; i < this.a.length; i += 2) if (this.a[i] === GLOW.head) {
      this.a[i] = GLOW.tail;
      this.c.splice((i / 2) * 3, 3, 0.55, 0.08, 0.08);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aux', new THREE.Float32BufferAttribute(this.a, 2));
    return g;
  }
}

export interface Nose {
  /** Metres over which the end is shaped. */
  len: number;
  /** How far the roof leans back from the bumper, in metres. */
  rake: number;
  /** 0 keeps full width, 1 comes to a point. */
  taper: number;
}

export interface BodySpec {
  length: number;
  width: number;
  /** Bottom of the body, sill and head of the windows, and roof, above the rail or road. */
  y: [floor: number, sill: number, head: number, roof: number];
  front?: Nose;
  rear?: Nose;
  /** Openings from the front: [start, end, kind]. */
  sides: [number, number, 'win' | 'door' | 'blank'][];
  paint: { low: Coat; wall: Coat; band?: Coat; pillar?: Coat; top: Coat; roof: Coat; door?: Coat; glass?: Coat };
  /** Ends: windscreen and the panel below it. */
  face?: { screen?: Coat; low?: Coat; top?: Coat };
  back?: { screen?: Coat; low?: Coat; top?: Coat };
  /** Horizontal line where the lower paint stops. */
  skirt?: number;
  /** Doors on the right only, as on a bus. The other side has windows there. */
  kerbside?: boolean;
  /** Centre of the body along x. */
  x?: number;
}

const GLASS: Coat = { c: '#10181f', g: GLOW.glass };

/** A bus, rail car or cab: one cross-section drawn along the vehicle, with shaped ends. */
export function body(k: Kit, s: BodySpec) {
  const { length: L, width: W } = s;
  const [f, sill, head, roof] = s.y;
  const skirt = s.skirt ?? f + (sill - f) * 0.45;
  const shoulder = head + (roof - head) * 0.55;
  const prof: [number, number][] = [[0.455, f], [0.5, f + 0.18], [0.5, skirt], [0.5, sill], [0.496, head], [0.48, shoulder], [0.4, roof - 0.05], [0, roof]];
  const front = s.front ?? { len: 0.3, rake: 0.05, taper: 0.04 };
  const rear = s.rear ?? { len: 0.3, rake: 0.05, taper: 0.04 };
  const cx = s.x ?? 0;
  const cuts = new Set<number>([0, L]);
  for (const [a, b] of s.sides) cuts.add(a).add(b);
  for (let i = 1; i <= 5; i++) cuts.add((front.len * i) / 5).add(L - (rear.len * i) / 5);
  const st = [...cuts].filter((v) => v >= 0 && v <= L).sort((a, b) => a - b);
  const point = (at: number, i: number, side: number): V3 => {
    const [zf, y] = prof[i];
    const up = Math.max(0, (y - sill) / (roof - sill));
    const low = Math.max(0, (skirt - y) / (skirt - f)) * 0.12;
    const a = Math.max(0, 1 - at / front.len);
    const b = Math.max(0, 1 - (L - at) / rear.len);
    const x = L / 2 - at - a * front.rake * (up + low) + b * rear.rake * (up + low);
    const w = (1 - front.taper * a * a) * (1 - rear.taper * b * b);
    return [cx + x, y, side * zf * W * w];
  };
  const mid: V3 = [cx, (f + roof) / 2, 0];
  for (let j = 0; j < st.length - 1; j++) {
    const a = st[j];
    const b = st[j + 1];
    if (b - a < 1e-4) continue;
    const m = (a + b) / 2;
    const kind = s.sides.find(([p, q]) => m >= p && m <= q)?.[2] ?? 'blank';
    const P = s.paint;
    for (let i = 0; i < prof.length - 1; i++) for (const side of [-1, 1]) {
      let coat = [P.low, P.low, P.wall, P.band ?? P.wall, P.top, P.roof, P.roof][i];
      if (i === 3) coat = kind === 'blank' ? (P.pillar ?? P.band ?? P.wall) : (P.glass ?? GLASS);
      if (kind === 'door' && (i === 2 || i === 1) && !(s.kerbside && side < 0)) coat = P.door ?? P.glass ?? GLASS;
      k.quad(point(a, i, side), point(b, i, side), point(b, i + 1, side), point(a, i + 1, side), [point(m, i, 0)[0], mid[1], 0], coat);
    }
  }
  for (const [at, look, sign] of [[0, s.face, 1], [L, s.back, -1]] as const) {
    for (let i = 0; i < prof.length - 1; i++) {
      const low = look?.low ?? s.paint.wall;
      const coat = i < 3 ? low : i === 3 ? (look?.screen ?? GLASS) : (look?.top ?? s.paint.top);
      k.quad(point(at, i, -1), point(at, i, 1), point(at, i + 1, 1), point(at, i + 1, -1), [cx + (sign * L) / 2 - sign * 3, (f + roof) / 2, 0], coat);
    }
    // Lamps sit just proud of the panel below the windscreen.
    const y = f + (sill - f) * 0.42;
    const lx = cx + sign * (L / 2 + 0.02);
    const end = sign > 0 ? front : rear;
    const half = (W / 2) * (1 - end.taper);
    for (const side of [-1, 1]) {
      const z0 = side * half * 0.62;
      const z1 = side * half * 0.92;
      k.quad([lx, y, z0], [lx, y, z1], [lx, y + 0.24, z1], [lx, y + 0.24, z0], mid, { c: sign > 0 ? '#fff6dd' : '#8c1414', g: sign > 0 ? GLOW.head : GLOW.tail });
    }
  }
}

/** Evenly spaced windows between two points, with doors cut in where asked. */
export function windows(from: number, to: number, pitch: number, gap: number, doors: [number, number][] = []): BodySpec['sides'] {
  const out: BodySpec['sides'] = doors.map(([a, b]) => [a, b, 'door']);
  const n = Math.max(1, Math.round((to - from) / pitch));
  const w = (to - from) / n;
  for (let i = 0; i < n; i++) {
    let a = from + i * w + gap / 2;
    let b = from + (i + 1) * w - gap / 2;
    for (const [p, q] of doors) {
      if (b <= p - 0.12 || a >= q + 0.12) continue;
      if (a < p - 0.5) b = p - 0.12;
      else if (b > q + 0.5) a = q + 0.12;
      else b = a;
    }
    if (b - a > 0.3) out.push([a, b, 'win']);
  }
  return out;
}

/** A pair of two-axle trucks under a rail car. */
export function trucks(k: Kit, xs: number[], r = 0.42, frame = '#2c2e31') {
  for (const x of xs) {
    k.box(x - 1.5, x + 1.5, 0.35, 0.72, -1.05, 1.05, { c: frame });
    for (const dx of [-1, 1]) for (const z of [-0.75, 0.75]) k.wheel(x + dx, r, z, r, 0.14, { c: '#4a4d50' }, '#77797b');
  }
}
