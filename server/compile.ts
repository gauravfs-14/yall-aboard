/**
 * Compiles GTFS zips into one compact file per agency, and OpenStreetMap into the streets they run on: `npm run data`
 *
 * Trips repeat the same running times all day, so times are stored once per distinct profile and a trip
 * is just (pattern, profile, service, start). CapMetro goes from 243 MB of CSV to a few MB.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { cumulative, decodeLine, encodeLine, haversine, interpolate, simplify, snapToLine, type LngLat } from '../shared/geo.ts';
import type { Mode, RouteInfo } from '../shared/types.ts';
import { KLASS } from '../shared/roads.ts';
import { AGENCIES, type AgencyConfig } from './agencies.ts';
import { eachRecord } from './csv.ts';
import { Matcher } from './match.ts';
import { readOsm, TILE_Z, tileKey } from './osm.ts';
import { buildNetwork, cutTiles } from './roads.ts';
import { writeTiles } from './tiles.ts';
import { roadLinks, type PlacedLink } from './traffic.ts';

export interface Compiled {
  id: string;
  tz: string;
  from: string;
  to: string;
  routes: RouteInfo[];
  stops: { id: string[]; name: string[]; lon: number[]; lat: number[]; rail: number[] };
  /** Encoded polylines with six decimals. */
  shapes: string[];
  /** Height above the ground at each point of a shape in decimetres, as differences. Zero for a shape that stays down. */
  heights: (number[] | 0)[];
  patterns: { route: number; shape: number; head: string; stops: number[]; d: number[] }[];
  /** Arrivals then departures, in seconds after the trip's start. */
  profiles: number[][];
  services: { days: number; from: string; to: string; add: string[]; remove: string[] }[];
  trips: { id: string[]; num: string[]; pattern: number[]; profile: number[]; service: number[]; start: number[] };
}

const FILES = /(^|\/)(agency|routes|trips|stops|stop_times|calendar|calendar_dates|shapes)\.txt$/;
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function seconds(s: string): number {
  if (!s) return -1;
  const [h, m, sec] = s.split(':');
  return +h * 3600 + +m * 60 + +(sec ?? 0);
}

function modeOf(type: number, id: string, name: string): Mode {
  // METRORapid is a bus with its own lanes that the feed files under light rail.
  if (id === 'metro' && /silver line/i.test(name)) return 'bus';
  if (id === 'amtrak') return 'amtrak';
  if (/trolley|streetcar/i.test(name)) return 'streetcar';
  if (type === 2 || (id === 'dart' && /silver line/i.test(name)) || /metro rail|texrail|trinity railway/i.test(name)) return 'commuter';
  if (type === 5) return 'streetcar';
  if (type === 0 || type === 1) return 'lightrail';
  return 'bus';
}

/** Agencies shout. "NORTH LAMAR/SOUTH CONGRESS" reads better as "North Lamar/South Congress". */
export function calm(s: string): string {
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length < 5 || s !== s.toUpperCase() || !/[A-Z]{4}/.test(s)) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s/&(.-])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/\b(Tc|Cbd|Tre|Dfw|Utsa|Ut|Ih|Us|Sh|Fm|Nb|Sb|Eb|Wb|Tmc|Va|Smu|Unt|Lbj|Mlk|Ii|Iii|Iv)\b/g, (m) => m.toUpperCase())
    .replace(/\b(\d+)(St|Nd|Rd|Th)\b/gi, (_, n, x) => n + x.toLowerCase());
}

/** "MCKINNEY @ MAPLE - N - NS" says which corner the pole stands on. Riders need the crossing: "McKinney & Maple". */
export function corner(name: string): string {
  return calm(name)
    .replace(/\s*-\s*[NSEW]\s*-\s*(NS|FS|MB)\s*\d*$/i, '')
    .replace(/\s*\\\s*/g, '/')
    .replace(/\s+@\s+/g, ' & ')
    .replace(/\s+(\([NSEW]B\)|[NSEWM]B)$/i, '')
    .replace(/\bUh\b/g, 'UH')
    .replace(/\bHcc\b/g, 'HCC')
    .replace(/\s+Amtrak( Station)?$/i, '')
    .replace(/\b(\d*(?:1ST|2ND|3RD|\dTH))\b/gi, (m) => m.toLowerCase())
    .replace(/\bMc([a-z])(?=[a-z]{2})/g, (_, a) => `Mc${a.toUpperCase()}`);
}

