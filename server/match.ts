/**
 * Puts a line drawn by an agency onto the real street or track. The agencies' lines wander across gardens
 * and medians. This finds the most plausible sequence of streets (a hidden Markov model over nearby roads)
 * and returns the path a vehicle takes along them: in its lane, on its side, over the bridges.
 */
import { cumulative, interpolate, snapToLine, type LngLat } from '../shared/geo.ts';
import { KLASS } from '../shared/roads.ts';
import type { Edge, Network } from './roads.ts';

const RAD = Math.PI / 180;
const M = 111320;
const STEP = 20;
const REACH = 45;
const BEST = 9;

export interface Matched {
  line: LngLat[];
  /** Metres above the street at each point. */
  h: number[];
  /** Lanes to the left of the path at each point, for spreading cars. */
  lanes: number[];
  /** Turns a distance along the original line into one along the new line. */
  along: (d: number) => number;
  /** Share of the line that was found on the network. */
  share: number;
}

export interface Taste {
  rail: boolean;
  /** Classes this vehicle normally uses. Others cost extra. */
  likes?: (k: number) => boolean;
  /** Metres over which turns are rounded. */
  round: number;
  /** Keep to the middle of the carriageway instead of the right lane. */
  middle?: boolean;
}

interface Cand {
  /** edge * 2 + (1 when travelled against its direction). */
  de: number;
  /** Metres from the start of the directed edge. */
  at: number;
  off: number;
  cost: number;
}

/** Vertex of the path before it is moved into its lane. */
interface Step {
  x: number;
  y: number;
  h: number;
  off: number;
  lanes: number;
}

export class Matcher {
  private net: Network;
  private grid = new Map<number, number[]>();
  private rail: boolean;
  private static CELL = 0.0005;

