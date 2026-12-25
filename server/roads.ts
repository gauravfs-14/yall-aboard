/**
 * The street and rail network, built from OpenStreetMap: how wide every road is, how many lanes it has each
 * way, how high each bridge stands, and how streets meet. The browser draws from it and vehicles drive on it,
 * which is why the two always agree.
 */
import { mercX, mercY } from '../shared/geo.ts';
import { FLAG, KLASS, ROAD_UNITS, type RoadTile, type TileEdge, type TileJunction } from '../shared/roads.ts';
import { TILE_Z, type Mark, type OsmData, type OsmWay } from './osm.ts';

const RAD = Math.PI / 180;
const M = 111320;
const N = 2 ** TILE_Z;

export interface Way {
  k: number;
  rail: boolean;
  oneway: boolean;
  /** Lanes with the direction of the line, against it, and shared for turning. */
  f: number;
  b: number;
  c: number;
  /** Lane width and half the paved width, in metres. */
  lw: number;
  hw: number;
  layer: number;
  bridge: boolean;
  tunnel: boolean;
  flags: number;
  turn: string;
  name: string;
  /** How much a route avoids this way when a better one lies next to it. */
  shy: number;
  refs: number[];
}

export interface Edge {
  way: Way;
  nodes: number[];
  /** Metres at each node from the start of the edge. */
  cum: number[];
  len: number;
  /** Stop control and the distance to keep clear at each end. */
  end: [End, End];
  embedded: boolean;
}

interface End {
  trim: number;
  /** 0 nothing, 1 signal, 2 stop sign. */
  ctl: number;
  cross: boolean;
}

export interface Network {
  lon: number[];
  lat: number[];
  h: number[];
  ways: Way[];
  edges: Edge[];
  /** Edges at each node where three or more roads meet, or where one ends: edge * 2 + (1 when it is the far end). */
  arms: Map<number, number[]>;
  signals: Set<number>;
  /** Signalled nodes that belong to one crossing share a clock and a main direction. */
  clock: Map<number, { seed: number; axis: number }>;
}

const CLASS: Record<string, number> = {
  motorway: KLASS.motorway, trunk: KLASS.trunk, primary: KLASS.primary, secondary: KLASS.secondary, tertiary: KLASS.tertiary,
  residential: KLASS.street, unclassified: KLASS.street, living_street: KLASS.street, busway: KLASS.street, service: KLASS.service, pedestrian: KLASS.service,
};
/** Lanes on a one-way road and on both sides together of a two-way one, where the map does not say. */
const LANES: Record<number, [number, number]> = { [KLASS.motorway]: [3, 4], [KLASS.trunk]: [2, 4], [KLASS.primary]: [2, 4], [KLASS.secondary]: [2, 4], [KLASS.tertiary]: [2, 2], [KLASS.street]: [1, 2], [KLASS.service]: [1, 2], [KLASS.ramp]: [1, 2] };
const LANE_WIDTH: Record<number, number> = { [KLASS.motorway]: 3.7, [KLASS.trunk]: 3.6, [KLASS.primary]: 3.5, [KLASS.secondary]: 3.4, [KLASS.tertiary]: 3.4, [KLASS.street]: 3.1, [KLASS.service]: 2.7, [KLASS.ramp]: 3.8 };

const int = (s: string | undefined) => {
  const v = parseInt(s ?? '', 10);
  return v > 0 && v < 13 ? v : 0;
};

