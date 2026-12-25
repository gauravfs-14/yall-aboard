/**
 * Turns one zoom 14 vector tile into 3D geometry: buildings, pitched roofs, trees and water.
 * Everything is measured in metres from the tile's north-west corner: x east, y up, z south.
 */
import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { PbfReader } from 'pbf';
import { unpack } from '../unpack.ts';
import { FLAG, KLASS, ROAD_UNITS, type RoadTile, type TileEdge } from '../../../shared/roads.ts';
import { pave, surroundings, within, type Streets } from './streets.ts';

export interface CityTile {
  key: string;
  /** Building mesh: position, normal, colour, and facade data (u, v, height, seed). */
  position: Float32Array;
  normal: Int8Array;
  color: Uint8Array;
  facade: Float32Array;
  index: Uint32Array;
  water: Float32Array;
  waterIndex: Uint32Array;
  streets: Streets;
  /** x, z, scale, seed for each tree, in random order so that a prefix is an even thinning. */
  trees: Float32Array;
}

export interface CityRequest {
  key: string;
  url: string;
  /** Address of our own streets. Empty, or null in the answer, means the area is outside the network. */
  streets: string;
  /** Bus stops in tile metres. */
  stops: [number, number][];
  /** Metres across the tile at its own latitude. */
  size: number;
  lon: number;
  lat: number;
  /** Circles in tile metres to leave empty for landmarks: x, z, radius. */
  clear: [number, number, number][];
}

interface Pt {
  x: number;
  y: number;
}

const CELL = 4;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Limestone, brick, stucco and siding, the colours of Texas streets. */
const HOUSES = ['#d9cdb4', '#c9b79a', '#b98f72', '#a8765c', '#e4ddcd', '#cfc6b6', '#9d8f7f', '#d6c7a8', '#b7a48c', '#c4b8a6'];
const BLOCKS = ['#cfc4b0', '#b99a80', '#a57d66', '#d8d2c6', '#c1b8a9', '#b0a89c', '#d9c9a9', '#97877a'];
const TOWERS = ['#6f8594', '#8b98a0', '#a79c92', '#5d7384', '#b5aca0', '#77818c', '#93a2ab', '#8c7c75'];
const ROOFS = ['#6a5f58', '#7a6c60', '#5b5654', '#857669', '#6f6660', '#8a7b6c'];
const FLAT = ['#c9c7c0', '#b5b1a8', '#dcdad3', '#a5a19a', '#bcb6aa'];
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

class Mesh {
  position: number[] = [];
  normal: number[] = [];
  color: number[] = [];
  facade: number[] = [];
  index: number[] = [];
  get n() {
    return this.position.length / 3;
  }
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: number[], u: number, v: number, h: number, seed: number) {
    this.position.push(x, y, z);
    this.normal.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), 0);
    this.color.push(c[0], c[1], c[2], 255);
    this.facade.push(u, v, h, seed);
  }
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], col: number[]) {
    const i = this.n;
    for (const p of [a, b, c, d]) this.vertex(p[0], p[1], p[2], n[0], n[1], n[2], col, 0, 0, 0, 0);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
}

function area(ring: Pt[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j].x - ring[i].x) * (ring[i].y + ring[j].y);
  return s / 2;
}

/** Tightest rectangle along any edge direction. */
function box(ring: Pt[]) {
  let best = { area: Infinity, cx: 0, cy: 0, ux: 1, uy: 0, a: 0, b: 0 };
  for (let i = 0; i < ring.length - 1; i++) {
    const dx = ring[i + 1].x - ring[i].x;
    const dy = ring[i + 1].y - ring[i].y;
    const len = Math.hypot(dx, dy);
    if (len < 2) continue;
    const ux = dx / len;
    const uy = dy / len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of ring) {
      const a = p.x * ux + p.y * uy;
      const b = -p.x * uy + p.y * ux;
      if (a < a0) a0 = a;
      if (a > a1) a1 = a;
      if (b < b0) b0 = b;
      if (b > b1) b1 = b;
    }
    const ar = (a1 - a0) * (b1 - b0);
    if (ar < best.area) {
      const ma = (a0 + a1) / 2;
      const mb = (b0 + b1) / 2;
      best = { area: ar, cx: ma * ux - mb * uy, cy: ma * uy + mb * ux, ux, uy, a: (a1 - a0) / 2, b: (b1 - b0) / 2 };
    }
  }
  return best;
}