  constructor(net: Network, rail: boolean, near: LngLat[][]) {
    this.net = net;
    this.rail = rail;
    // Only the neighbourhood of the given lines is indexed. All of Texas would not fit.
    for (const line of near) {
      for (let i = 0; i < line.length; i++) {
        const a = line[Math.max(0, i - 1)], b = line[i];
        const n = Math.max(1, Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / Matcher.CELL));
        if (n > 4000) continue;
        for (let k = 0; k <= n; k++) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const c = this.key(a[0] + ((b[0] - a[0]) * k) / n + dx * Matcher.CELL, a[1] + ((b[1] - a[1]) * k) / n + dy * Matcher.CELL);
          if (!this.grid.has(c)) this.grid.set(c, []);
        }
      }
    }
    net.edges.forEach((e, i) => {
      if (e.way.rail !== rail) return;
      for (let s = 1; s < e.nodes.length; s++) {
        const a = e.nodes[s - 1], b = e.nodes[s];
        const x0 = Math.floor(Math.min(net.lon[a], net.lon[b]) / Matcher.CELL), x1 = Math.floor(Math.max(net.lon[a], net.lon[b]) / Matcher.CELL);
        const y0 = Math.floor(Math.min(net.lat[a], net.lat[b]) / Matcher.CELL), y1 = Math.floor(Math.max(net.lat[a], net.lat[b]) / Matcher.CELL);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) this.grid.get(x * 400_009 + y)?.push(i, s);
      }
    });
  }

  private key(x: number, y: number) {
    return Math.floor(x / Matcher.CELL) * 400_009 + Math.floor(y / Matcher.CELL);
  }

  private nearby(p: LngLat, dir: number, taste: Taste): Cand[] {
    const { net } = this;
    const kx = M * Math.cos(p[1] * RAD);
    const best = new Map<number, { at: number; off: number; dir: number; x: number; y: number }>();
    const seen = new Set<number>();
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) {
      const list = this.grid.get(this.key(p[0] + gx * Matcher.CELL, p[1] + gy * Matcher.CELL));
      if (!list) continue;
      for (let q = 0; q < list.length; q += 2) {
        const id = list[q] * 4096 + list[q + 1];
        if (seen.has(id)) continue;
        seen.add(id);
        const e = net.edges[list[q]];
        const a = e.nodes[list[q + 1] - 1], b = e.nodes[list[q + 1]];
        const ax = (net.lon[a] - p[0]) * kx, ay = (net.lat[a] - p[1]) * M;
        const dx = (net.lon[b] - net.lon[a]) * kx, dy = (net.lat[b] - net.lat[a]) * M;
        const l2 = dx * dx + dy * dy;
        if (!l2) continue;
        const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2));
        const off = Math.hypot(ax + dx * t, ay + dy * t);
        if (off > REACH || off >= (best.get(list[q])?.off ?? Infinity)) continue;
        best.set(list[q], { off, at: e.cum[list[q + 1] - 1] + Math.sqrt(l2) * t, dir: Math.atan2(dx, dy), x: ax + dx * t, y: ay + dy * t });
      }
    }
    const out: Cand[] = [];
    for (const [i, c] of best) {
      const e = net.edges[i];
      const w = e.way;
      for (const rev of [0, 1]) {
        const turn = 1 - Math.cos(dir - c.dir - (rev ? Math.PI : 0));
        let cost = (c.off / (this.rail ? 9 : 7.5)) ** 2 / 2 + turn * 4 + w.shy + (taste.likes && !taste.likes(w.k) ? 2.5 : 0);
        if (rev && w.oneway) cost += 7;
        if (this.rail) {
          // Trains keep right. With a second track to the right of this one, this is the track for the other way.
          const go = c.dir + (rev ? Math.PI : 0);
          const rx = Math.cos(go), ry = -Math.sin(go);
          for (const o of best.values()) {
            const gap = (o.x - c.x) * rx + (o.y - c.y) * ry;
            if (gap > 2.5 && gap < 9 && Math.abs(Math.cos(o.dir - c.dir)) > 0.97) {
              cost += 1.2;
              break;
            }
          }
        }
        if (w.tunnel && !this.rail) cost += 1;
        out.push({ de: i * 2 + rev, at: rev ? e.len - c.at : c.at, off: c.off, cost: Math.min(cost, 30) });
      }
    }
    return out.sort((a, b) => a.cost - b.cost).slice(0, BEST);
  }

  /** Directed edges that can follow a directed edge. Trains cannot turn sharply, buses rarely turn round. */
  private follow = new Map<number, [number, number][]>();
  private after(de: number): [number, number][] {
    let out = this.follow.get(de);
    if (out) return out;
    out = [];
    const e = this.net.edges[de >> 1];
    const node = de & 1 ? e.nodes[0] : e.nodes[e.nodes.length - 1];
    const heading = this.heading(de, true);
    for (const a of this.net.arms.get(node) ?? []) {
      const o = this.net.edges[a >> 1];
      if (o.way.rail !== this.rail) continue;
      const next = (a >> 1) * 2 + (a & 1);
      const t = Math.cos(this.heading(next, false) - heading);
      const same = a >> 1 === de >> 1;
      if (this.rail && (same || t < 0.7)) continue;
      out.push([next, (same ? 80 : t < -0.7 ? 25 : 0) + (o.way.oneway && a & 1 ? 40 : 0)]);
    }
    this.follow.set(de, out);
    return out;
  }

  private heading(de: number, end: boolean): number {
    const e = this.net.edges[de >> 1];
    const n = e.nodes;
    // Travel direction at the last (end) or first metre of a directed edge.
    const back = (de & 1) === 1;
    const tail = end !== back;
    let i = tail ? n.length - 2 : 1;
    const from = tail ? n[n.length - 1] : n[0];
    while (tail ? i > 0 && e.len - e.cum[i] < 5 : i < n.length - 1 && e.cum[i] < 5) i += tail ? -1 : 1;
    const a = tail ? n[i] : from, b = tail ? from : n[i];
    const { lon, lat } = this.net;
    return Math.atan2((lon[b] - lon[a]) * Math.cos(lat[a] * RAD), lat[b] - lat[a]) + (back ? Math.PI : 0);
  }

  /** Shortest ways from one place to the given places, up to a limit. */
  private routes(from: Cand, to: Cand[], limit: number): ({ d: number; path: number[] } | null)[] {
    const out: ({ d: number; path: number[] } | null)[] = to.map(() => null);
    const want = new Map<number, number[]>();
    to.forEach((c, i) => {
      if (c.de === from.de && c.at >= from.at - 4) out[i] = { d: Math.max(0, c.at - from.at), path: [] };
      else want.set(c.de, [...(want.get(c.de) ?? []), i]);
    });
    if (!want.size) return out;
    const best = new Map<number, number>([[from.de, 0]]);
    const prev = new Map<number, number>();
    const open: [number, number][] = [[this.net.edges[from.de >> 1].len - from.at, from.de]];
    while (open.length) {
      let q = 0;
      for (let k = 1; k < open.length; k++) if (open[k][0] < open[q][0]) q = k;
      const [d, de] = open[q];
      open[q] = open[open.length - 1];
      open.pop();
      if (d > limit) break;
      for (const [next, extra] of this.after(de)) {
        const start = d + extra;
        if (start >= (best.get(next) ?? Infinity) || start > limit) continue;
        best.set(next, start);
        prev.set(next, de);
        for (const i of want.get(next) ?? []) {
          const total = start + to[i].at;
          if (out[i] && out[i]!.d <= total) continue;
          const path = [next];
          for (let p = de; p !== from.de; p = prev.get(p)!) path.push(p);
          out[i] = { d: total, path: path.reverse() };
        }
        open.push([start + this.net.edges[next >> 1].len, next]);
      }
    }
    return out;
  }

  match(line: LngLat[], taste: Taste): Matched | null {
    const cum = cumulative(line);
    const total = cum[cum.length - 1];
    if (total < 30) return null;
    const n = Math.max(2, Math.ceil(total / STEP) + 1);
    const xsAll = line.map((p) => p[0]);
    const ys = line.map((p) => p[1]);
    const place = (d: number): LngLat => [interpolate(cum, xsAll, d), interpolate(cum, ys, d)];
    const ds: number[] = [];
    const pts: LngLat[] = [];
    for (let i = 0; i < n; i++) {
      ds.push((total * i) / (n - 1));
      pts.push(place(ds[i]));
    }
    interface Col { c: Cand[]; score: number[]; from: number[]; path: number[][]; start: boolean }
    const cols: Col[] = [];
    let prior: Col | null = null;
    let gap = 0;
    for (let i = 0; i < n; i++) {
      const a = place(Math.max(0, ds[i] - 12)), b = place(Math.min(total, ds[i] + 12));
      const dir = Math.atan2((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]);
      const c = this.nearby(pts[i], dir, taste);
      const col: Col = { c, score: c.map((x) => x.cost), from: c.map(() => -1), path: c.map(() => []), start: true };
      if (c.length && prior) {
        const straight = Math.hypot((pts[i][0] - pts[i - 1 - gap][0]) * M * Math.cos(pts[i][1] * RAD), (pts[i][1] - pts[i - 1 - gap][1]) * M);
        const score = c.map(() => Infinity);
        prior.c.forEach((p, k) => {
          if (prior!.score[k] === Infinity) return;
          const r = this.routes(p, c, straight * 2.2 + 150);
          r.forEach((x, j) => {
            if (!x) return;
            const s = prior!.score[k] + Math.abs(x.d - straight) / 6 + c[j].cost;
            if (s < score[j]) {
              score[j] = s;
              col.from[j] = k;
              col.path[j] = x.path;
            }
          });
        });
        if (score.some((s) => s < Infinity)) {
          col.score = score;
          col.start = false;
        }
      }
      if (!c.length) {
        // Two hundred metres without a road is not a gap in the data any more.
        if (++gap > 4) prior = null;
      } else {
        prior = col;
        gap = 0;
      }
      cols.push(col);
    }

    // Walk back through the best choices, one unbroken stretch at a time.
    const pick = new Array<number>(n).fill(-1);
    let i = n - 1;
    while (i >= 0) {
      if (!cols[i].c.length) {
        i--;
        continue;
      }
      let k = cols[i].score.indexOf(Math.min(...cols[i].score));
      for (;;) {
        pick[i] = k;
        if (cols[i].start) break;
        k = cols[i].from[k];
        do i--;
        while (!cols[i].c.length);
      }
      i--;
    }

    const steps: Step[] = [];
    let hits = 0;
    let last = -1;
    for (let j = 0; j < n; j++) {
      if (pick[j] < 0) {
        // Off the map, a bus yard or a new street: keep the agency's own line.
        steps.push({ x: pts[j][0], y: pts[j][1], h: steps.length ? steps[steps.length - 1].h * 0.5 : 0, off: this.rail || taste.middle ? 0 : 1.6, lanes: 1 });
        last = -1;
        continue;
      }
      const col = cols[j];
      const c = col.c[pick[j]];
      if (c.off < 25) hits++;
      if (last >= 0 && !col.start) {
        const p = cols[last].c[pick[last]];
        const path = col.path[pick[j]];
        if (!path.length) this.walk(steps, p.de, p.at, c.at, taste);
        else {
          this.walk(steps, p.de, p.at, this.net.edges[p.de >> 1].len, taste);
          path.forEach((de, q) => this.walk(steps, de, 0, q === path.length - 1 ? c.at : this.net.edges[de >> 1].len, taste));
        }
      } else this.walk(steps, c.de, c.at, c.at, taste);
      last = j;
    }
    const path = drive(steps, taste);
    if (path.line.length < 2) return null;

    // Follow the new line with the samples of the old one, so distances can be carried over.
    const newCum = cumulative(path.line);
    const alongs: number[] = [];
    let pos = 0;
    const end = newCum[newCum.length - 1];
    for (let j = 0; j < n; j++) {
      const p: LngLat = pick[j] < 0 ? pts[j] : this.spot(cols[j].c[pick[j]]);
      const s = j === 0 ? snapToLine(path.line, newCum, p, 0, 60) : snapToLine(path.line, newCum, p, Math.max(0, pos - 1), pos + STEP * 3 + 60);
      pos = Math.max(pos, s.along);
      alongs.push(j === n - 1 ? Math.max(pos, end - 5) : pos);
    }
    return { ...path, along: (d) => interpolate(ds, alongs, d), share: hits / n };
  }

  private spot(c: Cand): LngLat {
    const e = this.net.edges[c.de >> 1];
    const d = c.de & 1 ? e.len - c.at : c.at;
    const { lon, lat } = this.net;
    return [interpolate(e.cum, e.nodes.map((n) => lon[n]), d), interpolate(e.cum, e.nodes.map((n) => lat[n]), d)];
  }

  /** Adds the stretch from a to b metres along a directed edge. */
  private walk(out: Step[], de: number, a: number, b: number, taste: Taste) {
    const e: Edge = this.net.edges[de >> 1];
    const { lon, lat, h } = this.net;
    const back = (de & 1) === 1;
    const w = e.way;
    const wrong = back && w.oneway;
    const mine = w.oneway ? w.f : back ? w.b : w.f;
    // The right lane of this side. The line in the map runs along the middle of the pavement.
    const off = w.rail ? 0 : wrong ? 0 : taste.middle ? (w.oneway ? 0 : ((w.f + w.b + w.c - mine) / 2) * w.lw) : ((w.f + w.b + w.c) / 2 - 0.5) * w.lw - (w.k === KLASS.service && !w.oneway ? 0.2 : 0);
    const put = (d: number) => {
      const s = back ? e.len - d : d;
      let i = 0;
      while (i < e.cum.length - 2 && e.cum[i + 1] < s) i++;
      const f = Math.min(1, Math.max(0, (s - e.cum[i]) / (e.cum[i + 1] - e.cum[i] || 1)));
      const p = e.nodes[i], q = e.nodes[i + 1];
      const v = { x: lon[p] + (lon[q] - lon[p]) * f, y: lat[p] + (lat[q] - lat[p]) * f, h: w.tunnel ? -7 : h[p] + (h[q] - h[p]) * f, off, lanes: mine };
      const o = out[out.length - 1];
      if (o && Math.abs(o.x - v.x) < 3e-7 && Math.abs(o.y - v.y) < 3e-7) {
        // The joint between two streets belongs to the wider one's idea of a lane only halfway.
        if (o.off !== v.off) out[out.length - 1] = { ...v, off: (o.off + v.off) / 2 };
        return;
      }
      out.push(v);
    };
    put(a);
    const cuts = back ? e.cum.map((c) => e.len - c).reverse() : e.cum;
    for (const c of cuts) if (c > a + 0.05 && c < b - 0.05) put(c);
    if (b > a) put(b);
  }
}

