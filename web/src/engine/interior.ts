import { GLOW, Kit, type Coat } from './kit.ts';

/**
 * What a rider sees from inside. One model holds the driver's place and the seats, so looking around from
 * either shows the same vehicle. Same axes as the outside: x forward, y up, z right, in metres.
 */
export interface Room {
  length: number;
  width: number;
  floor: number;
  ceiling: number;
  /** Bottom and top of the glass. */
  sill: number;
  head: number;
  /** Middle of the first window behind the front, distance between pillars, and how many. */
  pitch: number;
  /** Doors on the right, as distances from the front. */
  doors: [number, number][];
  /** Both ends are plain walls with a passage, or the front is a cab. */
  cab: 'bus' | 'train' | 'none';
  /** Where the windscreen stands and how far it leans back over its height. */
  nose: number;
  rake: number;
  seat: string;
  wall: string;
}

const inside = (c: string): Coat => ({ c, g: GLOW.inside });
const DARK = inside('#24272a');
const BLACK = inside('#15171a');
const STEEL = inside('#aeb3b6');

export function room(r: Room): Kit {
  const k = new Kit();
  const W = r.width / 2 - 0.04;
  const front = r.length / 2 - r.nose;
  const back = -r.length / 2 + 0.15;
  const WALL = inside(r.wall);
  const FLOOR = inside('#4a4d52');
  const CEIL = inside('#e4e5e2');
  const SEAT = inside(r.seat);
  const mid = (r.floor + r.ceiling) / 2;
  const L = front - back;

  k.quad([back, r.floor, -W], [front + 0.6, r.floor, -W], [front + 0.6, r.floor, W], [back, r.floor, W], [0, r.floor - 1, 0], FLOOR);
  k.quad([back, r.ceiling, -W], [front, r.ceiling, -W], [front, r.ceiling, W], [back, r.ceiling, W], [0, r.ceiling + 1, 0], CEIL);
  // Light strips along the ceiling, and rounded coving above the glass.
  for (const s of [-1, 1]) {
    k.box(back + 0.4, front - 1.2, r.ceiling - 0.05, r.ceiling - 0.02, s * W * 0.55 - 0.09, s * W * 0.55 + 0.09, { c: '#f7f5ec', g: GLOW.head });
    k.quad([back, r.head + 0.1, s * W], [front, r.head + 0.1, s * W], [front, r.ceiling, s * (W - 0.28)], [back, r.ceiling, s * (W - 0.28)], [0, r.ceiling + 3, s * 9], CEIL);
    k.box(back, front, r.floor, r.sill, s * W, s * (W + 0.035), WALL);
    k.box(back, front, r.head, r.head + 0.14, s * W, s * (W + 0.035), WALL);
    k.box(back, front, r.sill - 0.04, r.sill, s * (W - 0.05), s * W, STEEL);
  }
  // Pillars between the windows. Doors are glass from top to bottom.
  const n = Math.max(1, Math.round(L / r.pitch));
  for (let i = 0; i <= n; i++) {
    const x = front - (i * L) / n;
    for (const s of [-1, 1]) k.box(x - 0.045, x + 0.045, r.sill, r.head, s * (W - 0.02), s * (W + 0.03), DARK);
  }
  for (const [a, b] of r.doors) {
    const x0 = r.length / 2 - b, x1 = r.length / 2 - a;
    for (const x of [x0, (x0 + x1) / 2, x1]) k.box(x - 0.04, x + 0.04, r.floor, r.head, W - 0.06, W + 0.04, BLACK);
    k.bar([x0 + 0.15, r.floor + 0.7, W - 0.12], [x0 + 0.15, r.floor + 1.5, W - 0.12], 0.018, inside('#e9b913'));
    k.bar([x1 - 0.15, r.floor + 0.7, W - 0.12], [x1 - 0.15, r.floor + 1.5, W - 0.12], 0.018, inside('#e9b913'));
  }
  k.box(back - 0.05, back, r.floor, r.ceiling, -W, W, WALL);

  // Rows of double seats on both sides, facing forward, with a grab handle on each corner.
  const start = r.cab === 'none' ? front - 1 : front - 2.1;
  for (let x = start; x > back + 0.7; x -= 0.82) {
    for (const s of [-1, 1]) {
      if (s > 0 && r.doors.some(([a, b]) => x > r.length / 2 - b - 0.7 && x < r.length / 2 - a + 0.5)) continue;
      const z0 = s * (W - 0.05), z1 = s * (W - 0.98);
      const [a, b] = [Math.min(z0, z1), Math.max(z0, z1)];
      const y = r.floor + 0.42;
      k.box(x - 0.42, x + 0.02, y, y + 0.07, a, b, SEAT);
      for (const z of [a + 0.02, (a + b) / 2 + 0.01]) {
        const w = (b - a) / 2 - 0.03;
        k.quad([x - 0.4, y + 0.07, z], [x - 0.4, y + 0.07, z + w], [x - 0.52, y + 0.62, z + w], [x - 0.52, y + 0.62, z], [x + 0.6, y, z], SEAT);
        k.quad([x - 0.46, y + 0.02, z], [x - 0.46, y + 0.02, z + w], [x - 0.57, y + 0.62, z + w], [x - 0.57, y + 0.62, z], [x + 0.6, y, z], DARK);
        k.box(x - 0.57, x - 0.52, y + 0.6, y + 0.63, z, z + w, DARK);
      }
      k.box(x - 0.3, x - 0.24, r.floor, y, (a + b) / 2 - 0.03, (a + b) / 2 + 0.03, DARK);
      k.bar([x - 0.56, y + 0.45, z1], [x - 0.56, y + 0.72, z1], 0.016, inside('#e9b913'));
    }
  }
  for (let x = start - 1.2; x > back + 1; x -= 2.46) for (const s of [-1, 1]) k.bar([x, r.floor, s * (W - 1.02)], [x, r.ceiling, s * (W - 1.02)], 0.017, inside('#e9b913'), 6);
  for (const s of [-1, 1]) k.bar([back + 0.6, r.ceiling - 0.24, s * (W - 1.02)], [front - 1.9, r.ceiling - 0.24, s * (W - 1.02)], 0.017, inside('#e9b913'), 6);

  if (r.cab === 'none') {
    k.box(front, front + 0.05, r.floor, r.ceiling, -W, -0.45, WALL);
    k.box(front, front + 0.05, r.floor, r.ceiling, 0.45, W, WALL);
    k.box(front, front + 0.05, mid + 0.55, r.ceiling, -0.45, 0.45, WALL);
    return k;
  }

  // The windscreen: a frame around one pane or two, leaning back.
  const bus = r.cab === 'bus';
  const lo = bus ? r.floor + 0.78 : r.floor + 0.86;
  const hi = Math.min(r.ceiling - 0.08, r.head + 0.22);
  const nose = r.length / 2 - 0.12;
  const lean = (y: number) => nose - (r.rake * (y - lo)) / (hi - lo);
  const Wn = W * (bus ? 0.97 : 0.86);
  const post = (z: number, t: number, coat = BLACK) => {
    k.quad([lean(lo), lo, z - t], [lean(lo), lo, z + t], [lean(hi), hi, z + t], [lean(hi), hi, z - t], [nose + 3, lo, z], coat);
    for (const s of [-1, 1]) k.quad([lean(lo), lo, z + s * t], [lean(hi), hi, z + s * t], [lean(hi) - 0.09, hi, z + s * t], [lean(lo) - 0.09, lo, z + s * t], [nose, lo, z], coat);
  };
  post(-Wn, 0.05);
  post(Wn, 0.05);
  if (bus) post(0, 0.018);
  // From the edge of the windscreen back to the first side pillar.
  for (const s of [-1, 1]) {
    const out: Coat = WALL;
    k.quad([nose, r.floor, s * Wn], [front, r.floor, s * W], [front, r.sill, s * W], [nose, lo, s * Wn], [0, mid, s * 9], out);
    k.quad([lean(hi), hi, s * Wn], [front, r.head, s * W], [front, r.ceiling, s * W], [lean(hi), r.ceiling, s * Wn], [0, mid, s * 9], out);
  }
  k.quad([lean(hi), hi, -Wn], [lean(hi), hi, Wn], [front - 0.1, r.ceiling, W], [front - 0.1, r.ceiling, -W], [0, 9, 0], DARK);
  k.quad([front, r.ceiling, -W], [lean(hi), hi + 0.02, -Wn], [lean(hi), hi + 0.02, Wn], [front, r.ceiling, W], [0, 9, 0], DARK);

  // Dashboard with its hood, dials and switches.
  const dx = nose - 0.06;
  const dz = bus ? -W * 0.5 : 0;
  const dw = bus ? 0.72 : Wn - 0.1;
  k.box(dx - 0.34, dx, r.floor, lo - 0.02, -Wn, Wn, DARK);
  k.quad([dx - 0.34, lo - 0.02, -Wn], [dx - 0.34, lo - 0.02, Wn], [dx, lo + 0.01, Wn], [dx, lo + 0.01, -Wn], [dx, 0, 0], BLACK);
  k.quad([dx - 0.72, lo - 0.2, dz - dw], [dx - 0.72, lo - 0.2, dz + dw], [dx - 0.3, lo + 0.03, dz + dw], [dx - 0.3, lo + 0.03, dz - dw], [dx - 0.4, 0, dz], BLACK);
  k.box(dx - 0.72, dx - 0.34, r.floor, lo - 0.2, dz - dw, dz + dw, DARK);
  const dial = (z: number, s: number, c: string) => {
    const at = (a: number, b: number): [number, number, number] => [dx - 0.53 + a * 0.42, lo - 0.088 + a * 0.23, z + b];
    k.quad(at(-s, -s), at(-s, s), at(s, s), at(s, -s), [dx - 0.5, 0, z], { c, g: GLOW.dial });
  };
  dial(dz - 0.2, 0.13, '#27455c');
  dial(dz + 0.12, 0.13, '#27455c');
  for (let i = 0; i < 5; i++) dial(dz + 0.34 + i * 0.065, 0.02, ['#d2482f', '#d9a72a', '#4aa564', '#d9d9d9', '#4a7ed0'][i]);

  if (bus) {
    // Steering wheel, nearly flat as in every city bus, on its column.
    const c: [number, number, number] = [dx - 0.78, lo - 0.02, dz];
    const ring = (t: number, q: number): [number, number, number] => [c[0] + Math.cos(t) * q * 0.9, c[1] + Math.cos(t) * q * 0.42, c[2] + Math.sin(t) * q];
    for (let i = 0; i < 26; i++) k.bar(ring((i / 26) * 2 * Math.PI, 0.245), ring(((i + 1) / 26) * 2 * Math.PI, 0.245), 0.017, BLACK, 6);
    for (const t of [0.5, 2.64, 4.71]) k.bar(c, ring(t, 0.24), 0.014, BLACK, 5);
    k.bar([c[0] + 0.02, c[1] - 0.05, c[2]], c, 0.06, BLACK, 8);
    k.bar([c[0] + 0.3, r.floor + 0.2, c[2]], c, 0.035, BLACK, 6);
    // Farebox beside the door, half partition behind the driver, wipers at rest, mirror on its arm.
    k.box(front - 0.55, front - 0.3, r.floor, r.floor + 1.05, 0.02, 0.26, STEEL);
    k.box(front - 0.52, front - 0.33, r.floor + 1.05, r.floor + 1.12, 0.05, 0.23, { c: '#3e6f8c', g: GLOW.dial });
    k.box(front - 1.62, front - 1.58, r.floor, r.floor + 1.25, -W, -0.3, WALL);
    k.bar([front - 1.6, r.floor, -0.3], [front - 1.6, r.ceiling, -0.3], 0.02, inside('#e9b913'), 6);
    for (const z of [-1, 0.1]) k.bar([nose + 0.02, lo + 0.03, z], [nose - 0.02, lo + 0.1, z + 0.75], 0.012, BLACK, 4);
    for (const s of [-1, 1]) {
      k.bar([nose - 0.1, hi - 0.1, s * Wn], [nose + 0.34, hi - 0.3, s * (Wn + 0.3)], 0.02, BLACK, 5);
      k.box(nose + 0.3, nose + 0.36, hi - 0.78, hi - 0.28, s * (Wn + 0.3) - 0.13, s * (Wn + 0.3) + 0.13, BLACK);
    }
  } else {
    // Master controller on the left, brake on the right, two screens.
    k.bar([dx - 0.6, lo - 0.14, dz - 0.52], [dx - 0.66, lo + 0.06, dz - 0.52], 0.02, STEEL, 6);
    k.box(dx - 0.71, dx - 0.61, lo + 0.05, lo + 0.1, dz - 0.57, dz - 0.47, BLACK);
    k.bar([dx - 0.6, lo - 0.14, dz + 0.66], [dx - 0.66, lo + 0.04, dz + 0.66], 0.02, STEEL, 6);
    k.box(dx - 0.7, dx - 0.62, lo + 0.03, lo + 0.07, dz + 0.62, dz + 0.7, inside('#b3261e'));
    k.bar([nose + 0.02, lo + 0.03, 0.1], [nose - 0.03, lo + 0.12, 0.85], 0.012, BLACK, 4);
    k.box(front - 1.8, front - 1.75, r.floor, r.ceiling, -W, -0.42, WALL);
    k.box(front - 1.8, front - 1.75, r.floor, r.ceiling, 0.42, W, WALL);
  }
  return k;
}