class Mask {
  readonly n: number;
  readonly cells: Uint8Array;
  constructor(size: number) {
    this.n = Math.ceil(size / CELL) + 1;
    this.cells = new Uint8Array(this.n * this.n);
  }
  get(x: number, y: number) {
    const i = Math.floor(x / CELL);
    const j = Math.floor(y / CELL);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? 1 : this.cells[j * this.n + i];
  }
  disc(x: number, y: number, r: number) {
    const i0 = Math.max(0, Math.floor((x - r) / CELL)), i1 = Math.min(this.n - 1, Math.floor((x + r) / CELL));
    const j0 = Math.max(0, Math.floor((y - r) / CELL)), j1 = Math.min(this.n - 1, Math.floor((y + r) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cells[j * this.n + i] = 1;
  }
  polygon(rings: Pt[][], grow: number) {
    let y0 = Infinity, y1 = -Infinity;
    for (const p of rings[0]) {
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    for (let j = Math.max(0, Math.floor((y0 - grow) / CELL)); j <= Math.min(this.n - 1, Math.floor((y1 + grow) / CELL)); j++) {
      const y = Math.min(y1 - 0.01, Math.max(y0 + 0.01, (j + 0.5) * CELL));
      const xs: number[] = [];
      for (const r of rings) for (let k = 0; k < r.length - 1; k++) {
        const a = r[k], b = r[k + 1];
        if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.floor((xs[k] - grow) / CELL)), i1 = Math.min(this.n - 1, Math.floor((xs[k + 1] + grow) / CELL));
        for (let i = i0; i <= i1; i++) this.cells[j * this.n + i] = 1;
      }
    }
  }
}

/** Splits a feature's rings into polygons with holes. Outer rings come first and wind the other way. */
function polygons(rings: Pt[][]): Pt[][][] {
  const out: Pt[][][] = [];
  let sign = 0;
  for (const r of rings) {
    const a = area(r);
    if (Math.abs(a) < 0.5) continue;
    if (!sign) sign = Math.sign(a);
    if (Math.sign(a) === sign) out.push([r]);
    else out[out.length - 1]?.push(r);
  }
  return out;
}

const FALLBACK: Record<string, [number, number, number, number]> = {
  // class, lanes one way, lanes both ways, width beyond the lanes
  motorway: [KLASS.motorway, 3, 4, 4], trunk: [KLASS.trunk, 2, 4, 3], primary: [KLASS.primary, 2, 4, 1], secondary: [KLASS.secondary, 2, 4, 1], tertiary: [KLASS.tertiary, 1, 2, 1],
  minor: [KLASS.street, 1, 2, 2.5], service: [KLASS.service, 1, 2, 0], track: [KLASS.service, 1, 1, 0], rail: [KLASS.rail, 1, 1, 0], transit: [KLASS.light, 1, 1, 0],
};

/** Away from any transit there is no street network on the server. The roads of the map have to do: flat, and without junctions. */
function fromMap(l: VectorTileLayer | undefined): RoadTile {
  const e: TileEdge[] = [];
  for (let i = 0; i < (l?.length ?? 0); i++) {
    const f = l!.feature(i);
    const kind = FALLBACK[String(f.properties.class)];
    if (!kind || f.type !== 2 || f.properties.brunnel === 'tunnel') continue;
    const oneway = f.properties.oneway === 1;
    const ramp = f.properties.ramp === 1;
    const n = ramp ? 1 : kind[oneway ? 1 : 2];
    const rail = kind[0] >= KLASS.rail;
    const flags = (oneway ? FLAG.oneway : 0) | (f.properties.class === 'track' ? FLAG.dirt : 0);
    const s = ROAD_UNITS / l!.extent;
    for (const r of f.loadGeometry() as unknown as Pt[][]) {
      const pts: number[] = [];
      let x = 0, y = 0;
      for (const p of r) {
        pts.push(p.x * s - x, p.y * s - y, 0);
        x = p.x * s;
        y = p.y * s;
      }
      if (r.length > 1) e.push([ramp ? KLASS.ramp : kind[0], flags, oneway || rail ? n : Math.ceil(n / 2), oneway || rail ? 0 : Math.floor(n / 2), 0, rail ? 220 : (n * 3.4 + kind[3]) * 50, 340, 0, 0, 0, 0, 0, pts]);
    }
  }
  return { e, j: [], urban: 0 };
}

async function build(req: CityRequest): Promise<CityTile> {
  const [res, own] = await Promise.all([fetch(req.url), req.streets ? unpack<RoadTile | null>(req.streets).catch(() => null) : null]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const tile = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())));
  const rand = rng(Math.round(req.lon * 1e4) * 7919 + Math.round(req.lat * 1e4));
  const { size } = req;
  const scale = (l: VectorTileLayer) => size / l.extent;
  const geometry = (l: VectorTileLayer, i: number) => {
    const f = l.feature(i);
    const s = scale(l);
    return { props: f.properties, type: f.type, rings: (f.loadGeometry() as unknown as Pt[][]).map((r) => r.map((p) => ({ x: p.x * s, y: p.y * s }))) };
  };
  const inside = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x < size && p.y < size;
  const mesh = new Mesh();
  const taken = new Mask(size);
  const yards: { x: number; z: number }[][] = [];