/** "S - Green Line - Buckner" and "Tech Ridge Park & Ride NB" are control room shorthand. A sign says "Buckner" and "Tech Ridge Park & Ride". */
export function destination(head: string, route: string): string {
  const s = calm(head)
    .replace(/^([NSEW] - (.*? Line|TRE)|M-Line Streetcar) - /, '')
    .replace(/^METRORail\s*-\s*(.*)$/, (_, to) => calm(to))
    .replace(/^(-|To|TO)\s+/, '')
    .replace(/\s+([NSEWIO]B|Inbound|Outbound)$/, '')
    .replace(/-[IO]B$/, '')
    .replace(/\bUtrgv\b/, 'UTRGV');
  return /^(In|Out)bound$/.test(s) ? `${route}, ${s.toLowerCase()}` : s || route;
}

export function compile(cfg: AgencyConfig, zip: Uint8Array): Compiled {
  const raw = unzipSync(zip, { filter: (f) => FILES.test(f.name) });
  const file = (name: string) => raw[Object.keys(raw).find((k) => k.endsWith(`${name}.txt`) && k.split('/').pop() === `${name}.txt`) ?? ''];

  let tz = 'America/Chicago';
  eachRecord(file('agency'), (g) => {
    if (cfg.id !== 'amtrak') tz = g('agency_timezone') || tz;
  });
  if (cfg.id === 'amtrak') tz = 'America/New_York';
  if (tz === 'US/Central') tz = 'America/Chicago';

  const routes: RouteInfo[] = [];
  const routeIx = new Map<string, number>();
  eachRecord(file('routes'), (g) => {
    const type = +g('route_type');
    const long = g('route_long_name');
    if (cfg.only && (!cfg.only.test(long) || type === 3)) return;
    const short = g('route_short_name');
    routeIx.set(g('route_id'), routes.length);
    const color = g('route_color') || '3D4DB7';
    routes.push({
      id: g('route_id'),
      short: (short || long).replace(/^0+(?=\d)/, ''),
      long: calm(long.replace(new RegExp(`^${short.replace(/[^\w]/g, '.')}\\s*-\\s*`), '').replace(/^(DART LIGHT RAIL -|METRORAIL)\s+/, '')) || short,
      color: `#${color.replace('#', '')}`,
      mode: modeOf(type, cfg.id, `${short} ${long}`),
    });
  });

  const services: Compiled['services'] = [];
  const serviceIx = new Map<string, number>();
  const service = (id: string) => {
    let i = serviceIx.get(id);
    if (i === undefined) {
      i = services.length;
      serviceIx.set(id, i);
      services.push({ days: 0, from: '99999999', to: '00000000', add: [], remove: [] });
    }
    return services[i];
  };
  eachRecord(file('calendar'), (g) => {
    const s = service(g('service_id'));
    s.days = DAYS.reduce((m, d, i) => m | (g(d) === '1' ? 1 << i : 0), 0);
    s.from = g('start_date');
    s.to = g('end_date');
  });
  eachRecord(file('calendar_dates'), (g) => {
    const s = service(g('service_id'));
    (g('exception_type') === '1' ? s.add : s.remove).push(g('date'));
  });

  const stopIx = new Map<string, number>();
  const allStops: { id: string; name: string; lon: number; lat: number }[] = [];
  eachRecord(file('stops'), (g) => {
    const lat = +g('stop_lat');
    const lon = +g('stop_lon');
    if (!lat || !lon) return;
    stopIx.set(g('stop_id'), allStops.length);
    allStops.push({ id: g('stop_id'), name: corner(g('stop_name')), lon, lat });
  });

  const shapePts = new Map<string, { seq: number; p: LngLat; d: number }[]>();
  eachRecord(file('shapes'), (g) => {
    const id = g('shape_id');
    let a = shapePts.get(id);
    if (!a) shapePts.set(id, (a = []));
    const d = g('shape_dist_traveled');
    a.push({ seq: +g('shape_pt_sequence'), p: [+g('shape_pt_lon'), +g('shape_pt_lat')], d: d === '' ? -1 : +d });
  });

  interface RawTrip {
    id: string;
    num: string;
    route: number;
    service: number;
    head: string;
    shape: string;
    times: { seq: number; stop: number; arr: number; dep: number; d: number }[];
  }
  const rawTrips = new Map<string, RawTrip>();
  eachRecord(file('trips'), (g) => {
    const route = routeIx.get(g('route_id'));
    if (route === undefined || !serviceIx.has(g('service_id'))) return;
    // 421 and 422 are the through cars carried by trains 1, 2, 21 and 22, not trains of their own.
    if (cfg.id === 'amtrak' && /^42[12]$/.test(g('trip_short_name'))) return;
    const short = routes[route].short;
    const head = destination(g('trip_headsign').replace(new RegExp(`^${short.replace(/[^\w]/g, '.')}\\s+(?=\\S)`), ''), routes[route].long);
    rawTrips.set(g('trip_id'), {
      id: g('trip_id'),
      num: g('trip_short_name'),
      route,
      service: serviceIx.get(g('service_id'))!,
      head,
      shape: g('shape_id'),
      times: [],
    });
  });
  eachRecord(file('stop_times'), (g) => {
    const t = rawTrips.get(g('trip_id'));
    const stop = stopIx.get(g('stop_id'));
    if (!t || stop === undefined) return;
    const arr = seconds(g('arrival_time'));
    const dep = seconds(g('departure_time'));
    const d = g('shape_dist_traveled');
    t.times.push({ seq: +g('stop_sequence'), stop, arr: arr < 0 ? dep : arr, dep: dep < 0 ? arr : dep, d: d === '' ? -1 : +d });
  });

  // Shapes: measured on the original points, stored simplified to about a metre and a half.
  const shapes: string[] = [];
  const shapeByLine = new Map<string, number>();
  const shapeData = new Map<string, { ix: number; line: LngLat[]; cum: number[]; feed: number[] | null; scale: number }>();
  const shapeFor = (key: string, make: () => { p: LngLat; d: number }[]) => {
    let s = shapeData.get(key);
    if (s) return s;
    const pts = make().filter((p, i, a) => i === 0 || p.p[0] !== a[i - 1].p[0] || p.p[1] !== a[i - 1].p[1]);
    const line = pts.map((p) => p.p);
    const cum = cumulative(line);
    const kept = simplify(line, cfg.id === 'amtrak' ? 4 : 1.5).map((i) => line[i]);
    const keptCum = cumulative(kept);
    const total = cum[cum.length - 1];
    const feed = pts.length > 1 && pts[pts.length - 1].d > 0 && pts.every((p, i) => p.d >= 0 && (i === 0 || p.d >= pts[i - 1].d)) ? pts.map((p) => p.d) : null;
    // CapMetro publishes a copy of the same shape for nearly every trip.
    const enc = encodeLine(kept, 6);
    let ix = shapeByLine.get(enc);
    if (ix === undefined) {
      ix = shapes.length;
      shapes.push(enc);
      shapeByLine.set(enc, ix);
    }
    s = { ix, line, cum, feed, scale: total > 0 ? keptCum[keptCum.length - 1] / total : 1 };
    shapeData.set(key, s);
    return s;
  };

  const patterns: Compiled['patterns'] = [];
  const patternIx = new Map<string, number>();
  const profiles: number[][] = [];
  const profileIx = new Map<string, number>();
  const trips: Compiled['trips'] = { id: [], num: [], pattern: [], profile: [], service: [], start: [] };
  const usedStops = new Map<number, number>();
  const stops: Compiled['stops'] = { id: [], name: [], lon: [], lat: [], rail: [] };
  const useStop = (i: number, rail: boolean) => {
    let n = usedStops.get(i);
    if (n === undefined) {
      n = stops.id.length;
      usedStops.set(i, n);
      const s = allStops[i];
      stops.id.push(s.id);
      stops.name.push(s.name);
      stops.lon.push(+s.lon.toFixed(5));
      stops.lat.push(+s.lat.toFixed(5));
      stops.rail.push(0);
    }
    if (rail) stops.rail[n] = 1;
    return n;
  };

  for (const t of rawTrips.values()) {
    if (t.times.length < 2) continue;
    t.times.sort((a, b) => a.seq - b.seq);
    if (t.times[0].dep < 0 || t.times[t.times.length - 1].arr < 0) continue;
    const seq = t.times.map((x) => x.stop);
    const key = `${t.route}|${t.shape}|${t.head}|${seq.join(',')}`;
    let pi = patternIx.get(key);
    if (pi === undefined) {
      const pts = shapePts.get(t.shape)?.sort((a, b) => a.seq - b.seq);
      // Amtrak draws a route once and uses that line in both directions.
      const first = allStops[seq[0]];
      const last = allStops[seq[seq.length - 1]];
      const gap = (a: { lon: number; lat: number }, b: { p: LngLat }) => haversine([a.lon, a.lat], b.p);
      const back = !!pts && gap(first, pts[pts.length - 1]) + gap(last, pts[0]) + 2000 < gap(first, pts[0]) + gap(last, pts[pts.length - 1]);
      const s = pts
        ? shapeFor(back ? `${t.shape}<` : t.shape, () => (back ? pts.map((p) => ({ ...p, d: -1 })).reverse() : pts))
        : shapeFor(`stops:${seq.join(',')}`, () => t.times.map((x) => ({ p: [allStops[x.stop].lon, allStops[x.stop].lat], d: -1 })));
      if (s.line.length < 2) continue;
      pi = patterns.length;
      patternIx.set(key, pi);
      // Streetcars stop at street corners like buses do, so those do not count as stations.
      const rail = routes[t.route].mode !== 'bus' && routes[t.route].mode !== 'streetcar';
      patterns.push({
        route: t.route,
        shape: s.ix,
        head: t.head,
        stops: seq.map((i) => useStop(i, rail)),
        d: placeStops(s, t.times.map((x) => ({ p: [allStops[x.stop].lon, allStops[x.stop].lat] as LngLat, d: x.d }))).map((d) => Math.round(d * s.scale)),
      });
    }
    const start = t.times[0].dep;
    const d = patterns[pi].d;
    fillTimes(t.times, d);
    const arr = t.times.map((x) => x.arr - start);
    const dep = t.times.map((x) => x.dep - start);
    arr[0] = 0;
    const prof = arr.concat(dep);
    const pk = prof.join(',');
    let fi = profileIx.get(pk);
    if (fi === undefined) {
      fi = profiles.length;
      profileIx.set(pk, fi);
      profiles.push(prof);
    }
    trips.id.push(t.id);
    trips.num.push(cfg.id === 'amtrak' ? t.num : '');
    trips.pattern.push(pi);
    trips.profile.push(fi);
    trips.service.push(t.service);
    trips.start.push(start);
  }

  let from = '99999999';
  let to = '00000000';
  for (const s of services) {
    for (const d of [s.days ? s.from : '', s.days ? s.to : '', ...s.add]) {
      if (!d) continue;
      if (d < from) from = d;
      if (d > to) to = d;
    }
  }
  return { id: cfg.id, tz, from, to, routes, stops, shapes, heights: shapes.map(() => 0 as const), patterns, profiles, services, trips };
}

