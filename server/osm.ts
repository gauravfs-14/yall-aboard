/**
 * Reads the roads and railways out of an OpenStreetMap extract (.osm.pbf), keeping only the parts of the
 * map that vehicles can reach. One pass: nodes come before ways in the file.
 */
import { closeSync, openSync, readSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { mercX, mercY } from '../shared/geo.ts';

export interface OsmWay {
  id: number;
  tags: Record<string, string>;
  /** Indices into the node arrays. */
  refs: number[];
}

export type Mark = 'signal' | 'stop' | 'yield' | 'crossing' | 'level';

/** Ground that belongs to the network: where trains are boarded and where cars are parked. */
export interface OsmArea {
  kind: 'platform' | 'parking';
  /** A platform may be mapped as a line along its edge. */
  closed: boolean;
  layer: number;
  refs: number[];
}

export interface OsmData {
  lon: Float64Array;
  lat: Float64Array;
  ways: OsmWay[];
  areas: OsmArea[];
  marks: Map<number, Mark>;
}

export const TILE_Z = 14;
const N = 2 ** TILE_Z;
export const tileKey = (lon: number, lat: number) => Math.floor(mercY(lat) * N) * N + Math.floor(mercX(lon) * N);

const ROADS = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'busway', 'pedestrian']);
const RAILS = new Set(['rail', 'light_rail', 'tram', 'subway']);
const TAGS = new Set([
  'highway', 'railway', 'oneway', 'lanes', 'lanes:forward', 'lanes:backward', 'lanes:both_ways', 'turn:lanes', 'turn:lanes:forward', 'turn:lanes:backward', 'layer', 'bridge', 'tunnel',
  'surface', 'service', 'junction', 'electrified', 'usage', 'access', 'sidewalk', 'name', 'embedded', 'maxspeed', 'covered', 'amenity', 'parking', 'public_transport', 'area', 'bus', 'location',
]);

class Reader {
  p = 0;
  b: Uint8Array;
  end: number;
  constructor(b: Uint8Array, p = 0, end = b.length) {
    this.b = b;
    this.p = p;
    this.end = end;
  }
  /** Unsigned varint. Plain arithmetic past 28 bits, because node ids no longer fit in 32. */
  u(): number {
    const { b } = this;
    let c = b[this.p++];
    if (c < 128) return c;
    let v = c & 127;
    c = b[this.p++];
    v |= (c & 127) << 7;
    if (c < 128) return v;
    c = b[this.p++];
    v |= (c & 127) << 14;
    if (c < 128) return v;
    c = b[this.p++];
    v |= (c & 127) << 21;
    if (c < 128) return v;
    let m = 2 ** 28;
    do {
      c = b[this.p++];
      v += (c & 127) * m;
      m *= 128;
    } while (c >= 128);
    return v;
  }
  s(): number {
    const v = this.u();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
  /** Calls back for every field, with a sub-reader for length-delimited ones. */
  fields(f: (tag: number, r: Reader, value: number) => void) {
    while (this.p < this.end) {
      const k = this.u();
      const wire = k & 7;
      if (wire === 0) f(k >> 3, this, this.u());
      else if (wire === 2) {
        const n = this.u();
        const stop = this.p + n;
        f(k >> 3, new Reader(this.b, this.p, stop), n);
        this.p = stop;
      } else if (wire === 5) this.p += 4;
      else if (wire === 1) this.p += 8;
    }
  }
}

class Grow<T extends Float64Array | Int32Array> {
  n = 0;
  a: T;
  private make: (n: number) => T;
  constructor(make: (n: number) => T, start = 1 << 20) {
    this.make = make;
    this.a = make(start);
  }
  push(v: number) {
    if (this.n === this.a.length) {
      const b = this.make(Math.ceil(this.a.length * 1.6));
      b.set(this.a as never);
      this.a = b;
    }
    this.a[this.n++] = v;
  }
}

function markOf(k: string, v: string): Mark | null {
  if (k === 'highway') return v === 'traffic_signals' ? 'signal' : v === 'stop' ? 'stop' : v === 'give_way' ? 'yield' : v === 'crossing' ? 'crossing' : null;
  return k === 'railway' && v === 'level_crossing' ? 'level' : null;
}

function areaOf(t: Record<string, string>): OsmArea['kind'] | null {
  if (t.amenity === 'parking') return !t.parking || t.parking === 'surface' ? 'parking' : null;
  if (t.railway === 'platform' || (t.public_transport === 'platform' && t.bus !== 'yes' && t.highway !== 'bus_stop' && t.highway !== 'platform')) return t.tunnel === 'yes' || t.location === 'underground' ? null : 'platform';
  return null;
}

export function readOsm(path: string, wanted: Set<number>): OsmData {
  const f64 = (n: number) => new Float64Array(n);
  const i32 = (n: number) => new Int32Array(n);
  const ids = new Grow(f64);
  const lons = new Grow(i32);
  const lats = new Grow(i32);
  const marks = new Map<number, Mark>();
  const ways: OsmWay[] = [];
  const areas: OsmArea[] = [];
  const text = new TextDecoder();

  const find = (id: number) => {
    let lo = 0;
    let hi = ids.n - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      const v = ids.a[m];
      if (v === id) return m;
      if (v < id) lo = m + 1;
      else hi = m - 1;
    }
    return -1;
  };