/** Moves the path into its lane and rounds the corners the way a long vehicle has to take them. */
function drive(steps: Step[], taste: Taste): { line: LngLat[]; h: number[]; lanes: number[] } {
  if (steps.length < 2) return { line: [], h: [], lanes: [] };
  const lat0 = steps[0].y;
  const kx = M * Math.cos(lat0 * RAD);
  // Working copy in metres. One scale for the whole line is a fraction of a percent off, which rounding a corner can stand.
  let p = steps.map((s) => ({ x: (s.x - steps[0].x) * kx, y: (s.y - lat0) * M, h: s.h, off: s.off, lanes: s.lanes }));
  const clean = [p[0]];
  for (let i = 1; i < p.length; i++) if (Math.hypot(p[i].x - clean[clean.length - 1].x, p[i].y - clean[clean.length - 1].y) > 0.3) clean.push(p[i]);
  p = clean;
  if (p.length < 2) return { line: [], h: [], lanes: [] };

  // Resample closely, easing from one lane offset to the next over some thirty metres.
  const cum = [0];
  for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  if (p.some((s) => s.off)) {
    const off = p.map((_, i) => {
      let sum = 0, weight = 0;
      for (let j = i; j >= 0 && cum[i] - cum[j] < 18; j--) {
        const w = 18 - (cum[i] - cum[j]);
        sum += p[j].off * w;
        weight += w;
      }
      for (let j = i + 1; j < p.length && cum[j] - cum[i] < 18; j++) {
        const w = 18 - (cum[j] - cum[i]);
        sum += p[j].off * w;
        weight += w;
      }
      return sum / weight;
    });
    // Shift every segment sideways and join neighbours where the shifted lines cross.
    const seg = p.slice(1).map((b, i) => {
      const a = p[i];
      const len = cum[i + 1] - cum[i];
      return { ux: (b.x - a.x) / len, uy: (b.y - a.y) / len };
    });
    const moved = p.map((q, i) => {
      const a = seg[Math.max(0, i - 1)], b = seg[Math.min(seg.length - 1, i)];
      let nx = a.uy + b.uy, ny = -a.ux - b.ux;
      const l = Math.hypot(nx, ny);
      if (l < 0.35) {
        nx = a.uy;
        ny = -a.ux;
      } else {
        // Length of the mitre: the sharper the corner, the further out the crossing.
        const cos = l / 2;
        nx = nx / l / Math.max(0.5, cos);
        ny = ny / l / Math.max(0.5, cos);
      }
      return { ...q, x: q.x + nx * off[i], y: q.y + ny * off[i] };
    });
    // On the inside of a corner short pieces can end up pointing backwards. They are folded away.
    let list = moved.map((q, i) => ({ q, i }));
    for (let round = 0; round < 6; round++) {
      let bad = false;
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i];
        const s = seg[Math.min(seg.length - 1, a.i)];
        if ((b.q.x - a.q.x) * s.ux + (b.q.y - a.q.y) * s.uy < 0 && list.length > 3) {
          list.splice(i - 1, 2, { q: { ...a.q, x: (a.q.x + b.q.x) / 2, y: (a.q.y + b.q.y) / 2, h: (a.q.h + b.q.h) / 2 }, i: b.i });
          bad = true;
        }
      }
      if (!bad) break;
    }
    p = list.map((l) => l.q);
  }

  const cc = [0];
  for (let i = 1; i < p.length; i++) cc.push(cc[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
  const L = cc[cc.length - 1];
  const step = 2.5;
  const n = Math.max(2, Math.round(L / step) + 1);
  const xs = new Float64Array(n), yy = new Float64Array(n), hh = new Float64Array(n), ll = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const d = (L * i) / (n - 1);
    while (j < cc.length - 2 && cc[j + 1] < d) j++;
    const f = Math.min(1, Math.max(0, (d - cc[j]) / (cc[j + 1] - cc[j] || 1)));
    xs[i] = p[j].x + (p[j + 1].x - p[j].x) * f;
    yy[i] = p[j].y + (p[j + 1].y - p[j].y) * f;
    hh[i] = p[j].h + (p[j + 1].h - p[j].h) * f;
    ll[i] = p[f < 0.5 ? j : j + 1].lanes;
  }
  const blur = (a: Float64Array, sigma: number) => {
    const r = Math.ceil((sigma * 2.2) / step);
    const w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-((i * step) ** 2) / (2 * sigma * sigma)));
    return Float64Array.from(a, (_, i) => {
      // The window shrinks near the ends, so the path keeps its first and last point.
      const q = Math.min(r, i, n - 1 - i);
      let s = a[i] * w[0], t = w[0];
      for (let k = 1; k <= q; k++) {
        s += (a[i - k] + a[i + k]) * w[k];
        t += 2 * w[k];
      }
      return s / t;
    });
  };
  const sx = blur(xs, taste.round), sy = blur(yy, taste.round);
  // Tunnels are marked as seven metres down. Trains need a slope to get there.
  if (hh.some((v) => v < 0)) hh.set(blur(hh, 22));

  const keep = thin(sx, sy, hh);
  const line: LngLat[] = [];
  const h: number[] = [];
  const lanes: number[] = [];
  for (const i of keep) {
    line.push([steps[0].x + sx[i] / kx, lat0 + sy[i] / M]);
    h.push(Math.abs(hh[i]) < 0.05 ? 0 : hh[i]);
    lanes.push(ll[i]);
  }
  return { line, h, lanes };
}

/** Drops points that a straight line, in plan and in height, passes within a hand's width of. */
function thin(x: Float64Array, y: Float64Array, h: Float64Array): number[] {
  const n = x.length;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const dx = x[b] - x[a], dy = y[b] - y[a];
    const l2 = dx * dx + dy * dy;
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = x[i] - x[a], py = y[i] - y[a];
      const t = l2 > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / l2)) : 0;
      const e = Math.hypot(px - t * dx, py - t * dy) + Math.abs(h[i] - h[a] - (h[b] - h[a]) * t) * 1.2;
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (at > 0 && worst > 0.14) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}
