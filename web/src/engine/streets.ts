/**
 * Turns a street tile into geometry. Runs in the city worker. Metres from the tile's north-west corner:
 * x east, y up, z south. "Right" is always the right-hand side of someone travelling along the line.
 */
import { FLAG, KLASS, ROAD_UNITS, signalCross, type RoadTile, type TileEdge } from '../../../shared/roads.ts';

/** What a piece of ground is made of. The ground shader paints accordingly. */
export const KIND = { walk: 0, asphalt: 1, concrete: 2, dirt: 3, ballast: 4, slab: 5, kerb: 6, paving: 7, white: 10, whiteDash: 11, yellow: 12, yellowDash: 13, zebra: 14, arrow: 20 } as const;

export interface Surface {
  position: Float32Array;
  /** Across and along the strip in metres, material, half width. */
  data: Float32Array;
  index: Uint32Array;
}

export interface Solid {
  position: Float32Array;
  normal: Int8Array;
  color: Uint8Array;
  index: Uint32Array;
}

export interface Streets {
  /** Painted on the ground in three coats: pavements, roadways, markings. */
  flat: Surface[];
  /** The same for everything on ramps and bridges, which needs depth. */
  high: Surface[];
  solid: Solid;
  /** x, y, z, heading, arm for each lamp post. */
  lamps: Float32Array;
  /** x, y, z, heading, arm length, lanes, clock, cross direction for each signal mast. */
  signals: Float32Array;
  /** x, y, z, heading for each stop sign. */
  signs: Float32Array;
  /** x, y, z, heading for each bus stop. */
  poles: Float32Array;
}

export interface P3 {
  x: number;
  y: number;
  z: number;
}

export interface Line {
  e: TileEdge;
  k: number;
  flags: number;
  hw: number;
  p: P3[];
  /** Unit normal to the right at each point, lengthened at bends so that strips keep their width. */
  n: [number, number][];
  cum: number[];
  len: number;
}

class Strip {
  position: number[] = [];
  data: number[] = [];
  index: number[] = [];
  vertex(x: number, y: number, z: number, u: number, v: number, kind: number, hw: number): number {
    this.position.push(x, y, z);
    this.data.push(u, v, kind, hw);
    return this.position.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    this.index.push(a, b, c);
  }
  done(): Surface {
    return { position: new Float32Array(this.position), data: new Float32Array(this.data), index: new Uint32Array(this.index) };
  }
}

class Body {
  position: number[] = [];
  normal: number[] = [];
  color: number[] = [];
  index: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], col: number[]) {
    const i = this.position.length / 3;
    this.position.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k++) {
      this.normal.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127), 0);
      this.color.push(col[0], col[1], col[2], 255);
    }
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** Upright box turned to a heading: half length along it, half width across. */
  box(x: number, z: number, y0: number, y1: number, ux: number, uz: number, a: number, b: number, col: number[]) {
    const p = (s: number, t: number, y: number) => [x + ux * a * s - uz * b * t, y, z + uz * a * s + ux * b * t];
    this.quad(p(1, -1, y0), p(1, 1, y0), p(1, 1, y1), p(1, -1, y1), [ux, 0, uz], col);
    this.quad(p(-1, 1, y0), p(-1, -1, y0), p(-1, -1, y1), p(-1, 1, y1), [-ux, 0, -uz], col);
    this.quad(p(1, 1, y0), p(-1, 1, y0), p(-1, 1, y1), p(1, 1, y1), [-uz, 0, ux], col);
    this.quad(p(-1, -1, y0), p(1, -1, y0), p(1, -1, y1), p(-1, -1, y1), [uz, 0, -ux], col);
    this.quad(p(-1, -1, y1), p(1, -1, y1), p(1, 1, y1), p(-1, 1, y1), [0, 1, 0], col);
  }
  done(): Solid {
    return { position: new Float32Array(this.position), normal: new Int8Array(this.normal), color: new Uint8Array(this.color), index: new Uint32Array(this.index) };
  }
}