/** Distance of every stop along the shape, in metres, never going backwards. */
function placeStops(s: { line: LngLat[]; cum: number[]; feed: number[] | null }, stops: { p: LngLat; d: number }[]): number[] {
  const total = s.cum[s.cum.length - 1];
  const trusted = s.feed && stops.every((x, i) => x.d >= 0 && (i === 0 || x.d >= stops[i - 1].d)) && stops[stops.length - 1].d > 0;
  if (trusted) {
    const span = s.feed![s.feed!.length - 1];
    if (Math.abs(stops[stops.length - 1].d / span - 1) < 0.1) return stops.map((x) => interpolate(s.feed!, s.cum, x.d));
  }
  // No usable distances: walk forward, looking only as far ahead as the crow would fly several times over.
  const out: number[] = [];
  let at = 0;
  for (let i = 0; i < stops.length; i++) {
    const left = stops.length - 1 - i;
    const reach = i === 0 ? total * 0.2 : at + 400 + (total - at) * Math.min(1, 4 / (left + 1));
    at = i === stops.length - 1 ? Math.max(at, snapToLine(s.line, s.cum, stops[i].p, at).along) : snapToLine(s.line, s.cum, stops[i].p, at, Math.min(total, reach)).along;
    out.push(at);
  }
  return out;
}

