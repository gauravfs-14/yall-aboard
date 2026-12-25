/**
 * Turns one zoom 14 vector tile into 3D geometry: buildings, pitched roofs, trees and water.
 * Everything is measured in metres from the tile's north-west corner: x east, y up, z south.
 */
import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { PbfReader } from 'pbf';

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
  /** Bridge decks and parapets over water, as plain triangles with a colour per corner. */
  deck: Float32Array;
  deckColor: Uint8Array;
  /** x, z, scale, seed for each tree, in random order so that a prefix is an even thinning. */
  trees: Float32Array;
  /** x, z of each street lamp. */
  lamps: Float32Array;
}

export interface CityRequest {
  key: string;
  url: string;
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

const WIDTH: Record<string, number> = { motorway: 11, trunk: 9, primary: 9, secondary: 8, tertiary: 7.5, minor: 5.5, service: 3.5, track: 2.5, rail: 3, transit: 4, path: 1.5 };

/** The map paints roads flat on the ground, so water would hide them. This lays a deck wherever one crosses it. */
function bridge(line: Pt[], half: number, rail: boolean, wet: Mask, out: number[], colors: number[]) {
  const paint = (c: number[], n: number) => {
    for (let i = 0; i < n; i++) colors.push(c[0], c[1], c[2], 255);
  };
  const road = rail ? [128, 120, 110] : [118, 120, 124];
  const wall = [205, 200, 188];
  for (let k = 0; k < line.length - 1; k++) {
    const a = line[k];
    const b = line[k + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.1) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const over = (d: number) => {
      const x = a.x + ux * d;
      const y = a.y + uy * d;
      return x >= 0 && y >= 0 && x < wet.n * CELL - CELL && y < wet.n * CELL - CELL && wet.get(x, y) === 1;
    };
    const steps = Math.max(1, Math.ceil(len / 6));
    for (let i = 0; i < steps; ) {
      if (!over(((i + 0.5) * len) / steps)) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < steps && over(((j + 0.5) * len) / steps)) j++;
      // Reach a little onto the bank, and overlap at bends.
      const from = (i * len) / steps - 1.5;
      const to = (j * len) / steps + 1.5;
      i = j;
      const at = (d: number, s: number, y: number) => [a.x + ux * d - uy * s, y, a.y + uy * d + ux * s];
      const quad = (p: number[], q: number[], r: number[], t: number[], c: number[]) => {
        out.push(...p, ...q, ...r, ...p, ...r, ...t);
        paint(c, 6);
      };
      quad(at(from, -half, 0.05), at(from, half, 0.05), at(to, half, 0.05), at(to, -half, 0.05), road);
      for (const s of [-1, 1]) {
        const x0 = s * half;
        const x1 = s * (half + 0.4);
        quad(at(from, x0, 0), at(from, x0, 0.8), at(to, x0, 0.8), at(to, x0, 0), wall);
        quad(at(from, x0, 0.8), at(from, x1, 0.8), at(to, x1, 0.8), at(to, x0, 0.8), wall);
        quad(at(from, x1, 0.8), at(from, x1, -0.4), at(to, x1, -0.4), at(to, x1, 0.8), wall);
      }
    }
  }
}