  const block = (b: Uint8Array) => {
    const strings: string[] = [];
    const groups: Reader[] = [];
    let gran = 100, lat0 = 0, lon0 = 0;
    new Reader(b).fields((t, r, v) => {
      if (t === 1) r.fields((_, q) => strings.push(text.decode(q.b.subarray(q.p, q.end))));
      else if (t === 2) groups.push(r);
      else if (t === 17) gran = v;
      else if (t === 19) lat0 = v;
      else if (t === 20) lon0 = v;
    });
    for (const g of groups) {
      g.fields((t, r) => {
        if (t === 2) {
          const part: Record<number, Reader> = {};
          r.fields((k, q) => (part[k] = q));
          const [id, la, lo, kv] = [part[1], part[8], part[9], part[10]];
          let i = 0, y = 0, x = 0;
          while (id.p < id.end) {
            i += id.s();
            y += la.s();
            x += lo.s();
            const lat = (lat0 + gran * y) * 1e-9;
            const lon = (lon0 + gran * x) * 1e-9;
            const keep = wanted.has(tileKey(lon, lat));
            if (keep) {
              ids.push(i);
              lons.push(Math.round(lon * 1e7));
              lats.push(Math.round(lat * 1e7));
            }
            if (kv) {
              for (let k = kv.u(); k !== 0; k = kv.u()) {
                const v = kv.u();
                const m = keep ? markOf(strings[k], strings[v]) : null;
                if (m) marks.set(ids.n - 1, m);
              }
            }
          }
        } else if (t === 3) {
          let id = 0;
          let keys: Reader | null = null, vals: Reader | null = null, refs: Reader | null = null;
          r.fields((k, q, v) => {
            if (k === 1) id = v;
            else if (k === 2) keys = q;
            else if (k === 3) vals = q;
            else if (k === 8) refs = q;
          });
          if (!keys || !vals || !refs) return;
          const K = keys as Reader, V = vals as Reader, R = refs as Reader;
          const tags: Record<string, string> = {};
          while (K.p < K.end) {
            const k = strings[K.u()];
            const v = V.u();
            if (TAGS.has(k)) tags[k] = strings[v];
          }
          const area = areaOf(tags);
          if (area) {
            const refs: number[] = [];
            let ref = 0;
            while (R.p < R.end) {
              ref += R.s();
              const i = find(ref);
              // Half a car park is worse than none.
              if (i < 0) return;
              refs.push(i);
            }
            const closed = refs.length > 3 && refs[0] === refs[refs.length - 1];
            if (closed) refs.pop();
            if (refs.length > 1 && (closed || area === 'platform')) areas.push({ kind: area, closed, layer: Number(tags.layer ?? 0) || 0, refs });
            return;
          }
          if (!(ROADS.has(tags.highway) && tags.service !== 'driveway' && tags.service !== 'drive-through') && !RAILS.has(tags.railway)) return;
          const line: number[] = [];
          const flush = () => {
            if (line.length > 1) ways.push({ id, tags, refs: line.slice() });
            line.length = 0;
          };
          let ref = 0;
          while (R.p < R.end) {
            ref += R.s();
            const i = find(ref);
            // A way that leaves the kept area is cut there.
            if (i < 0) flush();
            else line.push(i);
          }
          flush();
        }
      });
    }
  };

  const fd = openSync(path, 'r');
  const head = Buffer.alloc(4);
  let at = 0;
  while (readSync(fd, head, 0, 4, at) === 4) {
    const hb = Buffer.alloc(head.readUInt32BE(0));
    readSync(fd, hb, 0, hb.length, at + 4);
    let type = '';
    let size = 0;
    new Reader(hb).fields((t, r, v) => {
      if (t === 1) type = text.decode(r.b.subarray(r.p, r.end));
      else if (t === 3) size = v;
    });
    at += 4 + hb.length;
    if (type === 'OSMData') {
      const body = Buffer.alloc(size);
      readSync(fd, body, 0, size, at);
      new Reader(body).fields((t, r) => {
        if (t === 1) block(r.b.subarray(r.p, r.end));
        else if (t === 3) block(inflateSync(r.b.subarray(r.p, r.end)));
      });
    }
    at += size;
  }
  closeSync(fd);

  // Renumber so that only nodes used by a kept way remain.
  const used = new Int32Array(ids.n).fill(-1);
  let n = 0;
  for (const w of [...ways, ...areas]) for (const r of w.refs) if (used[r] < 0) used[r] = n++;
  const lon = new Float64Array(n);
  const lat = new Float64Array(n);
  for (let i = 0; i < ids.n; i++) {
    if (used[i] < 0) continue;
    lon[used[i]] = lons.a[i] / 1e7;
    lat[used[i]] = lats.a[i] / 1e7;
  }
  for (const w of [...ways, ...areas]) w.refs = w.refs.map((r) => used[r]);
  const kept = new Map<number, Mark>();
  for (const [i, m] of marks) if (used[i] >= 0) kept.set(used[i], m);
  return { lon, lat, ways, areas, marks: kept };
}
