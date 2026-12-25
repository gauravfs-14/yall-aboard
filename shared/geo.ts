export type LngLat = [number, number];

export const EARTH = 6371008.8;
const RAD = Math.PI / 180;

/** Web Mercator, 0 to 1 across the world. */
export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);

export function haversine(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLon = (b[0] - a[0]) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(s));
}

/** Cumulative length in metres at each vertex of a line. */
export function cumulative(line: LngLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + haversine(line[i - 1], line[i]));
  return out;
}

/** Index of the last entry of sorted `arr` that is <= `v`, clamped so that i + 1 is valid. */
export function segmentAt(arr: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Linear interpolation of y over sorted x, clamped at both ends. */
export function interpolate(xs: ArrayLike<number>, ys: ArrayLike<number>, x: number): number {
  const n = xs.length;
  if (n === 0) return 0;
  if (n === 1 || x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const i = segmentAt(xs, x);
  const span = xs[i + 1] - xs[i];
  return span <= 0 ? ys[i + 1] : ys[i] + ((ys[i + 1] - ys[i]) * (x - xs[i])) / span;
}

export interface Snap {
  /** Distance along the line in metres. */
  along: number;
  /** Distance from the point to the line in metres. */
  off: number;
}

/**
 * Closest place on a line to a point, optionally restricted to a stretch [from, to].
 * Works in a local flat projection, which is accurate to centimetres at street scale.
 */
export function snapToLine(line: LngLat[], cum: number[], p: LngLat, from = 0, to = Infinity): Snap {
  const kx = Math.cos(p[1] * RAD) * RAD * EARTH;
  const ky = RAD * EARTH;
  let best = Infinity;
  let along = from;
  for (let i = 0; i < line.length - 1; i++) {
    if (cum[i + 1] < from) continue;
    if (cum[i] > to) break;
    const ax = (line[i][0] - p[0]) * kx;
    const ay = (line[i][1] - p[1]) * ky;
    const dx = (line[i + 1][0] - p[0]) * kx - ax;
    const dy = (line[i + 1][1] - p[1]) * ky - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
    if (d < best) {
      best = d;
      along = cum[i] + t * (cum[i + 1] - cum[i]);
    }
  }
  return { along: Math.min(Math.max(along, from), to), off: Math.sqrt(best) };
}

/** Douglas-Peucker with a tolerance in metres. Returns the indices that are kept. */
export function simplify(line: LngLat[], tolerance: number): number[] {
  const n = line.length;
  if (n < 3) return line.map((_, i) => i);
  const kx = Math.cos(line[0][1] * RAD) * RAD * EARTH;
  const ky = RAD * EARTH;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const dx = (line[b][0] - line[a][0]) * kx;
    const dy = (line[b][1] - line[a][1]) * ky;
    const len2 = dx * dx + dy * dy;
    let max = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = (line[i][0] - line[a][0]) * kx;
      const py = (line[i][1] - line[a][1]) * ky;
      const t = len2 > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / len2)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > max) {
        max = d;
        at = i;
      }
    }
    if (at > 0 && max > tolerance * tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** Google encoded polyline. Five decimals is a metre, which does for road links. Lanes need six. */
export function encodeLine(line: LngLat[], digits = 5): string {
  const k = 10 ** digits;
  let px = 0;
  let py = 0;
  let out = '';
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [lon, lat] of line) {
    const x = Math.round(lon * k);
    const y = Math.round(lat * k);
    put(y - py);
    put(x - px);
    px = x;
    py = y;
  }
  return out;
}

export function decodeLine(s: string, digits = 5): LngLat[] {
  const k = 10 ** digits;
  const out: LngLat[] = [];
  let i = 0;
  let x = 0;
  let y = 0;
  const get = () => {
    let shift = 0;
    let n = 0;
    let b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      n |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return n & 1 ? ~(n >> 1) : n >> 1;
  };
  while (i < s.length) {
    y += get();
    x += get();
    out.push([x / k, y / k]);
  }
  return out;
}

const BING = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Bing Maps point compression, the encoding TxDOT uses for its road links. */
export function decodeBing(s: string): LngLat[] {
  const out: LngLat[] = [];
  let x = 0;
  let y = 0;
  let i = 0;
  while (i < s.length) {
    let n = 0;
    let scale = 1;
    let b: number;
    do {
      b = BING.indexOf(s[i++]);
      if (b < 0) return out;
      n += (b & 31) * scale;
      scale *= 32;
    } while (b >= 32 && i < s.length);
    const diag = Math.floor((Math.sqrt(8 * n + 5) - 1) / 2);
    const ny = n - (diag * (diag + 1)) / 2;
    const nx = diag - ny;
    x += nx & 1 ? -((nx + 1) >> 1) : nx >> 1;
    y += ny & 1 ? -((ny + 1) >> 1) : ny >> 1;
    out.push([x / 1e5, y / 1e5]);
  }
  return out;
}

export function bearing(a: LngLat, b: LngLat): number {
  const dx = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * RAD);
  return (Math.atan2(dx, b[1] - a[1]) / RAD + 360) % 360;
}