const CONCRETE = [178, 172, 160];
const WALL = [186, 178, 163];
const STEEL = [138, 134, 130];
const RAIL_SIDE = [92, 72, 58];
const POLE = [104, 108, 110];
const WIRE = [48, 50, 52];
/** A strip counts as raised from this height on. */
const RAISED = 0.22;

export function decode(tile: RoadTile, size: number): Line[] {
  const s = size / ROAD_UNITS;
  return tile.e.map((e) => {
    const p: P3[] = [];
    let x = 0, y = 0, h = 0;
    for (let i = 0; i < e[12].length; i += 3) {
      x += e[12][i];
      y += e[12][i + 1];
      h += e[12][i + 2];
      p.push({ x: x * s, y: h / 100, z: y * s });
    }
    return prepare(e, p);
  });
}

function prepare(e: TileEdge, p: P3[]): Line {
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
  const dir = p.slice(1).map((b, i): [number, number] => {
    const l = cum[i + 1] - cum[i] || 1;
    return [(b.x - p[i].x) / l, (b.z - p[i].z) / l];
  });
  const n = p.map((_, i): [number, number] => {
    const a = dir[Math.max(0, i - 1)], b = dir[Math.min(dir.length - 1, i)];
    const nx = -a[1] - b[1], nz = a[0] + b[0];
    const l = Math.hypot(nx, nz);
    if (l < 0.2) return [-b[1], b[0]];
    const m = 1 / Math.max(0.55, l / 2);
    return [(nx / l) * m, (nz / l) * m];
  });
  return { e, k: e[0], flags: e[1], hw: e[5] / 100, p, n, cum, len: cum[cum.length - 1] };
}

/** Finds roads near a point. */
export class Finder {
  private cells = new Map<number, [Line, number][]>();
  private static C = 24;
  constructor(lines: Line[]) {
    for (const l of lines) for (let i = 1; i < l.p.length; i++) {
      const a = l.p[i - 1], b = l.p[i];
      const x0 = Math.floor((Math.min(a.x, b.x) - l.hw) / Finder.C), x1 = Math.floor((Math.max(a.x, b.x) + l.hw) / Finder.C);
      const y0 = Math.floor((Math.min(a.z, b.z) - l.hw) / Finder.C), y1 = Math.floor((Math.max(a.z, b.z) + l.hw) / Finder.C);
      if ((x1 - x0) * (y1 - y0) > 3000) continue;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = x * 4001 + y;
        const c = this.cells.get(k);
        if (c) c.push([l, i]);
        else this.cells.set(k, [[l, i]]);
      }
    }
  }
  /** True when `test` accepts any road near the point: distance to its middle, its height there, and the road. */
  some(x: number, z: number, test: (d: number, y: number, l: Line) => boolean): boolean {
    for (const [l, i] of this.cells.get(Math.floor(x / Finder.C) * 4001 + Math.floor(z / Finder.C)) ?? []) {
      const a = l.p[i - 1], b = l.p[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      if (test(Math.hypot(x - a.x - dx * t, z - a.z - dz * t), a.y + (b.y - a.y) * t, l)) return true;
    }
    return false;
  }
}

const at = (l: Line, d: number): { x: number; y: number; z: number; nx: number; nz: number } => {
  let i = 0;
  while (i < l.cum.length - 2 && l.cum[i + 1] < d) i++;
  const f = Math.min(1, Math.max(0, (d - l.cum[i]) / (l.cum[i + 1] - l.cum[i] || 1)));
  const a = l.p[i], b = l.p[i + 1];
  const g = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, nx: -(b.z - a.z) / g, nz: (b.x - a.x) / g };
};