export function describe(o: OsmWay): Way {
  const t = o.tags;
  const layer = Math.max(-3, Math.min(6, parseInt(t.layer ?? '', 10) || 0));
  const tunnel = (!!t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') || t.covered === 'yes' && layer < 0;
  const bridge = !!t.bridge && t.bridge !== 'no' && !tunnel;
  const base = { layer: bridge && layer <= 0 ? 1 : layer, bridge, tunnel, name: t.name ?? '', turn: '', refs: o.refs };
  if (!t.highway || (t.railway && t.highway === 'pedestrian')) {
    const k = t.railway === 'rail' ? KLASS.rail : t.railway === 'tram' ? KLASS.tram : KLASS.light;
    const wired = k !== KLASS.rail || (!!t.electrified && t.electrified !== 'no');
    const shy = /yard|spur/.test(t.service ?? '') ? 2 : /siding|crossover/.test(t.service ?? '') ? 0.6 : 0;
    return { ...base, k, rail: true, oneway: false, f: 1, b: 0, c: 0, lw: 3, hw: k === KLASS.rail ? 2.3 : 1.9, flags: (bridge ? FLAG.bridge : 0) | (wired ? FLAG.wired : 0), shy };
  }
  const link = t.highway.endsWith('_link');
  const k = link ? KLASS.ramp : (CLASS[t.highway] ?? KLASS.street);
  const back = t.oneway === '-1' || t.oneway === 'reverse';
  const oneway = back || t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || t.junction === 'circular' || (t.oneway !== 'no' && (k === KLASS.motorway || t.highway === 'motorway_link'));
  const lw = LANE_WIDTH[k];
  let f = 1, b = 0, c = 0;
  if (oneway) f = int(t.lanes) || LANES[k][0];
  else {
    const total = int(t.lanes) || (int(t['lanes:forward']) && int(t['lanes:backward']) ? int(t['lanes:forward']) + int(t['lanes:backward']) + int(t['lanes:both_ways']) : LANES[k][1]);
    c = int(t['lanes:both_ways']);
    f = int(t['lanes:forward']);
    b = int(t['lanes:backward']);
    if (f && !b) b = Math.max(1, total - c - f);
    else if (b && !f) f = Math.max(1, total - c - b);
    else if (!f && !b) {
      // Texas builds five-lane streets with a turn lane down the middle.
      if (!c && total % 2 === 1 && total > 2) c = 1;
      f = b = Math.max(1, Math.floor((total - c) / 2));
    }
  }
  const lanes = f + b + c;
  const narrow = k === KLASS.service && /alley|parking_aisle/.test(t.service ?? '');
  const extra = k === KLASS.motorway ? 4.2 : k === KLASS.trunk ? 3 : k === KLASS.ramp ? 2.6 : k === KLASS.street ? (oneway && lanes === 1 ? 3 : 2.6) : k === KLASS.service ? (narrow ? -1 : oneway ? 1.4 : 0) : 0.9;
  const paved = /concrete/.test(t.surface ?? '') || (!t.surface && k === KLASS.motorway);
  const dirt = /gravel|dirt|unpaved|ground|compacted|sand|grass/.test(t.surface ?? '');
  const walk = t.sidewalk === 'no' || t.sidewalk === 'none' || k <= KLASS.trunk || k === KLASS.ramp || k === KLASS.service ? 0 : FLAG.walk;
  return {
    ...base,
    k, rail: false, oneway, f, b, c, lw,
    hw: (lanes * lw + extra) / 2,
    flags: (oneway ? FLAG.oneway : 0) | (bridge ? FLAG.bridge : 0) | (paved ? FLAG.concrete : 0) | (dirt ? FLAG.dirt : 0) | walk | (narrow ? FLAG.narrow : 0),
    turn: t['turn:lanes'] ?? t['turn:lanes:forward'] ?? '',
    refs: back ? o.refs.slice().reverse() : o.refs,
    shy: k === KLASS.service ? (narrow ? 1.6 : 0.7) : 0,
  };
}

/** Rise needed to pass over a road or a railway, deck included. */
const OVER_ROAD = 6.2;
const OVER_RAIL = 7.6;
const grade = (w: Way) => (w.rail ? 0.035 : w.k <= KLASS.trunk ? 0.055 : 0.075);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export function buildNetwork(osm: OsmData): Network {
  const lon = Array.from(osm.lon);
  const lat = Array.from(osm.lat);
  const ways = osm.ways.map(describe);
  const dist = (a: number, b: number) => Math.hypot((lon[a] - lon[b]) * M * Math.cos(lat[a] * RAD), (lat[a] - lat[b]) * M);

  const h = liftBridges(ways, lon, lat, dist);

  // Edges run from one junction to the next.
  const degree = new Uint8Array(lon.length);
  const railDegree = new Uint8Array(lon.length);
  for (const w of ways) {
    const d = w.rail ? railDegree : degree;
    w.refs.forEach((r, i) => (d[r] += i === 0 || i === w.refs.length - 1 ? 1 : 2));
  }
  const edges: Edge[] = [];
  for (const w of ways) {
    const d = w.rail ? railDegree : degree;
    let nodes = [w.refs[0]];
    let cum = [0];
    for (let i = 1; i < w.refs.length; i++) {
      const at = cum[cum.length - 1] + dist(w.refs[i - 1], w.refs[i]);
      nodes.push(w.refs[i]);
      cum.push(at);
      if (d[w.refs[i]] > 2 || at > 900 || i === w.refs.length - 1) {
        if (at > 0.05) edges.push({ way: w, nodes, cum, len: at, end: [{ trim: 0, ctl: 0, cross: false }, { trim: 0, ctl: 0, cross: false }], embedded: false });
        nodes = [w.refs[i]];
        cum = [0];
      }
    }
  }
  const arms = new Map<number, number[]>();
  edges.forEach((e, i) => {
    for (const s of [0, 1]) {
      const n = e.nodes[s ? e.nodes.length - 1 : 0];
      const list = arms.get(n);
      if (list) list.push(i * 2 + s);
      else arms.set(n, [i * 2 + s]);
    }
  });
  const net: Network = { lon, lat, h, ways, edges, arms, signals: new Set(), clock: new Map() };
  controls(net, osm.marks);
  timers(net);
  embed(net);
  return net;
}

/** Works out how high every bridge has to be from what it crosses, and slopes the roads on either side up to it. */
function liftBridges(ways: Way[], lon: number[], lat: number[], dist: (a: number, b: number) => number): number[] {
  const CELL = 0.0008;
  const key = (x: number, y: number) => x * 200_003 + y;
  const cells = (a: number, b: number, f: (k: number) => void) => {
    const x0 = Math.floor(Math.min(lon[a], lon[b]) / CELL), x1 = Math.floor(Math.max(lon[a], lon[b]) / CELL);
    const y0 = Math.floor(Math.min(lat[a], lat[b]) / CELL), y1 = Math.floor(Math.max(lat[a], lat[b]) / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) f(key(x, y));
  };
  const grid = new Map<number, number[]>();
  const bridges = ways.map((_, i) => i).filter((i) => ways[i].bridge);
  for (const i of bridges) for (let s = 1; s < ways[i].refs.length; s++) cells(ways[i].refs[s - 1], ways[i].refs[s], (k) => grid.has(k) || grid.set(k, []));
  ways.forEach((w, i) => {
    if (w.tunnel) return;
    for (let s = 1; s < w.refs.length; s++) cells(w.refs[s - 1], w.refs[s], (k) => grid.get(k)?.push(i, s));
  });
  const crossed = (a: number, b: number, c: number, d: number): [number, number] | null => {
    if (a === c || a === d || b === c || b === d) return null;
    const rx = lon[b] - lon[a], ry = lat[b] - lat[a], sx = lon[d] - lon[c], sy = lat[d] - lat[c];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-18) return null;
    const t = ((lon[c] - lon[a]) * sy - (lat[c] - lat[a]) * sx) / den;
    const u = ((lon[c] - lon[a]) * ry - (lat[c] - lat[a]) * rx) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
  };
  interface Cross { a: number; b: number; t: number; w: number; c: number; d: number; u: number }
  const over = new Map<number, Cross[]>();
  for (const i of bridges) {
    const w = ways[i];
    const found = new Map<string, Cross>();
    for (let s = 1; s < w.refs.length; s++) {
      const a = w.refs[s - 1], b = w.refs[s];
      cells(a, b, (k) => {
        const g = grid.get(k)!;
        for (let q = 0; q < g.length; q += 2) {
          const o = ways[g[q]];
          if (g[q] === i || o.layer >= w.layer) continue;
          const c = o.refs[g[q + 1] - 1], d = o.refs[g[q + 1]];
          const x = crossed(a, b, c, d);
          if (x) found.set(`${s}|${g[q]}|${g[q + 1]}`, { a, b, t: x[0], w: g[q], c, d, u: x[1] });
        }
      });
    }
    over.set(i, [...found.values()]);
  }

  const rise = new Map<number, number>();
  const order = bridges.sort((a, b) => ways[a].layer - ways[b].layer);
  for (const i of order) {
    const w = ways[i];
    let H = 0;
    for (const x of over.get(i)!) H = Math.max(H, (rise.get(x.w) ?? 0) + (ways[x.w].rail ? OVER_RAIL : OVER_ROAD));
    if (!H) {
      let len = 0;
      for (let s = 1; s < w.refs.length; s++) len += dist(w.refs[s - 1], w.refs[s]);
      // Nothing but a creek below: a short bridge stays level with the street.
      H = Math.min(4.5, Math.max(0, len - 45) * 0.04);
    }
    rise.set(i, Math.min(32, H));
  }

  // Which way segments leave each node. Rail and road never share a slope.
  const link = (): Map<number, number[]>[] => {
    const maps = [new Map<number, number[]>(), new Map<number, number[]>()];
    ways.forEach((w, i) => {
      if (w.tunnel) return;
      const m = maps[w.rail ? 1 : 0];
      for (let s = 0; s < w.refs.length; s++) {
        const l = m.get(w.refs[s]);
        if (l) l.push(i, s);
        else m.set(w.refs[s], [i, s]);
      }
    });
    return maps;
  };
  const spread = (i: number, H: number, maps: Map<number, number[]>[], visit: (way: number, seg: number) => void, land: (node: number, y: number) => void) => {
    const w = ways[i];
    const reach = (H * 1.5) / grade(w);
    const best = new Map<number, number>();
    const open: [number, number][] = w.refs.map((r) => [0, r]);
    for (const r of w.refs) best.set(r, 0);
    const m = maps[w.rail ? 1 : 0];
    while (open.length) {
      let q = 0;
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[q][0]) q = k;
      const [d, n] = open[q];
      open[q] = open[open.length - 1];
      open.pop();
      if (d > best.get(n)!) continue;
      land(n, H * smooth(1 - d / reach));
      const l = m.get(n)!;
      for (let k = 0; k < l.length; k += 2) {
        const o = ways[l[k]];
        for (const s of [l[k + 1] - 1, l[k + 1] + 1]) {
          if (s < 0 || s >= o.refs.length) continue;
          const dd = d + dist(n, o.refs[s]);
          visit(l[k], Math.max(s, l[k + 1]));
          if (dd < reach && dd < (best.get(o.refs[s]) ?? Infinity)) {
            best.set(o.refs[s], dd);
            open.push([dd, o.refs[s]]);
          }
        }
      }
    }
  };

  let maps = link();
  const touched = new Map<number, Set<number>>();
  for (const i of order) {
    const H = rise.get(i)!;
    if (H < 0.3) continue;
    // A little further than needed now, because some bridges still go up below.
    spread(i, H * 1.3, maps, (way, seg) => {
      let s = touched.get(way);
      if (!s) touched.set(way, (s = new Set()));
      s.add(seg);
    }, () => {});
  }
  // A slope needs points along it: long straight segments near a bridge are cut into short ones.
  const cut = new Map<string, number[]>();
  for (const [i, segs] of touched) {
    const w = ways[i];
    const out = [w.refs[0]];
    for (let s = 1; s < w.refs.length; s++) {
      const a = w.refs[s - 1], b = w.refs[s];
      const len = dist(a, b);
      if (segs.has(s) && len > 16) {
        const id = a < b ? `${a}|${b}` : `${b}|${a}`;
        let mid = cut.get(id);
        if (!mid) {
          const n = Math.ceil(len / 12);
          mid = [];
          const [p, q] = a < b ? [a, b] : [b, a];
          for (let k = 1; k < n; k++) {
            mid.push(lon.length);
            lon.push(lon[p] + ((lon[q] - lon[p]) * k) / n);
            lat.push(lat[p] + ((lat[q] - lat[p]) * k) / n);
          }
          cut.set(id, mid);
        }
        out.push(...(a < b ? mid : mid.slice().reverse()));
      }
      out.push(b);
    }
    w.refs = out;
  }

  maps = link();
  let h: number[] = [];
  for (let round = 0; round < 4; round++) {
    h = new Array<number>(lon.length).fill(0);
    for (const i of order) {
      const H = rise.get(i)!;
      if (H >= 0.3) spread(i, H, maps, () => {}, (n, y) => (h[n] = Math.max(h[n], y)));
    }
    // The road below may have been lifted by a bridge of its own. Then this one has to go higher still.
    let fixed = 0;
    for (const i of order) {
      let need = 0;
      for (const x of over.get(i)!) {
        const top = h[x.a] + (h[x.b] - h[x.a]) * x.t;
        const low = h[x.c] + (h[x.d] - h[x.c]) * x.u;
        need = Math.max(need, low + (ways[x.w].rail ? OVER_RAIL : OVER_ROAD) - 0.6 - top);
      }
      if (need > 0.2 && rise.get(i)! < 32) {
        rise.set(i, Math.min(32, rise.get(i)! + need));
        fixed++;
      }
    }
    if (!fixed) break;
  }
  return h.map((y) => (y < 0.08 ? 0 : y));
}