/** Cabin wall of an airliner with its row of rounded windows, on the right-hand side. */
export function cabin(k: Kit): Kit {
  const WALL = inside('#dcdcd8'), RIM = inside('#f0f0ec'), SEAT = inside('#2f3b52');
  const Z = 1.83, y0 = 3.1, y1 = 4.75, cy = 3.98;
  for (let i = -9; i <= 9; i++) {
    const cx = -3.6 + i * 0.62;
    const N = 36;
    const hole = (t: number, s: number): [number, number, number] => {
      const c = Math.cos(t), n = Math.sin(t);
      const r = (Math.abs(c) ** 3.2 + Math.abs(n) ** 3.2) ** (-1 / 3.2);
      return [cx + c * r * 0.135 * s, cy + n * r * 0.2 * s, s > 1.01 ? Z : Z + 0.09];
    };
    const edge = (t: number): [number, number, number] => {
      const c = Math.cos(t), n = Math.sin(t);
      const r = Math.min(0.31 / Math.max(1e-6, Math.abs(c)), (n > 0 ? y1 - cy : cy - y0) / Math.max(1e-6, Math.abs(n)));
      return [cx + c * r, cy + n * r, Z];
    };
    for (let j = 0; j < N; j++) {
      const a = (j / N) * 2 * Math.PI + 0.0873, b = ((j + 1) / N) * 2 * Math.PI + 0.0873;
      k.quad(hole(a, 1.18), hole(b, 1.18), edge(b), edge(a), [cx, cy, 9], WALL);
      k.quad(hole(a, 1), hole(b, 1), hole(b, 1.18), hole(a, 1.18), [cx, cy, 9], RIM);
    }
    // Corners between the ring and the cell are covered by a second skin just behind.
    for (const [a, b] of [[-0.31, -0.2], [0.2, 0.31]]) k.box(cx + a, cx + b, y0, y1, Z + 0.004, Z + 0.03, WALL);
    k.box(cx - 0.31, cx + 0.31, cy + 0.3, y1, Z + 0.004, Z + 0.03, WALL);
    k.box(cx - 0.31, cx + 0.31, y0, cy - 0.3, Z + 0.004, Z + 0.03, WALL);
  }
  k.quad([-9.5, y1 - 0.03, Z - 0.01], [2.5, y1 - 0.03, Z - 0.01], [2.5, 5.1, 1], [-9.5, 5.1, 1], [0, 9, 9], WALL);
  k.box(-9.5, 2.5, 5.1, 5.14, -1.8, 1, WALL);
  k.box(-9.5, 2.5, 2.3, 2.35, -1.8, 1.85, inside('#3c4148'));
  k.box(-9.5, 2.5, 2.3, y0, Z, Z + 0.03, inside('#b9bab6'));
  for (let x = -8.9; x < 2; x += 0.8) for (const z of [0.62, 1.12]) {
    k.box(x, x + 0.46, 2.75, 2.85, z + 0.02, z + 0.46, SEAT);
    k.box(x - 0.1, x, 2.8, 3.72, z + 0.02, z + 0.46, SEAT);
    k.box(x - 0.09, x + 0.01, 3.72, 3.92, z + 0.09, z + 0.39, inside('#c9ccd0'));
  }
  return k;
}