  const roads = own ?? fromMap(tile.layers.transportation);
  const near = surroundings(roads, size);
  const platforms = (roads.a ?? []).filter((a) => a[0] === 1 && a[1] === 1).map((a) => {
    let x = 0, y = 0;
    return Array.from({ length: a[3].length / 2 }, (_, i) => ({ x: ((x += a[3][i * 2]) * size) / ROAD_UNITS, z: ((y += a[3][i * 2 + 1]) * size) / ROAD_UNITS }));
  });
  /** How something passes through or stands inside this outline: a train, a platform, a street, or nothing. */
  const passage = (ring: Pt[]): 'track' | 'platform' | 'street' | null => {
    const r = ring.slice(0, -1).map((p) => ({ x: p.x, z: p.y }));
    const o = box(ring);
    let found: 'track' | 'platform' | 'street' | null = null;
    for (let a = -o.a + 1; a < o.a; a += 2.5) for (let b = -o.b + 1; b < o.b; b += 2.5) {
      const x = o.cx + a * o.ux - b * o.uy, z = o.cy + a * o.uy + b * o.ux;
      if (!within(r, x, z)) continue;
      if (near.some(x, z, (d, y, l) => y < 1 && l.k >= KLASS.rail && d < 1.6)) return 'track';
      if (!found && near.some(x, z, (d, y, l) => y < 1 && l.k < KLASS.service && d < 1.6)) found = 'street';
      if (!found && platforms.some((p) => within(p, x, z))) found = 'platform';
    }
    return found;
  };

  const buildings = tile.layers.building;
  for (let i = 0; i < (buildings?.length ?? 0); i++) {
    const { props, rings } = geometry(buildings, i);
    if (props.hide_3d) continue;
    for (const poly of polygons(rings)) {
      const outer = poly[0];
      let cx = 0, cy = 0;
      for (const p of outer) {
        cx += p.x / outer.length;
        cy += p.y / outer.length;
      }
      // Buildings on a tile edge exist in both tiles. The one holding the middle draws it.
      if (!inside({ x: cx, y: cy })) continue;
      if (req.clear.some(([x, y, r]) => Math.hypot(cx - x, cy - y) < r)) continue;
      taken.polygon(poly, 1.5);
      const foot = Math.abs(area(outer));
      if (foot < 12) continue;
      if (foot > 380 && !(Number(props.render_min_height ?? 0) > 0)) yards.push(outer.slice(0, -1).map((p) => ({ x: p.x, z: p.y })));
      const seed = rand();
      let h = Number(props.render_height ?? 5);
      let base = Number(props.render_min_height ?? 0);
      // Without a mapped height everything is 5 m. A little variety, and big sheds are taller than houses.
      if (h === 5) h = foot > 4000 ? 8 + seed * 4 : foot > 700 ? 5 + seed * 4 : 3 + seed * 0.8;
      if (h - base < 1) continue;
      // Nothing may drive through a wall. Roofs over tracks and platforms are open below, and so are buildings over streets.
      const through = base < 3 && foot < 30_000 ? passage(outer) : null;
      const open = through !== null && foot < 4000 && h < 14 && (through !== 'street' || foot < 1200);
      if (open) {
        h = through === 'platform' ? 3.6 : 6.3;
        base = h - 0.3;
      } else if (through) {
        base = 5.6;
        h = Math.max(h, 10);
      }
      if (through) {
        const post = [118, 120, 120];
        let since = 99;
        for (let k = 0; k < outer.length - 1; k++) {
          const p = outer[k], q = outer[k + 1];
          const len = Math.hypot(q.x - p.x, q.y - p.y);
          for (let d = 0; d < len; d += 0.5) {
            since += 0.5;
            if (since < 8) continue;
            const x = p.x + ((q.x - p.x) * d) / len + ((cx - p.x) / (Math.hypot(cx - p.x, cy - p.y) || 1)) * 0.4;
            const z = p.y + ((q.y - p.y) * d) / len + ((cy - p.y) / (Math.hypot(cx - p.x, cy - p.y) || 1)) * 0.4;
            if (near.some(x, z, (e, _, l) => e < (l.k >= KLASS.rail ? 2 : l.hw + 0.4))) continue;
            since = 0;
            const s = open ? 0.12 : 0.35;
            const c = [[-s, -s], [s, -s], [s, s], [-s, s]].map(([a, b]) => [x + a, z + b]);
            for (let i = 0; i < 4; i++) {
              const a = c[i], b = c[(i + 1) % 4];
              mesh.quad([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], base, b[1]], [a[0], base, a[1]], [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]][i], post);
            }
          }
        }
      }
      const small = foot < 420 && h < 9 && !through;
      const palette = h > 45 ? TOWERS : small ? HOUSES : BLOCKS;
      const tone = 0.92 + rand() * 0.14;
      const wall = props.colour && /^#[0-9a-f]{6}$/i.test(String(props.colour)) && h < 45 ? rgb(String(props.colour)) : rgb(palette[Math.floor(seed * palette.length)]);
      const c = wall.map((v) => Math.min(255, v * tone));
      const o = small && base === 0 ? box(outer) : null;
      const pitched = o !== null && foot / o.area > 0.6 && Math.min(o.a, o.b) > 2;