export function direction(net: Network, e: Edge, far: boolean): number {
  // Heading away from the node, measured a few metres out so a stub does not mislead.
  const at = (i: number) => (far ? e.nodes[e.nodes.length - 1 - i] : e.nodes[i]);
  let j = 1;
  while (j < e.nodes.length - 1 && (far ? e.len - e.cum[e.nodes.length - 1 - j] : e.cum[j]) < 6) j++;
  const a = at(0), b = at(j);
  return Math.atan2((net.lon[b] - net.lon[a]) * Math.cos(net.lat[a] * RAD), net.lat[b] - net.lat[a]);
}

const turned = (a: number, b: number) => {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
};

/** Puts signals and stop signs at junctions, and works out how much of each street the junction covers. */
function controls(net: Network, marks: Map<number, Mark>) {
  const { edges, arms } = net;
  const inside = new Map<number, [number, number]>();
  edges.forEach((e, i) => {
    if (!e.way.rail) for (let k = 1; k < e.nodes.length - 1; k++) if (marks.has(e.nodes[k])) inside.set(e.nodes[k], [i, k]);
  });
  const real = (n: number) => (arms.get(n) ?? []).filter((a) => !edges[a >> 1].way.rail);
  const crossing = (n: number) => real(n).filter((a) => edges[a >> 1].way.k !== KLASS.service).length > 2;
  const signs = new Set<number>();
  for (const [n, m] of marks) {
    if (m === 'signal' && crossing(n)) net.signals.add(n);
    const at = inside.get(n);
    if (!at || (m !== 'signal' && m !== 'stop')) continue;
    const e = edges[at[0]];
    for (const far of [0, 1]) {
      const gap = far ? e.len - e.cum[at[1]] : e.cum[at[1]];
      const node = e.nodes[far ? e.nodes.length - 1 : 0];
      if (gap > (m === 'signal' ? 45 : 25) || !crossing(node)) continue;
      if (m === 'signal') net.signals.add(node);
      else signs.add(at[0] * 2 + far);
    }
  }
  for (const [n] of arms) {
    const list = real(n);
    if (list.length < 3) continue;
    const dir = list.map((a) => direction(net, edges[a >> 1], (a & 1) === 1));
    const top = Math.min(...list.map((a) => edges[a >> 1].way.k));
    const signal = net.signals.has(n);
    list.forEach((a, i) => {
      const e = edges[a >> 1];
      let trim = 0;
      list.forEach((b, j) => {
        const o = edges[b >> 1];
        if (i === j || (o.way.k === KLASS.service && e.way.k !== KLASS.service)) return;
        const t = turned(dir[i], dir[j]);
        if (t > 2.5) return;
        const s = Math.max(0.35, Math.sin(t));
        trim = Math.max(trim, (o.way.hw + (t < 1.2 ? e.way.hw * Math.cos(t) : 0)) / s + 1.2);
      });
      const end = e.end[a & 1];
      end.trim = Math.min(24, trim, e.len * 0.48);
      const arriving = !(e.way.oneway && (a & 1) === 0);
      const link = e.way.k === KLASS.ramp || e.way.k === KLASS.motorway;
      if (trim > 0 && arriving && e.len > 14) {
        if (signal) end.ctl = 1;
        else if (signs.has(a) || (!link && e.way.k > top && e.way.k !== KLASS.service && top < KLASS.ramp) || (e.way.k === KLASS.street && list.length > 3 && top === KLASS.street)) end.ctl = 2;
      }
      end.cross = signal && !link && e.len > 24 && (e.way.flags & FLAG.walk) !== 0;
    });
  }
}