/** Flight deck: glareshield, screens, and the posts between the windows. */
export function cockpit(): Kit {
  const k = new Kit();
  const TRIM = inside('#6d7276');
  const post = (a: [number, number, number], b: [number, number, number], r: number) => k.bar(a, b, r, DARK, 6);
  const low = [[16.9, 3.98, -1.22], [17.75, 3.92, -0.62], [17.98, 3.9, 0], [17.75, 3.92, 0.62], [16.9, 3.98, 1.22]] as [number, number, number][];
  const top = [[16.35, 4.66, -0.98], [16.85, 4.68, -0.5], [16.98, 4.7, 0], [16.85, 4.68, 0.5], [16.35, 4.66, 0.98]] as [number, number, number][];
  low.forEach((p, i) => {
    post(p, top[i], i === 2 ? 0.035 : 0.05);
    if (!i) return;
    post(low[i - 1], p, 0.04);
    post(top[i - 1], top[i], 0.05);
    k.quad(low[i - 1], p, [p[0], 2.7, p[2]], [low[i - 1][0], 2.7, low[i - 1][2]], [19, 3, 0], TRIM);
    k.quad(top[i - 1], top[i], [15, 4.95, top[i][2] * 0.6], [15, 4.95, top[i - 1][2] * 0.6], [16, 9, 0], TRIM);
  });
  for (const s of [-1, 1]) {
    k.quad([16.9, 3.98, s * 1.22], [14.8, 3.98, s * 1.5], [14.8, 2.6, s * 1.5], [16.9, 2.6, s * 1.22], [16, 3, s * 9], TRIM);
    k.quad([16.35, 4.66, s * 0.98], [14.8, 4.7, s * 1.2], [14.8, 5, 0], [16, 5, 0], [16, 9, 0], TRIM);
    post([15.7, 3.98, s * 1.38], [15.6, 4.68, s * 1.09], 0.05);
    post([14.8, 3.98, s * 1.5], [16.9, 3.98, s * 1.22], 0.04);
  }
  // Glareshield over a row of screens.
  k.quad([17.1, 3.72, -1.05], [17.1, 3.72, 1.05], [17.8, 3.84, 0.7], [17.8, 3.84, -0.7], [17, 0, 0], BLACK);
  k.box(17.08, 17.14, 3.64, 3.72, -1.05, 1.05, BLACK);
  k.quad([17.16, 3.68, -1], [17.16, 3.68, 1], [16.98, 3.12, 1], [16.98, 3.12, -1], [19, 3, 0], DARK);
  for (const [z, c] of [[-0.78, '#2b5f8c'], [-0.42, '#1d3b2c'], [0, '#23323d'], [0.42, '#1d3b2c'], [0.78, '#2b5f8c']] as const) k.quad([17.12, 3.6, z - 0.15], [17.12, 3.6, z + 0.15], [17.03, 3.3, z + 0.15], [17.03, 3.3, z - 0.15], [19, 3, z], { c, g: GLOW.dial });
  k.box(16, 17, 2.7, 3.1, -0.22, 0.22, DARK);
  return k;
}