/** Stops without a time get one in proportion to distance between their timed neighbours. */
function fillTimes(times: { arr: number; dep: number }[], d: number[]) {
  let a = 0;
  for (let b = 1; b < times.length; b++) {
    if (times[b].arr < 0) continue;
    for (let i = a + 1; i < b; i++) {
      const f = d[b] > d[a] ? (d[i] - d[a]) / (d[b] - d[a]) : (i - a) / (b - a);
      times[i].arr = times[i].dep = Math.round(times[a].dep + f * (times[b].arr - times[a].dep));
    }
    a = b;
  }
}

/** Moves every shape onto the real streets or tracks, and every stop along with it. */
export function settle(c: Compiled, road: Matcher, rail: Matcher): { share: number; moved: number } {
  const mode = c.shapes.map(() => 'bus' as Mode);
  for (const p of c.patterns) mode[p.shape] = c.routes[p.route].mode;
  let share = 0;
  let moved = 0;
  const alongs = c.shapes.map((s, i) => {
    const line = decodeLine(s, 6);
    const m = mode[i];
    const light = (k: number) => k === KLASS.light || k === KLASS.tram;
    const hit = (m === 'bus' ? road : rail).match(line, { rail: m !== 'bus', round: m === 'bus' ? 3.6 : 5, likes: m === 'bus' ? undefined : m === 'lightrail' || m === 'streetcar' ? light : (k) => !light(k) });
    // A shape that is mostly elsewhere, or outside Texas, stays as the agency drew it.
    if (!hit || hit.share < (c.id === 'amtrak' ? 0.02 : 0.5)) return null;
    share += hit.share;
    moved++;
    c.shapes[i] = encodeLine(hit.line, 6);
    let last = 0;
    const h = hit.h.map((y) => {
      const v = Math.round(y * 10);
      const d = v - last;
      last = v;
      return d;
    });
    c.heights[i] = h.some((v) => v) ? h : 0;
    const placed = decodeLine(c.shapes[i], 6);
    return { along: hit.along, line: placed, cum: cumulative(placed) };
  });
  for (const p of c.patterns) {
    const a = alongs[p.shape];
    if (!a) continue;
    let last = 0;
    p.d = p.d.map((d, i) => {
      const guess = a.along(d);
      const stop: LngLat = [c.stops.lon[p.stops[i]], c.stops.lat[p.stops[i]]];
      // The pole itself says best where the bus stops, as long as it is close by.
      const s = snapToLine(a.line, a.cum, stop, Math.max(last, guess - 40), Math.max(last, guess + 40));
      last = Math.max(last, Math.round(s.off < 45 ? s.along : guess));
      return last;
    });
  }
  return { share: moved ? share / moved : 0, moved };
}