export function pave(tile: RoadTile, size: number, stops: [number, number][]): { streets: Streets; lines: Line[]; find: Finder } {
  const lines = decode(tile, size);
  const find = new Finder(lines);
  const flat = [new Strip(), new Strip(), new Strip()];
  const high = [new Strip(), new Strip(), new Strip()];
  const solid = new Body();
  const town = tile.urban > 45;
  const core = tile.urban > 230;

  /** A strip between two distances to the right of the line, from a to b metres along it. */
  const strip = (l: Line, coat: number, r0: number, r1: number, kind: number, a = 0, b = l.len, own?: { hw: number; v0: number }) => {
    if (b - a < 0.05) return;
    const out: { x: number; y: number; z: number; nx: number; nz: number; d: number }[] = [{ ...at(l, a), d: a }];
    if (a <= 0) Object.assign(out[0], { nx: l.n[0][0], nz: l.n[0][1] });
    for (let i = 1; i < l.p.length - 1; i++) if (l.cum[i] > a + 0.02 && l.cum[i] < b - 0.02) out.push({ ...l.p[i], nx: l.n[i][0], nz: l.n[i][1], d: l.cum[i] });
    out.push({ ...at(l, b), d: b });
    for (let i = 1; i < out.length; i++) {
      const p = out[i - 1], q = out[i];
      const up = p.y > RAISED || q.y > RAISED;
      const s = (up ? high : flat)[coat];
      const v = (o: (typeof out)[0], r: number) => s.vertex(o.x + o.nx * r, up ? o.y : 0, o.z + o.nz * r, r, o.d - (own?.v0 ?? 0), kind, own?.hw ?? l.hw);
      const i0 = v(p, r0), i1 = v(p, r1), i2 = v(q, r1), i3 = v(q, r0);
      s.tri(i0, i1, i2);
      s.tri(i0, i2, i3);
    }
  };
  const mark = (l: Line, r: number, kind: number, a: number, b: number, w = 0.13) => strip(l, 2, r - w / 2, r + w / 2, kind, a, b);
  /** A wall or beam that follows the line. */
  const beam = (l: Line, r0: number, r1: number, y0: (y: number) => number, y1: (y: number) => number, col: number[], when: (i: number) => boolean, clear = false) => {
    for (let i = 1; i < l.p.length; i++) {
      if (!when(i)) continue;
      const cuts = clear ? Math.max(1, Math.ceil((l.cum[i] - l.cum[i - 1]) / 7)) : 1;
      for (let c = 0; c < cuts; c++) {
        const mixed = (f: number) => {
          const a = l.p[i - 1], b = l.p[i];
          return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, nx: l.n[i - 1][0] + (l.n[i][0] - l.n[i - 1][0]) * f, nz: l.n[i - 1][1] + (l.n[i][1] - l.n[i - 1][1]) * f };
        };
        const p = mixed(c / cuts), q = mixed((c + 1) / cuts);
        if (clear) {
          // No barrier may stand across a lane that joins or leaves here.
          const m = (r0 + r1) / 2;
          const x = (p.x + q.x) / 2 + ((p.nx + q.nx) / 2) * m, z = (p.z + q.z) / 2 + ((p.nz + q.nz) / 2) * m, y = (p.y + q.y) / 2;
          if (find.some(x, z, (d, h, o) => o !== l && d < o.hw + 0.4 && Math.abs(h - y) < 2.4)) continue;
        }
        const g = (o: typeof p, r: number, y: number) => [o.x + o.nx * r, y, o.z + o.nz * r];
        const n = [p.nx, 0, p.nz], m = [-p.nx, 0, -p.nz];
        const lo = Math.min(r0, r1), hi = Math.max(r0, r1);
        solid.quad(g(p, hi, y0(p.y)), g(q, hi, y0(q.y)), g(q, hi, y1(q.y)), g(p, hi, y1(p.y)), n, col);
        solid.quad(g(q, lo, y0(q.y)), g(p, lo, y0(p.y)), g(p, lo, y1(p.y)), g(q, lo, y1(q.y)), m, col);
        solid.quad(g(p, lo, y1(p.y)), g(p, hi, y1(p.y)), g(q, hi, y1(q.y)), g(q, lo, y1(q.y)), [0, 1, 0], col);
      }
    }
  };
  const lifted = (l: Line) => (i: number) => l.p[i].y > RAISED || l.p[i - 1].y > RAISED;

  const lamps: number[] = [];
  for (const l of lines) {
    const [k, flags, f, b, c] = l.e;
    const lw = l.e[6] / 100;
    const rail = k >= KLASS.rail;
    const { hw } = l;
    const bridge = (flags & FLAG.bridge) !== 0;
    const raised = l.p.some((p) => p.y > RAISED);

    if (raised) {
      const up = lifted(l);
      const edge = hw + (rail ? 0.5 : 0.1);
      if (bridge) {
        // Deck, girders, parapets, and a pier wherever nothing runs below.
        beam(l, -edge - 0.35, edge + 0.35, (y) => Math.max(0, y - 1.1), (y) => y - 0.06, CONCRETE, up);
        under(l, edge + 0.35);
        for (const s of [-1, 1]) beam(l, s * edge, s * (edge + 0.35), (y) => Math.max(0, y - 1.1), (y) => y + (rail ? 0.5 : 0.95), WALL, up, true);
        for (let d = 14; d < l.len - 8; d += 27) {
          const o = at(l, d);
          if (o.y < 3.2) continue;
          const ux = o.nz, uz = -o.nx;
          for (const r of hw > 5.5 ? [-hw * 0.55, hw * 0.55] : [0]) {
            const x = o.x + o.nx * r, z = o.z + o.nz * r;
            if (find.some(x, z, (q, y, e) => e !== l && y < o.y - 2 && q < e.hw + 1.2)) continue;
            solid.box(x, z, 0, o.y - 1.7, ux, uz, 0.65, 0.65, CONCRETE);
          }
          solid.box(o.x, o.z, o.y - 1.8, o.y - 1.05, ux, uz, 0.75, hw * 0.92, CONCRETE);
        }
      } else {
        for (const s of [-1, 1]) {
          beam(l, s * edge, s * (edge + 0.3), () => 0, (y) => y + (l.k <= KLASS.trunk || l.k === KLASS.ramp ? 0.85 : 0.05), WALL, up, true);
          beam(l, s * (edge - 0.02), s * edge, () => 0, (y) => y - 0.03, WALL, up);
        }
      }
    }

    if (rail) {
      const embedded = (flags & FLAG.embedded) !== 0;
      if (embedded) strip(l, 1, -1.65, 1.65, KIND.slab);
      else strip(l, 0, -hw, hw, KIND.ballast);
      const top = embedded ? 0.03 : 0.17;
      for (const r of [-0.7555, 0.7555]) beam(l, r - 0.036, r + 0.036, (y) => y + (embedded ? 0 : 0.02), (y) => y + top, STEEL, () => true);
      if (!embedded) for (const r of [-0.7555, 0.7555]) beam(l, r - 0.07, r + 0.07, (y) => y, (y) => y + 0.05, RAIL_SIDE, () => true);
      if (flags & FLAG.wired) wires(l);
      continue;
    }

    const road = flags & FLAG.concrete ? KIND.concrete : flags & FLAG.dirt ? KIND.dirt : KIND.asphalt;
    if (town && flags & FLAG.walk && !bridge) strip(l, 0, -hw - 3.2, hw + 3.2, core ? KIND.paving : KIND.walk);
    strip(l, 1, -hw, hw, road);

    if (k <= KLASS.ramp && !(flags & FLAG.dirt)) {
      const c0 = l.e[8], c1 = l.e[10];
      const from = l.e[7] / 10 + (c0 & 4 ? 4 : 0);
      const to = l.len - l.e[9] / 10 - (c1 & 4 ? 4 : 0);
      if (to - from > 5) {
        const T = (f + b + c) * lw;
        const left = -T / 2;
        const line = (r: number, a = from, z = to) => mark(l, r, KIND.whiteDash, a, z);
        // Nobody changes lanes in the last stretch before a signal: the line turns solid there.
        const lane = (r: number, toward: 0 | 1) => {
          const solidTo = 28;
          const near = toward ? (c1 & 3) === 1 : (c0 & 3) === 1;
          if (!near || to - from < solidTo * 1.6) return line(r);
          if (toward) {
            line(r, from, to - solidTo);
            mark(l, r, KIND.white, to - solidTo, to);
          } else {
            mark(l, r, KIND.white, from, from + solidTo);
            line(r, from + solidTo, to);
          }
        };
        if (flags & FLAG.oneway) {
          for (let i = 1; i < f; i++) lane(left + i * lw, 1);
          if (k <= KLASS.trunk || k === KLASS.ramp) {
            mark(l, left - 0.05, KIND.yellow, from, to);
            mark(l, -left + 0.05, KIND.white, from, to);
          }
        } else {
          const mid = left + b * lw;
          for (let i = 1; i < b; i++) lane(left + i * lw, 0);
          for (let i = 1; i < f; i++) lane(mid + (c + i) * lw, 1);
          if (c) {
            const far = mid + c * lw;
            mark(l, mid - 0.12, KIND.yellow, from, to);
            mark(l, mid + 0.12, KIND.yellowDash, from, to);
            mark(l, far + 0.12, KIND.yellow, from, to);
            mark(l, far - 0.12, KIND.yellowDash, from, to);
          } else if (f + b > 1) for (const s of [-0.12, 0.12]) mark(l, mid + s, KIND.yellow, from, to);
          if (k <= KLASS.trunk || !town) for (const s of [-1, 1]) mark(l, s * (T / 2 + 0.05), KIND.white, from, to);
        }
        const turn = l.e[11];
        if (turn && to - from > 24) {
          const parts = turn.split('|');
          const first = flags & FLAG.oneway ? left : left + (b + c) * lw;
          parts.slice(-(f + (c ? 1 : 0))).forEach((t, i, all) => {
            const code = (/left/.test(t) ? 1 : 0) + (/through/.test(t) ? 2 : 0) + (/right/.test(t) ? 4 : 0);
            if (!code) return;
            const r = first + (i - (all.length > f ? 1 : 0) + 0.5) * lw;
            strip(l, 2, r - 0.95, r + 0.95, KIND.arrow + code, to - 9.5, to - 5.7, { hw: r, v0: to - 7.6 });
          });
        }
      }
    }
    // Stop lines and crosswalks at both ends, on the half of the street that arrives there.
    for (const far of [0, 1] as const) {
      const ctl = l.e[far ? 10 : 8];
      const trim = l.e[far ? 9 : 7] / 10;
      if (!ctl) continue;
      const span = (a: number, z: number): [number, number] => (far ? [l.len - z, l.len - a] : [a, z]);
      if (ctl & 4) strip(l, 2, -hw + 0.3, hw - 0.3, KIND.zebra, ...span(trim + 0.4, trim + 3.1));
      if (!(ctl & 3) || (flags & FLAG.dirt) || (l.k === KLASS.street && !town)) continue;
      const T = (f + b + c) * lw;
      const mid = -T / 2 + (b + c / 2) * lw;
      const [r0, r1] = flags & FLAG.oneway ? [-hw + 0.3, hw - 0.3] : far ? [mid + 0.2, hw - 0.3] : [-hw + 0.3, mid - 0.2];
      const d = trim + (ctl & 4 ? 4 : 0.3);
      strip(l, 2, r0, r1, KIND.white, ...span(d, d + 0.45));
    }

    // Lamp posts along the kerb, on alternating sides, on the main roads and in town.
    if (k <= KLASS.street && k !== KLASS.ramp && (town || k <= KLASS.secondary)) {
      const pitch = k === KLASS.street ? 62 : 46;
      let side = l.len > 200 ? 1 : (Math.round(l.p[0].x) & 1) * 2 - 1;
      for (let d = Math.max(pitch / 2, l.e[7] / 10 + 6); d < l.len - 8; d += pitch) {
        side = flags & FLAG.oneway ? 1 : -side;
        const o = at(l, d);
        const r = side * (hw + 0.8);
        const x = o.x + o.nx * r, z = o.z + o.nz * r;
        if (x < 0 || z < 0 || x >= size || z >= size) continue;
        if (find.some(x, z, (q, y, e) => e !== l && q < e.hw + 0.4 && Math.abs(y - o.y) < 3)) continue;
        lamps.push(x, o.y, z, Math.atan2(-o.nx * side, o.nz * side), k === KLASS.street ? 1.6 : 2.6);
      }
    }
    if (k === KLASS.motorway && flags & FLAG.oneway && !raised) {
      const near = at(l, l.len / 2);
      // The barrier between the two halves of a freeway.
      if (find.some(near.x - near.nx * (hw + 4), near.z - near.nz * (hw + 4), (d, _, o) => o !== l && o.k === KLASS.motorway && d < o.hw + 9)) beam(l, -hw - 0.45, -hw - 0.05, () => 0, () => 0.85, WALL, () => true, true);
    }
  }

  /** Underside of a deck. */
  function under(l: Line, r: number) {
    for (let i = 1; i < l.p.length; i++) {
      if (l.p[i].y < 2 && l.p[i - 1].y < 2) continue;
      const p = l.p[i - 1], q = l.p[i], m = l.n[i - 1], n = l.n[i];
      solid.quad([p.x - m[0] * r, p.y - 1.1, p.z - m[1] * r], [q.x - n[0] * r, q.y - 1.1, q.z - n[1] * r], [q.x + n[0] * r, q.y - 1.1, q.z + n[1] * r], [p.x + m[0] * r, p.y - 1.1, p.z + m[1] * r], [0, -1, 0], CONCRETE);
    }
  }

  /** Contact wire, messenger wire, and a mast with a bracket every forty metres. */
  function wires(l: Line) {
    for (const [y, t] of [[5.6, 0.018], [6.7, 0.022]]) {
      for (let i = 1; i < l.p.length; i++) {
        const p = l.p[i - 1], q = l.p[i], n = l.n[i - 1];
        solid.quad([p.x, p.y + y - t, p.z], [q.x, q.y + y - t, q.z], [q.x, q.y + y + t, q.z], [p.x, p.y + y + t, p.z], [n[0], 0, n[1]], WIRE);
        solid.quad([p.x - n[0] * t, p.y + y, p.z - n[1] * t], [q.x - n[0] * t, q.y + y, q.z - n[1] * t], [q.x + n[0] * t, q.y + y, q.z + n[1] * t], [p.x + n[0] * t, p.y + y, p.z + n[1] * t], [0, 1, 0], WIRE);
      }
    }
    for (let d = 20; d < l.len; d += 40) {
      const o = at(l, d);
      const r = [2.55, -2.55, 3.4, -3.4].find((s) => !find.some(o.x + o.nx * s, o.z + o.nz * s, (q, y, e) => e !== l && q < (e.k >= KLASS.rail ? 1.9 : e.hw + 0.3) && Math.abs(y - o.y) < 3));
      if (r === undefined) continue;
      const ux = o.nz, uz = -o.nx;
      solid.box(o.x + o.nx * r, o.z + o.nz * r, o.y, o.y + 7.4, ux, uz, 0.11, 0.11, POLE);
      const s = r / 2;
      for (const y of [5.75, 6.75]) solid.box(o.x + o.nx * s, o.z + o.nz * s, o.y + y, o.y + y + 0.07, ux, uz, 0.035, Math.abs(r) / 2, POLE);
    }
  }

  const signals: number[] = [];
  const signs: number[] = [];
  const unit = size / ROAD_UNITS;
  for (const [ux, uy, uh, seed, axis, raw] of tile.j) {
    const X = ux * unit, Z = uy * unit, Y = uh / 100;
    const arms = raw.map(([a, w, k, flags, trim, end]) => ({ a: a / 1000, dx: Math.sin(a / 1000), dz: -Math.cos(a / 1000), hw: w / 100, k, flags, trim: trim / 10, end })).sort((p, q) => p.a - q.a);
    const up = Y > RAISED;
    const roadway = (up ? high : flat)[1];
    const footway = (up ? high : flat)[0];
    const y = up ? Y : 0;
    const kind = (f: number) => (f & FLAG.concrete ? KIND.concrete : f & FLAG.dirt ? KIND.dirt : KIND.asphalt);

    if (arms.length === 1) {
      // A dead end in a Texas subdivision is a round place to turn a pickup.
      if (!town || arms[0].k !== KLASS.street) continue;
      const cx = X - arms[0].dx * 3, cz = Z - arms[0].dz * 3;
      disc(footway, cx, y, cz, 11.6, KIND.walk, 9);
      disc(roadway, cx, y, cz, 9, kind(arms[0].flags), 40);
      continue;
    }
    for (let i = 0; i < arms.length; i++) {
      const p = arms[i], q = arms[(i + 1) % arms.length];
      let gap = q.a - p.a;
      if (gap <= 0) gap += 2 * Math.PI;
      if (gap > 3.2) {
        // The outside of a bend.
        const r = Math.min(p.hw, q.hw);
        const n = Math.ceil((gap - Math.PI) / 0.25) + 1;
        const v0 = roadway.vertex(X, y, Z, 0, 0, kind(p.flags), 40);
        let last = -1;
        for (let s = 0; s <= n; s++) {
          const t = p.a + Math.PI / 2 + ((gap - Math.PI) * s) / n;
          const v = roadway.vertex(X + Math.sin(t) * r, y, Z - Math.cos(t) * r, 0, 0, kind(p.flags), 40);
          if (last >= 0) roadway.tri(v0, last, v);
          last = v;
        }
        continue;
      }
      if (gap < 0.45 || gap > 2.85) continue;
      // Where the right edge of one street meets the left edge of the next, the kerb goes round in a curve.
      const px = -p.dz, pz = p.dx, qx = q.dz, qz = -q.dx;
      const ax = X + px * p.hw, az = Z + pz * p.hw, bx = X + qx * q.hw, bz = Z + qz * q.hw;
      const den = p.dx * q.dz - p.dz * q.dx;
      if (Math.abs(den) < 0.2) continue;
      const t = ((bx - ax) * q.dz - (bz - az) * q.dx) / den;
      const cx = ax + p.dx * t, cz = az + p.dz * t;
      const small = p.k === KLASS.service || q.k === KLASS.service;
      const r = Math.min(9, (small ? 2.5 : p.k <= KLASS.secondary || q.k <= KLASS.secondary ? 6.5 : 4.5) / Math.tan(gap / 2));
      const A = [cx + p.dx * r, cz + p.dz * r], B = [cx + q.dx * r, cz + q.dz * r];
      const mat = kind(p.flags & q.flags);
      const v0 = roadway.vertex(cx, y, cz, 0, 0, mat, 40);
      let last = -1;
      let edge: number[] | null = null;
      const N = small ? 4 : 7;
      for (let s = 0; s <= N; s++) {
        const f = s / N;
        const x = A[0] * (1 - f) ** 2 + cx * 2 * f * (1 - f) + B[0] * f * f;
        const z = A[1] * (1 - f) ** 2 + cz * 2 * f * (1 - f) + B[1] * f * f;
        const v = roadway.vertex(x, y, z, 0, 0, mat, 40);
        if (last >= 0) roadway.tri(v0, last, v);
        last = v;
        if (town && p.flags & q.flags & FLAG.walk) {
          const ox = x - cx, oz = z - cz, ol = Math.hypot(ox, oz) || 1;
          const now = [x, z, x + (ox / ol) * 0.24, z + (oz / ol) * 0.24];
          if (edge) {
            const m = (up ? high : flat)[1];
            const w = [m.vertex(edge[0], y, edge[1], 0, 0, KIND.kerb, 1), m.vertex(edge[2], y, edge[3], 0, 0, KIND.kerb, 1), m.vertex(now[2], y, now[3], 0, 0, KIND.kerb, 1), m.vertex(now[0], y, now[1], 0, 0, KIND.kerb, 1)];
            m.tri(w[0], w[1], w[2]);
            m.tri(w[0], w[2], w[3]);
          }
          edge = now;
        }
      }
    }

    if (seed) {
      const reach = Math.max(...arms.map((a) => a.trim));
      for (const a of arms) {
        const oneway = (a.flags & FLAG.oneway) !== 0;
        if ((oneway && a.end === 0) || a.k === KLASS.service || !a.trim) continue;
        // The mast stands across the junction, on the right of the driver who waits for it.
        const ex = -a.dx, ez = -a.dz, rx = -ez, rz = ex;
        const x = X + ex * (reach + 1) + rx * (a.hw + 1.4), z = Z + ez * (reach + 1) + rz * (a.hw + 1.4);
        if (find.some(x, z, (d, h, l) => l.k < KLASS.rail && d < l.hw + 0.2 && Math.abs(h - y) < 3)) continue;
        signals.push(x, y, z, Math.atan2(ex, -ez), oneway ? a.hw * 1.5 : a.hw + 0.6, Math.max(1, Math.min(4, Math.round((oneway ? a.hw * 2 : a.hw) / 3.6))), seed, signalCross(axis / 1000, a.a) ? 1 : 0);
      }
    }
  }

  function disc(s: Strip, x: number, y: number, z: number, r: number, kind: number, hw: number) {
    const N = 22;
    const c = s.vertex(x, y, z, 0, 0, kind, hw);
    const ring = Array.from({ length: N }, (_, i) => s.vertex(x + Math.cos((i / N) * 2 * Math.PI) * r, y, z + Math.sin((i / N) * 2 * Math.PI) * r, kind === KIND.walk ? r : 0, 0, kind, hw));
    for (let i = 0; i < N; i++) s.tri(c, ring[i], ring[(i + 1) % N]);
  }

  for (const l of lines) {
    if (l.k >= KLASS.rail || !town) continue;
    for (const far of [0, 1]) {
      if ((l.e[far ? 10 : 8] & 3) !== 2 || l.k === KLASS.service) continue;
      const o = at(l, far ? l.len - l.e[9] / 10 - 0.6 : l.e[7] / 10 + 0.6);
      const s = far ? 1 : -1;
      signs.push(o.x + o.nx * s * (l.hw + 0.9), o.y, o.z + o.nz * s * (l.hw + 0.9), Math.atan2(o.nz * s, o.nx * s));
    }
  }

  const poles: number[] = [];
  for (const [x, z] of stops) {
    let best = { d: 40, l: null as Line | null };
    find.some(x, z, (d, _, l) => {
      if (l.k < KLASS.rail && l.k !== KLASS.motorway && l.k !== KLASS.service && d < best.d) best = { d, l };
      return false;
    });
    const l = best.l;
    if (!l) {
      poles.push(x, 0, z, 0);
      continue;
    }
    let near = { d: Infinity, s: 0 };
    for (let s = 0; s <= l.len; s += 2) {
      const o = at(l, s);
      const d = Math.hypot(o.x - x, o.z - z);
      if (d < near.d) near = { d, s };
    }
    const o = at(l, near.s);
    const side = l.flags & FLAG.oneway ? 1 : Math.sign((x - o.x) * o.nx + (z - o.z) * o.nz) || 1;
    // Facing the traffic that stops here.
    poles.push(o.x + o.nx * side * (l.hw + 0.95), o.y, o.z + o.nz * side * (l.hw + 0.95), Math.atan2(o.nz * side, o.nx * side));
  }

  return {
    lines, find,
    streets: { flat: flat.map((s) => s.done()), high: high.map((s) => s.done()), solid: solid.done(), lamps: new Float32Array(lamps), signals: new Float32Array(signals), signs: new Float32Array(signs), poles: new Float32Array(poles) },
  };
}