const base = { doors: [] as [number, number][], wall: '#c9ccca' };
export const ROOMS = {
  busRoom: () => room({ ...base, length: 12.2, width: 2.55, floor: 0.38, ceiling: 2.78, sill: 1.3, head: 2.42, pitch: 1.55, doors: [[0.75, 1.95], [6.5, 7.8]], cab: 'bus', nose: 0.95, rake: 0.3, seat: '#2c4a78' }),
  dartRoom: () => room({ ...base, length: 13.2, width: 2.7, floor: 1, ceiling: 3.25, sill: 1.75, head: 2.85, pitch: 1.7, doors: [[4.2, 5.5], [9, 10.3]], cab: 'train', nose: 1.3, rake: 0.7, seat: '#3d5a3f' }),
  houstonRoom: () => room({ ...base, length: 10.6, width: 2.65, floor: 0.4, ceiling: 2.95, sill: 1.2, head: 2.55, pitch: 1.9, doors: [[5.4, 6.7]], cab: 'train', nose: 1.7, rake: 1.2, seat: '#7a2b30' }),
  tramRoom: () => room({ ...base, length: 7, width: 2.5, floor: 0.4, ceiling: 2.95, sill: 1.2, head: 2.55, pitch: 1.8, cab: 'train', nose: 1.4, rake: 0.9, seat: '#2c4a78' }),
  trolleyRoom: () => room({ ...base, length: 13.4, width: 2.5, floor: 0.95, ceiling: 3.2, sill: 1.75, head: 2.75, pitch: 0.85, cab: 'train', nose: 0.9, rake: 0.05, seat: '#7b5a35', wall: '#8a6238' }),
  stadlerRoom: () => room({ ...base, length: 20, width: 2.95, floor: 0.65, ceiling: 3.1, sill: 1.5, head: 2.65, pitch: 1.95, doors: [[7, 8.4], [14.4, 15.8]], cab: 'train', nose: 2.2, rake: 1.5, seat: '#33507e' }),
  locoRoom: () => room({ ...base, length: 20.5, width: 3, floor: 1.75, ceiling: 4.05, sill: 2.35, head: 3.2, pitch: 1.4, cab: 'train', nose: 1.6, rake: 0.9, seat: '#33507e', wall: '#8b9088' }),
  bilevelRoom: () => room({ ...base, length: 25.6, width: 3, floor: 2.2, ceiling: 4.5, sill: 2.75, head: 3.4, pitch: 1.95, cab: 'none', nose: 0.3, rake: 0, seat: '#35527c' }),
  superlinerRoom: () => room({ ...base, length: 25.9, width: 3.1, floor: 2.45, ceiling: 4.6, sill: 3.1, head: 3.85, pitch: 2.2, cab: 'none', nose: 0.3, rake: 0, seat: '#3b4a63' }),
};