const DAY = 86400_000;

/** Downloads to data/cache, once a day at most. */
async function fetched(name: string, url: string, age = DAY): Promise<string> {
  const path = `data/cache/${name}`;
  if (existsSync(path) && Date.now() - statSync(path).mtimeMs < age) return path;
  const res = await fetch(url, { signal: AbortSignal.timeout(1800_000), headers: { 'user-agent': 'Mozilla/5.0 (GTFS fetcher)' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(`${path}.part`));
  renameSync(`${path}.part`, path);
  return path;
}

const OSM = 'https://download.geofabrik.de/north-america/us/texas-latest.osm.pbf';

async function main() {
  mkdirSync('data/cache', { recursive: true });
  const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const done: Compiled[] = [];
  for (const cfg of AGENCIES) {
    try {
      const c = compile(cfg, new Uint8Array(readFileSync(await fetched(`${cfg.id}.zip`, cfg.gtfs))));
      if (!c.trips.id.length) throw new Error('no trips');
      if (c.to < today) throw new Error(`calendar ended ${c.to}`);
      done.push(c);
    } catch (e) {
      console.warn(`${cfg.id.padEnd(10)} skipped: ${(e as Error).message}`);
    }
  }
  if (!done.length) process.exit(1);

  console.log('Reading the streets of Texas, 730 MB the first time');
  const links = await roadLinks().catch((e) => {
    console.warn(`highway speeds: ${(e as Error).message}`);
    return [];
  });
  const lines = new Map(done.map((c) => [c.id, c.shapes.map((s) => decodeLine(s, 6))]));
  const osm = readOsm(await fetched('texas.osm.pbf', OSM, 30 * DAY), coverage(lines, links));
  console.log(`${osm.ways.length} streets and tracks`);
  const net = buildNetwork(osm);
  const byMode = (rail: boolean) => done.flatMap((c) => {
    const use = new Set(c.patterns.filter((p) => (c.routes[p.route].mode !== 'bus') === rail).map((p) => p.shape));
    return lines.get(c.id)!.filter((_, i) => use.has(i));
  });
  const road = new Matcher(net, false, [...byMode(false), ...links.map((l) => l.line)]);
  const rail = new Matcher(net, true, byMode(true));

  for (const c of done) {
    const t0 = Date.now();
    const { share, moved } = settle(c, road, rail);
    writeFileSync(`data/${c.id}.json.gz`, gzipSync(JSON.stringify(c)));
    console.log(`${c.id.padEnd(10)} ${c.routes.length} routes, ${c.trips.id.length} trips, valid ${c.from}-${c.to}, ${moved} of ${c.shapes.length} shapes on the road, ${(share * 100).toFixed(1)}% of their length, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }

  const placed: Record<string, PlacedLink> = {};
  for (const l of links) {
    const m = road.match(l.line, { rail: false, round: 4, middle: true, likes: (k) => k <= KLASS.trunk || k === KLASS.ramp });
    if (m && m.share > 0.6) placed[l.id] = { line: encodeLine(m.line, 6), h: m.h.map((y) => Math.round(y * 10)), lanes: m.lanes };
  }
  writeFileSync('data/links.json.gz', gzipSync(JSON.stringify(placed)));
  console.log(`${Object.keys(placed).length} of ${links.length} measured highway stretches on the road`);
  const n = writeTiles(cutTiles(net));
  console.log(`${n} street tiles`);
}

/** The map tiles around everything that moves. */
function coverage(lines: Map<string, LngLat[][]>, links: { line: LngLat[] }[]): Set<number> {
  const out = new Set<number>();
  const n = 2 ** TILE_Z;
  const add = (line: LngLat[], grow: number) => {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / 0.01));
      for (let k = 0; k <= steps; k++) {
        const lon = a[0] + ((b[0] - a[0]) * k) / steps, lat = a[1] + ((b[1] - a[1]) * k) / steps;
        if (lon < -107 || lon > -93 || lat < 25.5 || lat > 36.8) continue;
        const key = tileKey(lon, lat);
        for (let dx = -grow; dx <= grow; dx++) for (let dy = -grow; dy <= grow; dy++) out.add(key + dy * n + dx);
      }
    }
  };
  for (const [id, list] of lines) for (const l of list) add(l, id === 'amtrak' ? 1 : 2);
  for (const l of links) add(l.line, 1);
  return out;
}

if (import.meta.main ?? process.argv[1]?.endsWith('compile.ts')) await main();
