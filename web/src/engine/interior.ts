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
    for (const s of [-1, 1]) k.box(x - 0.07, x + 0.07, r.sill, r.head, s * (W - 0.02), s * (W + 0.03), DARK);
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
  post(-Wn, 0.07);
  post(Wn, 0.07);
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