/** A divided avenue crosses a street at two or four nodes. Their lights have to change together. */
function timers(net: Network) {
  const { edges, arms } = net;
  for (const n of net.signals) {
    if (net.clock.has(n)) continue;
    const group = [n];
    const seen = new Set(group);
    for (let q = 0; q < group.length; q++) {
      for (const a of arms.get(group[q]) ?? []) {
        const e = edges[a >> 1];
        const other = e.nodes[a & 1 ? 0 : e.nodes.length - 1];
        if (e.way.rail || e.len > 42 || seen.has(other) || !net.signals.has(other)) continue;
        seen.add(other);
        group.push(other);
      }
    }
    let main = { k: 99, dir: 0 };
    for (const g of group) for (const a of arms.get(g) ?? []) {
      const e = edges[a >> 1];
      if (!e.way.rail && e.len > 20 && e.way.k < main.k) main = { k: e.way.k, dir: direction(net, e, (a & 1) === 1) };
    }
    const seed = 1 + (Math.abs(Math.round(net.lon[n] * 1e5) * 31 + Math.round(net.lat[n] * 1e5) * 17) % 250);
    for (const g of group) net.clock.set(g, { seed, axis: main.dir });
  }
}

/** Finds the tracks that run in the street, like Main Street in Houston. */
function embed(net: Network) {
  const { lon, lat, edges } = net;
  const CELL = 0.0003;
  const key = (x: number, y: number) => Math.floor(x / CELL) * 400_009 + Math.floor(y / CELL);
  const want = new Map<number, [number, number][]>();
  const rails = edges.filter((e) => e.way.k === KLASS.light || e.way.k === KLASS.tram);
  const probe = (e: Edge) => {
    const out: [number, number][] = [];
    for (let i = 1; i < e.nodes.length; i++) out.push([(lon[e.nodes[i]] + lon[e.nodes[i - 1]]) / 2, (lat[e.nodes[i]] + lat[e.nodes[i - 1]]) / 2]);
    return out;
  };
  for (const e of rails) for (const [x, y] of probe(e)) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) want.set(key(x + dx * CELL, y + dy * CELL), []);
  edges.forEach((e, i) => {
    if (e.way.rail || e.way.tunnel || e.way.k <= KLASS.trunk) return;
    for (let s = 1; s < e.nodes.length; s++) {
      const a = e.nodes[s - 1], b = e.nodes[s];
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(lon[a] - lon[b]), Math.abs(lat[a] - lat[b])) / CELL));
      for (let k = 0; k <= n; k++) want.get(key(lon[a] + ((lon[b] - lon[a]) * k) / n, lat[a] + ((lat[b] - lat[a]) * k) / n))?.push([i, s]);
    }
  });
  for (const e of rails) {
    const pts = probe(e);
    let on = 0;
    for (const [x, y] of pts) {
      const kx = M * Math.cos(y * RAD);
      const hit = (want.get(key(x, y)) ?? []).some(([i, s]) => {
        const r = edges[i];
        if (r.way.bridge !== e.way.bridge) return false;
        const a = r.nodes[s - 1], b = r.nodes[s];
        const ax = (lon[a] - x) * kx, ay = (lat[a] - y) * M, dx = (lon[b] - lon[a]) * kx, dy = (lat[b] - lat[a]) * M;
        const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(ax + dx * t, ay + dy * t) < r.way.hw + 0.6;
      });
      if (hit) on++;
    }
    e.embedded = on > pts.length * 0.5;
  }
}