      for (const ring of poly) {
        const flip = area(ring) > 0 === (ring === outer);
        for (let k = 0; k < ring.length - 1; k++) {
          const a = flip ? ring[ring.length - 1 - k] : ring[k];
          const b = flip ? ring[ring.length - 2 - k] : ring[k + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len < 0.05) continue;
          const nx = -dy / len;
          const nz = dx / len;
          const n = mesh.n;
          // Zero means plain, without windows: the edge of an open roof.
          const hh = open ? 0 : small ? -h : h;
          // Length of the wall in decimetres and the building's own number share one value.
          const tag = Math.min(8000, Math.floor(len * 10)) + Math.min(0.99, Math.max(0.01, seed));
          mesh.vertex(a.x, base, a.y, nx, 0, nz, c, 0, base, hh, tag);
          mesh.vertex(b.x, base, b.y, nx, 0, nz, c, len, base, hh, tag);
          mesh.vertex(b.x, h, b.y, nx, 0, nz, c, len, h, hh, tag);
          mesh.vertex(a.x, h, a.y, nx, 0, nz, c, 0, h, hh, tag);
          mesh.index.push(n, n + 1, n + 2, n, n + 2, n + 3);
        }
      }
      const roof = rgb((pitched ? ROOFS : FLAT)[Math.floor(rand() * 5)]);
      if (pitched && o) {
        // Hip roof with half a metre of eaves.
        const long = o.a >= o.b;
        const L = Math.max(o.a, o.b) + 0.5;
        const W = Math.min(o.a, o.b) + 0.5;
        const [ux, uy] = long ? [o.ux, o.uy] : [-o.uy, o.ux];
        const rise = Math.min(3.4, W * 0.55);
        const ridge = Math.max(0, L - W * (rand() < 0.35 ? 0.05 : 0.95));
        const at = (a: number, b: number, y: number) => [o.cx + a * ux - b * uy, y, o.cy + a * uy + b * ux];
        const e = h - 0.12;
        const r0 = at(-ridge, 0, h + rise), r1 = at(ridge, 0, h + rise);
        const p = [at(-L, -W, e), at(L, -W, e), at(L, W, e), at(-L, W, e)];
        const slope = Math.hypot(rise, W);
        const side = (s: number) => [(-uy * s * rise) / slope, W / slope, (ux * s * rise) / slope];
        const run = Math.max(0.01, L - ridge);
        const es = Math.hypot(rise, run);
        const end = (s: number) => [(ux * s * rise) / es, run / es, (uy * s * rise) / es];
        mesh.quad(p[1], p[0], r0, r1, side(-1), roof);
        mesh.quad(p[3], p[2], r1, r0, side(1), roof);
        mesh.quad(p[2], p[1], r1, r1, end(1), roof);
        mesh.quad(p[0], p[3], r0, r0, end(-1), roof);
      } else {
        const flat: number[] = [];
        const holes: number[] = [];
        const start = mesh.n;
        poly.forEach((r, k) => {
          if (k) holes.push(flat.length / 2);
          for (let q = 0; q < r.length - 1; q++) {
            flat.push(r[q].x, r[q].y);
            mesh.vertex(r[q].x, h, r[q].y, 0, 1, 0, roof, 0, 0, 0, 0);
          }
        });
        const tri = earcut(flat, holes);
        for (let k = 0; k < tri.length; k += 3) mesh.index.push(start + tri[k + 2], start + tri[k + 1], start + tri[k]);
        // Air conditioning, on every flat roof in Texas.
        const units = h > 45 ? 1 : Math.min(5, Math.floor(foot / 500));
        const ob = units ? box(outer) : null;
        for (let k = 0; ob && k < units; k++) {
          const s = h > 45 ? Math.min(ob.a, ob.b) * 0.45 : 1.2 + rand() * 1.6;
          const t = h > 45 ? 3 + rand() * 4 : 1.2 + rand();
          const a = h > 45 ? 0 : (rand() - 0.5) * ob.a * 1.3;
          const b = h > 45 ? 0 : (rand() - 0.5) * ob.b * 1.3;
          const q = (da: number, db: number, y: number) => {
            const aa = a + da * s, bb = b + db * s;
            return [ob.cx + aa * ob.ux - bb * ob.uy, y, ob.cy + aa * ob.uy + bb * ob.ux];
          };
          const grey = [150, 152, 152];
          const k0 = [q(-1, -1, h), q(1, -1, h), q(1, 1, h), q(-1, 1, h)];
          const k1 = [q(-1, -1, h + t), q(1, -1, h + t), q(1, 1, h + t), q(-1, 1, h + t)];
          mesh.quad(k1[3], k1[2], k1[1], k1[0], [0, 1, 0], grey);
          mesh.quad(k0[1], k0[0], k1[0], k1[1], [ob.uy, 0, -ob.ux], grey);
          mesh.quad(k0[3], k0[2], k1[2], k1[3], [-ob.uy, 0, ob.ux], grey);
          mesh.quad(k0[2], k0[1], k1[1], k1[2], [ob.ux, 0, ob.uy], grey);
          mesh.quad(k0[0], k0[3], k1[3], k1[0], [-ob.ux, 0, -ob.uy], grey);
        }
      }
    }
  }

  const water: number[] = [];
  const waterIndex: number[] = [];
  const wl = tile.layers.water;
  for (let i = 0; i < (wl?.length ?? 0); i++) {
    const { props, rings } = geometry(wl, i);
    if (props.brunnel === 'tunnel' || props.intermittent === 1) continue;
    for (const poly of polygons(rings)) {
      taken.polygon(poly, 2);
      const flat: number[] = [];
      const holes: number[] = [];
      poly.forEach((r, k) => {
        if (k) holes.push(flat.length / 2);
        for (let q = 0; q < r.length - 1; q++) flat.push(Math.min(size, Math.max(0, r[q].x)), Math.min(size, Math.max(0, r[q].y)));
      });
      const start = water.length / 3;
      for (let k = 0; k < flat.length; k += 2) water.push(flat[k], 0, flat[k + 1]);
      const tri = earcut(flat, holes);
      for (let k = 0; k < tri.length; k += 3) waterIndex.push(start + tri[k + 2], start + tri[k + 1], start + tri[k]);
    }
  }

  // Roads come first so that no tree stands in one, then trees along the quiet streets and in the woods.
  const { streets, lines } = pave(roads, size, req.stops, yards);
  for (const l of lines) {
    for (let k = 1; k < l.p.length; k++) {
      const a = l.p[k - 1], b = l.p[k];
      const len = l.cum[k] - l.cum[k - 1];
      for (let d = 0; d <= len; d += 3) taken.disc(a.x + ((b.x - a.x) * d) / (len || 1), a.z + ((b.z - a.z) * d) / (len || 1), l.hw + 0.8);
    }
  }
  for (const [kind, closed, , pts] of own?.a ?? []) {
    if (!closed && !kind) continue;
    let x = 0, y = 0;
    const ring: Pt[] = [];
    for (let i = 0; i < pts.length; i += 2) ring.push({ x: ((x += pts[i]) * size) / ROAD_UNITS, y: ((y += pts[i + 1]) * size) / ROAD_UNITS });
    ring.push(ring[0]);
    taken.polygon([ring], 1);
  }
  const aero = tile.layers.aeroway;
  for (let i = 0; i < (aero?.length ?? 0); i++) {
    const { rings, type } = geometry(aero, i);
    if (type === 3) for (const p of polygons(rings)) taken.polygon(p, 10);
    if (type === 2) for (const r of rings) for (let k = 0; k < r.length - 1; k++) {
      const len = Math.hypot(r[k + 1].x - r[k].x, r[k + 1].y - r[k].y);
      for (let d = 0; d <= len; d += 20) taken.disc(r[k].x + ((r[k + 1].x - r[k].x) * d) / (len || 1), r[k].y + ((r[k + 1].y - r[k].y) * d) / (len || 1), 45);
    }
  }

  // East Texas is green, the Trans-Pecos is not.
  const green = Math.min(1, Math.max(0.12, (req.lon + 104.5) / 7));
  const trees: number[][] = [];
  const plant = (x: number, y: number, s: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size || taken.get(x, y)) return;
    if (req.clear.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) < r)) return;
    trees.push([x, y, s, rand()]);
  };
  for (const l of lines) {
    if (l.k !== KLASS.street && l.k !== KLASS.tertiary && l.k !== KLASS.secondary) continue;
    let next = rand() * 14;
    for (let k = 1; k < l.p.length; k++) {
      const a = l.p[k - 1], b = l.p[k];
      const len = l.cum[k] - l.cum[k - 1];
      while (next < len) {
        const off = (rand() < 0.5 ? -1 : 1) * (l.hw + 4.6 + rand() * 9);
        if (rand() < green * (l.k === KLASS.street ? 0.9 : 0.55)) plant(a.x + ((b.x - a.x) * next) / len + l.n[k][0] * off, a.z + ((b.z - a.z) * next) / len + l.n[k][1] * off, 0.65 + rand() * 0.6);
        next += 8 + rand() * 11;
      }
      next -= len;
    }
  }
  const cover = tile.layers.landcover;
  for (let i = 0; i < (cover?.length ?? 0); i++) {
    const { props, rings } = geometry(cover, i);
    const wood = props.class === 'wood';
    if (!wood && props.class !== 'grass') continue;
    for (const poly of polygons(rings)) {
      const m = new Mask(size);
      m.polygon(poly, 0);
      const a = Math.min(size * size, Math.abs(area(poly[0])));
      let n = Math.min(wood ? 2600 : 500, a / (wood ? 130 : 900)) * (wood ? 1 : green);
      let x0 = size, x1 = 0, y0 = size, y1 = 0;
      for (const p of poly[0]) {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(size, x1); y1 = Math.min(size, y1);
      const fill = Math.max(0.1, a / Math.max(1, (x1 - x0) * (y1 - y0)));
      n = Math.min(4000, n / fill);
      for (let k = 0; k < n; k++) {
        const x = x0 + rand() * (x1 - x0);
        const y = y0 + rand() * (y1 - y0);
        if (m.get(x, y)) plant(x, y, 0.7 + rand() * 0.65);
      }
    }
  }
  // Brush on open range: thick in the west, a lone tree here and there elsewhere.
  const wild = roads.urban > 45 ? 0 : req.lon < -99 ? 1500 : 160;
  for (let i = 0; i < wild; i++) plant(rand() * size, rand() * size, 0.45 + rand() * 0.6);
  for (let i = trees.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [trees[i], trees[j]] = [trees[j], trees[i]];
  }

  return {
    key: req.key,
    position: new Float32Array(mesh.position),
    normal: new Int8Array(mesh.normal),
    color: new Uint8Array(mesh.color),
    facade: new Float32Array(mesh.facade),
    index: new Uint32Array(mesh.index),
    water: new Float32Array(water),
    waterIndex: new Uint32Array(waterIndex),
    streets,
    trees: new Float32Array(trees.slice(0, 5000).flat()),
  };
}

self.onmessage = async (e: MessageEvent<CityRequest>) => {
  try {
    const t = await build(e.data);
    const { flat, high, solid, lamps, signals, signs, poles, parked } = t.streets;
    const parts = [t.position, t.normal, t.color, t.facade, t.index, t.water, t.waterIndex, t.trees, solid.position, solid.normal, solid.color, solid.index, lamps, signals, signs, poles, parked];
    for (const s of [...flat, ...high]) parts.push(s.position, s.data, s.index);
    self.postMessage(t, { transfer: parts.map((p) => p.buffer) as Transferable[] });
  } catch (err) {
    self.postMessage({ key: e.data.key, error: String(err) });
  }
};