async function build(req: CityRequest): Promise<CityTile> {
  const res = await fetch(req.url);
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
      const seed = rand();
      let h = Number(props.render_height ?? 5);
      const base = Number(props.render_min_height ?? 0);
      // Without a mapped height everything is 5 m. A little variety, and big sheds are taller than houses.
      if (h === 5) h = foot > 4000 ? 8 + seed * 4 : foot > 700 ? 5 + seed * 4 : 3 + seed * 0.8;
      if (h - base < 1) continue;
      const small = foot < 420 && h < 9;
      const palette = h > 45 ? TOWERS : small ? HOUSES : BLOCKS;
      const tone = 0.92 + rand() * 0.14;
      const wall = props.colour && /^#[0-9a-f]{6}$/i.test(String(props.colour)) && h < 45 ? rgb(String(props.colour)) : rgb(palette[Math.floor(seed * palette.length)]);
      const c = wall.map((v) => Math.min(255, v * tone));
      const o = small && base === 0 ? box(outer) : null;
      const pitched = o !== null && foot / o.area > 0.6 && Math.min(o.a, o.b) > 2;

      for (const ring of poly) {
        const flip = area(ring) > 0 === (ring === outer);
        let u = 0;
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
          const hh = small ? -h : h;
          mesh.vertex(a.x, base, a.y, nx, 0, nz, c, u, base, hh, seed);
          mesh.vertex(b.x, base, b.y, nx, 0, nz, c, u + len, base, hh, seed);
          mesh.vertex(b.x, h, b.y, nx, 0, nz, c, u + len, h, hh, seed);
          mesh.vertex(a.x, h, a.y, nx, 0, nz, c, u, h, hh, seed);
          mesh.index.push(n, n + 1, n + 2, n, n + 2, n + 3);
          u += len;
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
  const wet = new Mask(size);
  const wl = tile.layers.water;
  for (let i = 0; i < (wl?.length ?? 0); i++) {
    const { props, rings } = geometry(wl, i);
    if (props.brunnel === 'tunnel' || props.intermittent === 1) continue;
    for (const poly of polygons(rings)) {
      taken.polygon(poly, 2);
      wet.polygon(poly, 0);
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
  const roads = tile.layers.transportation;
  const streets: Pt[][] = [];
  const lamps: number[] = [];
  const deck: number[] = [];
  const deckColor: number[] = [];
  for (let i = 0; i < (roads?.length ?? 0); i++) {
    const { props, rings, type } = geometry(roads, i);
    const w = WIDTH[String(props.class)] ?? 4;
    if (type !== 2) continue;
    for (const line of rings) {
      if (props.brunnel !== 'tunnel' && props.brunnel !== 'ford' && props.class !== 'ferry') bridge(line, w * 0.75, /rail|transit/.test(String(props.class)), wet, deck, deckColor);
      for (let k = 0; k < line.length - 1; k++) {
        const len = Math.hypot(line[k + 1].x - line[k].x, line[k + 1].y - line[k].y);
        for (let d = 0; d <= len; d += 4) {
          const f = len ? d / len : 0;
          taken.disc(line[k].x + (line[k + 1].x - line[k].x) * f, line[k].y + (line[k + 1].y - line[k].y) * f, Math.max(0.1, w - 2));
        }
      }
      if (props.class === 'minor' || props.class === 'tertiary') streets.push(line);
      if (/^(minor|tertiary|secondary|primary|trunk|motorway)$/.test(String(props.class)) && lamps.length < 6000) {
        const pitch = props.class === 'minor' ? 62 : 44;
        let next = pitch / 2;
        for (let k = 0; k < line.length - 1; k++) {
          const dx = line[k + 1].x - line[k].x;
          const dy = line[k + 1].y - line[k].y;
          const len = Math.hypot(dx, dy);
          while (next < len) {
            const side = (w * 0.75 * (Math.floor(lamps.length / 2) % 2 ? 1 : -1)) / len;
            const x = line[k].x + (dx * next) / len - dy * side;
            const y = line[k].y + (dy * next) / len + dx * side;
            if (inside({ x, y })) lamps.push(x, y);
            next += pitch;
          }
          next -= len;
        }
      }
    }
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
  for (const line of streets) {
    let next = rand() * 16;
    for (let k = 0; k < line.length - 1; k++) {
      const dx = line[k + 1].x - line[k].x;
      const dy = line[k + 1].y - line[k].y;
      const len = Math.hypot(dx, dy);
      while (next < len) {
        const side = rand() < 0.5 ? -1 : 1;
        const off = side * (8.5 + rand() * 9);
        if (rand() < green * 0.85) plant(line[k].x + (dx * next) / len - (dy * off) / len, line[k].y + (dy * next) / len + (dx * off) / len, 0.65 + rand() * 0.6);
        next += 9 + rand() * 12;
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
    deck: new Float32Array(deck),
    deckColor: new Uint8Array(deckColor),
    trees: new Float32Array(trees.slice(0, 5000).flat()),
    lamps: new Float32Array(lamps),
  };
}

self.onmessage = async (e: MessageEvent<CityRequest>) => {
  try {
    const t = await build(e.data);
    self.postMessage(t, { transfer: [t.position.buffer, t.normal.buffer, t.color.buffer, t.facade.buffer, t.index.buffer, t.water.buffer, t.waterIndex.buffer, t.deck.buffer, t.deckColor.buffer, t.trees.buffer, t.lamps.buffer] as Transferable[] });
  } catch (err) {
    self.postMessage({ key: e.data.key, error: String(err) });
  }
};