/** Cuts the network into the tiles the browser asks for. An edge belongs to the tile its middle lies in. */
export function cutTiles(net: Network): Map<string, RoadTile> {
  const { lon, lat, h, edges, arms } = net;
  const tiles = new Map<string, RoadTile>();
  const tile = (n: number) => {
    const x = Math.floor(mercX(lon[n]) * N);
    const y = Math.floor(mercY(lat[n]) * N);
    const key = `${x}/${y}`;
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { e: [], j: [], urban: 0 }));
    return { t, x, y };
  };
  const units = (n: number, x: number, y: number): [number, number, number] => [Math.round((mercX(lon[n]) * N - x) * ROAD_UNITS), Math.round((mercY(lat[n]) * N - y) * ROAD_UNITS), Math.round(h[n] * 100)];
  for (const e of edges) {
    if (e.way.tunnel) continue;
    const { t, x, y } = tile(e.nodes[e.nodes.length >> 1]);
    const w = e.way;
    const pts: number[] = [];
    let p = [0, 0, 0];
    for (const n of e.nodes) {
      const q = units(n, x, y);
      pts.push(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      p = q;
    }
    const ends = e.end.map((d) => [Math.round(d.trim * 10), d.ctl + (d.cross ? 4 : 0)]).flat();
    const out: TileEdge = [w.k, w.flags | (e.embedded ? FLAG.embedded : 0), w.f, w.b, w.c, Math.round(w.hw * 100), Math.round(w.lw * 100), ends[0], ends[1], ends[2], ends[3], w.turn && e.end[1].ctl === 1 ? w.turn : 0, pts];
    t.e.push(out);
  }
  for (const [n, list] of arms) {
    const roads = list.filter((a) => !edges[a >> 1].way.rail && !edges[a >> 1].way.tunnel);
    const real = roads.filter((a) => edges[a >> 1].way.k !== KLASS.service).length;
    if (roads.length < 2 && !(roads.length === 1 && edges[roads[0] >> 1].way.k === KLASS.street)) continue;
    const { t, x, y } = tile(n);
    if (real > 2) t.urban++;
    const u = units(n, x, y);
    const j: TileJunction = [
      u[0], u[1], u[2], net.clock.get(n)?.seed ?? 0, Math.round((net.clock.get(n)?.axis ?? 0) * 1000),
      roads.map((a) => {
        const e = edges[a >> 1];
        return [Math.round(direction(net, e, (a & 1) === 1) * 1000), Math.round(e.way.hw * 100), e.way.k, e.way.flags, Math.round(e.end[a & 1].trim * 10), a & 1] as [number, number, number, number, number, number];
      }),
    ];
    t.j.push(j);
  }
  return tiles;
}
