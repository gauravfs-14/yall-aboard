import { cumulative, decodeLine, type LngLat } from '../../shared/geo.ts';
import type { AgencyInfo, DayProfile, Departure, FlightRoute, LiveResponse, Mode, Network, Plane, TrafficResponse, TripDetail } from '../../shared/types.ts';
import { clock, serviceDate } from './engine/clock.ts';
import type { LightMode } from './engine/sun.ts';
import { speedColor } from './engine/traffic.ts';
import { World, type RideView } from './engine/world.ts';
import { get, set, type Selection } from './store.ts';

export let world: World;

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

/* ---------- Start-up ---------- */

export function start(el: HTMLElement) {
  let since = 0;
  world = new World(
    el,
    {
      onPick: (p) => (p ? select(p) : select(null)),
      onStop: (ids, name, agency, at) => select({ kind: 'stop', ids, name, agency, at }),
      onIncident: (id) => select({ kind: 'incident', id }),
      onMove: () => settle(),
      onFrame: (dt) => {
        since += dt;
        if (since > 250) {
          since = 0;
          set((s) => ({ pulse: s.pulse + 1, counts: world.fleet.counts() }));
        }
        keepAhead();
      },
      onRideEnd: () => set({ ride: null }),
      onReady: () => {
        set({ ready: true });
        paintNetwork();
        paintRoads();
        settle();
      },
    },
    fromHash(),
  );
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { yall: { world, clock, select, ride, travel, setLight, surprise, showStop, get, stops: () => stops, goTo, SIGHTS, showRoute } });
  void load();
  setInterval(() => {
    if (document.hidden || !clock.live) return;
    void pullVehicles();
  }, 12_000);
  setInterval(() => !document.hidden && clock.live && void pullPlanes(), 8000);
  setInterval(() => !document.hidden && clock.live && void pullTraffic(), 120_000);
  setInterval(() => !document.hidden && refreshSelection(), 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !clock.live) return;
    void pullVehicles();
    void pullPlanes();
  });
}

let settleTimer = 0;
function settle() {
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    const c = world.map.getCenter();
    const z = world.map.getZoom();
    set({ center: [c.lng, c.lat], zoom: z });
    if (!get().ride) history.replaceState(null, '', `#${z.toFixed(1)}/${c.lat.toFixed(4)}/${c.lng.toFixed(4)}/${world.map.getBearing().toFixed(0)}/${world.map.getPitch().toFixed(0)}`);
  }, 220);
}

function fromHash() {
  const p = location.hash.slice(1).split('/').map(Number);
  if (p.length < 5 || p.some((v) => !Number.isFinite(v)) || p[1] < 20 || p[1] > 42 || p[2] < -116 || p[2] > -84) return undefined;
  return { zoom: p[0], center: [p[2], p[1]] as LngLat, bearing: p[3], pitch: p[4] };
}

async function load() {
  try {
    const agencies = await json<(AgencyInfo & { version: string })[]>('/api/agencies');
    set({ total: agencies.length });
    void pullVehicles();
    void pullPlanes();
    void pullTraffic();
    void loadDay(serviceDate(clock.now()));
    const nets: Network[] = [];
    await Promise.all(
      agencies.map(async (a, i) => {
        const n = await json<Network>(`/api/network/${a.id}?v=${a.version}`);
        nets[i] = n;
        world.fleet.addNetwork(i, n);
        set((s) => ({ loaded: s.loaded + 1 }));
      }),
    );
    set({ nets });
    paintNetwork();
    const shared = new URLSearchParams(location.search).get('ride');
    if (shared) waitFor(shared);
  } catch (e) {
    console.error(e);
    world.city.stops ??= [];
    set({ problem: 'The transit server is not answering. The map works, but no vehicles can be shown.' });
    setTimeout(() => {
      set({ problem: null, loaded: 0 });
      void load();
    }, 10_000);
  }
}

/** Opens a shared ride once its vehicle has arrived in the data. */
function waitFor(id: string, tries = 20) {
  const kind = id.includes(':') ? 'vehicle' : 'plane';
  if (world.locate({ kind, id })) {
    select({ kind, id });
    ride('chase');
  } else if (tries > 0) setTimeout(() => waitFor(id, tries - 1), 500);
  else {
    set({ problem: 'That trip has ended.' });
    setTimeout(() => set({ problem: null }), 6000);
  }
}

/* ---------- Map layers ---------- */

export interface StopEntry {
  name: string;
  ids: string[];
  agency: number;
  at: LngLat;
  rail: boolean;
}
export let stops: StopEntry[] = [];

function paintNetwork() {
  const { nets, ready } = get();
  if (!ready || !nets.length) return;
  const lines: GeoJSON.Feature[] = [];
  stops = [];
  nets.forEach((n, agency) => {
    n.shapes.forEach((s, i) => {
      const r = n.routes[n.shapeRoute[i]];
      const color = r.color === '#000000' ? '#c8ccd0' : r.color;
      lines.push({ type: 'Feature', properties: { mode: r.mode, color }, geometry: { type: 'LineString', coordinates: decodeLine(s, 6) } });
    });
    const byName = new Map<string, StopEntry>();
    n.stops.id.forEach((id, i) => {
      const rail = n.stops.rail[i] === 1;
      const at: LngLat = [n.stops.lon[i], n.stops.lat[i]];
      // Platforms of one station share a name. Bus stops across the street from each other stay apart.
      const key = rail ? n.stops.name[i].replace(/\s*[-(]?\s*(nb|sb|eb|wb|northbound|southbound|eastbound|westbound|platform.*|track.*)\)?$/i, '') : '';
      const old = rail ? byName.get(key) : undefined;
      if (old && Math.hypot(old.at[0] - at[0], old.at[1] - at[1]) < 0.006) {
        old.ids.push(id);
        return;
      }
      const e = { name: key || n.stops.name[i], ids: [id], agency, at, rail };
      if (rail) byName.set(key, e);
      stops.push(e);
    });
  });
  world.source('network', lines);
  world.city.stops = stops.filter((e) => !e.rail).map((e) => e.at);
  world.source(
    'stops',
    stops.map((s) => ({ type: 'Feature', properties: { name: s.name, ids: s.ids.join(','), agency: nets[s.agency].agency.id, rail: s.rail ? 1 : 0 }, geometry: { type: 'Point', coordinates: s.at } })),
  );
}

let roads: TrafficResponse = { roads: [], incidents: [] };
function paintRoads() {
  if (!get().ready) return;
  const on = get().traffic && clock.live;
  world.showTraffic = on;
  world.source('roads', on ? roads.roads.map((r) => ({ type: 'Feature', properties: { color: speedColor(r.mph) }, geometry: { type: 'LineString', coordinates: decodeLine(r.line, 6) } })) : []);
  world.source('incidents', on ? roads.incidents.map((i) => ({ type: 'Feature', properties: { id: i.id, icon: /construct|work|maint/i.test(i.kind) ? 'works' : 'warning' }, geometry: { type: 'Point', coordinates: [i.lon, i.lat] } })) : []);
}

function paintFocus() {
  if (!get().ready) return;
  const { selection: s, trip, nets } = get();
  if (s?.kind === 'vehicle') {
    const v = world.fleet.vehicles.get(s.id);
    if (!v) return;
    const color = v.route.color === '#000000' ? '#5a6068' : v.route.color;
    world.source('focus', [
      { type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: v.line } },
      ...(trip?.stops ?? []).map((p): GeoJSON.Feature => ({ type: 'Feature', properties: { color }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
    ]);
  } else if (s?.kind === 'route') {
    const n = nets[s.agency];
    world.source('focus', n.shapes.flatMap((e, i) => (n.shapeRoute[i] === s.route ? [{ type: 'Feature' as const, properties: { color: n.routes[s.route].color }, geometry: { type: 'LineString' as const, coordinates: decodeLine(e, 6) } }] : [])));
  } else world.source('focus', []);
}

/* ---------- Data ---------- */

let window_: { from: number; to: number } = { from: 0, to: 0 };
let busy = false;
let again = false;

async function pullVehicles() {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  const live = clock.live;
  try {
    const span = Math.min(3600, Math.max(60, clock.speed * 25));
    const r = await json<LiveResponse>(live ? '/api/vehicles' : `/api/vehicles?at=${Math.round(clock.now())}&span=${Math.round(span)}`);
    if (live !== clock.live) again = true;
    else {
      if (live) {
        // Trust the server's clock over the visitor's.
        const skew = r.now - Date.now() / 1000;
        if (Math.abs(skew - clock.offset) > 2) clock.offset = skew;
        set({ feedAge: Object.fromEntries(r.feeds.map((f) => [f.agency, f.age])) });
      }
      window_ = { from: r.from, to: r.to };
      world.fleet.set(r);
      const s = get().selection;
      if (s?.kind === 'vehicle' && !r.vehicles.some((v) => v.id === s.id)) select(null);
    }
  } catch (e) {
    console.warn(e);
  } finally {
    busy = false;
    if (again) {
      again = false;
      void pullVehicles();
    }
  }
}

/** When time runs fast or has been moved, fetches the next stretch before the current one ends. */
function keepAhead() {
  if (clock.live || busy) return;
  const t = clock.now();
  if (t < window_.from || t > window_.to - clock.speed * 5 - 5) void pullVehicles();
}

async function pullPlanes() {
  try {
    const list = await json<Plane[]>('/api/planes');
    if (clock.live) world.fleet.setPlanes(list);
  } catch (e) {
    console.warn(e);
  }
}

async function pullTraffic() {
  try {
    roads = await json<TrafficResponse>('/api/traffic');
    world.traffic.set(roads.roads);
    const jams = roads.roads.filter((r) => r.mph < 40).reduce((s, r) => s + (cumulative(decodeLine(r.line, 6)).at(-1) ?? 0) / 1609, 0);
    set({ jams: Math.round(jams), incidents: roads.incidents });
    paintRoads();
  } catch (e) {
    console.warn(e);
  }
}

export async function loadDay(date: string) {
  try {
    set({ day: await json<DayProfile>(`/api/day/${date}`) });
  } catch (e) {
    console.warn(e);
  }
}

/* ---------- Selection ---------- */

export function select(s: Selection | null) {
  if (world.riding && (s === null || !('id' in s) || s.id !== world.riding.id)) world.stopRide();
  set({ selection: s, trip: null, flight: undefined, departures: null });
  world.fleet.selected = s && (s.kind === 'vehicle' || s.kind === 'plane') ? s.id : null;
  paintFocus();
  refreshSelection();
  if (s?.kind === 'plane') {
    const call = world.fleet.planes.get(s.id)?.data.call ?? '';
    json<FlightRoute | null>(`/api/flight/${encodeURIComponent(call)}`)
      .then((flight) => get().selection === s && set({ flight }))
      .catch(() => get().selection === s && set({ flight: null }));
  }
}

function refreshSelection() {
  const s = get().selection;
  const at = clock.live ? '' : `at=${Math.round(clock.now())}`;
  if (s?.kind === 'vehicle') {
    json<TripDetail>(`/api/trip/${encodeURIComponent(s.id)}?${at}`)
      .then((trip) => {
        if (get().selection !== s) return;
        const first = !get().trip;
        set({ trip });
        if (first) paintFocus();
      })
      .catch((e) => console.warn(e));
  } else if (s?.kind === 'stop') {
    json<Departure[]>(`/api/stop/${s.agency}?ids=${s.ids.map(encodeURIComponent).join(',')}&${at}`)
      .then((departures) => get().selection === s && set({ departures }))
      .catch(() => get().selection === s && set({ departures: [] }));
  }
}

/* ---------- Things people can do ---------- */

export function ride(view: RideView) {
  const s = get().selection;
  if (s?.kind !== 'vehicle' && s?.kind !== 'plane') return;
  world.startRide(s, view);
  set({ ride: view });
}

export const getOff = () => world.stopRide();

/** Picks something worth riding: a train that is well under way, or failing that any bus. */
export function surprise(modes: Mode[]) {
  const all = [...world.fleet.vehicles.values()].filter((v) => modes.includes(v.mode) && world.fleet.speed(v) > 8 && v.d > 800 && v.cum[v.cum.length - 1] - v.d > 2500);
  const best = all.filter((v) => v.data.src === 'gps');
  const pool = best.length ? best : all;
  if (!pool.length) return false;
  select({ kind: 'vehicle', id: pool[Math.floor(Math.random() * pool.length)].id });
  ride('chase');
  return true;
}

export function travel(at: number) {
  const wasLive = clock.live;
  clock.travel(at, wasLive ? 1 : clock.speed);
  if (wasLive) {
    world.fleet.setPlanes([]);
    paintRoads();
    const s = get().selection;
    if (s?.kind === 'plane' || s?.kind === 'incident') select(null);
  }
  set({ live: false, paused: clock.speed === 0 });
  keepAhead();
}

export function setSpeed(speed: number) {
  clock.setSpeed(speed);
  set({ speed: speed || get().speed, paused: speed === 0, live: false });
  if (speed) void pullVehicles();
}

export function goLive() {
  clock.goLive();
  set({ live: true, speed: 1, paused: false });
  void pullVehicles();
  void pullPlanes();
  paintRoads();
  refreshSelection();
  const today = serviceDate(clock.now());
  if (get().day?.date !== today) void loadDay(today);
}

export function toggleMode(m: Mode) {
  const f = world.fleet.hidden;
  if (f.has(m)) f.delete(m);
  else f.add(m);
  set({ hidden: [...f] });
  world.map.setLayoutProperty('net-bus', 'visibility', f.has('bus') ? 'none' : 'visible');
  const rail = (['lightrail', 'streetcar', 'commuter', 'amtrak'] as Mode[]).filter((x) => !f.has(x));
  world.map.setFilter('net-rail', ['in', ['get', 'mode'], ['literal', rail]]);
}

export function toggleTraffic() {
  set((s) => ({ traffic: !s.traffic }));
  paintRoads();
}

export function setLight(light: LightMode) {
  world.light = light;
  set({ light });
}

export interface Place {
  name: string;
  at: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
  /** One line about why it is worth a stop. */
  note?: string;
  light?: LightMode;
}

export const CITIES: Place[] = [
  { name: 'Dallas', at: [-96.8006, 32.7815], zoom: 14.9, pitch: 62, bearing: 20 },
  { name: 'Fort Worth', at: [-97.3279, 32.7518], zoom: 14.9, pitch: 60, bearing: -20 },
  { name: 'Houston', at: [-95.3633, 29.7576], zoom: 14.9, pitch: 62, bearing: 30 },
  { name: 'Austin', at: [-97.7433, 30.2655], zoom: 15, pitch: 62, bearing: 12 },
  { name: 'San Antonio', at: [-98.4905, 29.4246], zoom: 15, pitch: 60, bearing: -15 },
  { name: 'El Paso', at: [-106.4867, 31.7587], zoom: 14.9, pitch: 60, bearing: 0 },
];

export const MORE_CITIES: Place[] = [
  { name: 'Lubbock', at: [-101.8465, 33.5846], zoom: 14.6, pitch: 55, bearing: 0 },
  { name: 'Laredo', at: [-99.506, 27.5064], zoom: 14.8, pitch: 55, bearing: 0 },
  { name: 'McAllen', at: [-98.2331, 26.2034], zoom: 14.6, pitch: 55, bearing: 0 },
  { name: 'Galveston', at: [-94.7935, 29.3055], zoom: 14.8, pitch: 58, bearing: -30 },
  { name: 'Midland', at: [-102.0779, 31.9973], zoom: 14.8, pitch: 58, bearing: 0 },
  { name: 'San Angelo', at: [-100.437, 31.4638], zoom: 14.8, pitch: 55, bearing: 0 },
];

export const SIGHTS: Place[] = [
  { name: 'Texas State Capitol', at: [-97.7407, 30.2723], zoom: 16.5, pitch: 68, bearing: 12, note: 'Red granite, and taller than the one in Washington' },
  { name: 'Congress Avenue bats', at: [-97.7437, 30.2608], zoom: 16.4, pitch: 72, bearing: 65, note: 'At dusk from March to October' },
  { name: 'Reunion Tower', at: [-96.8068, 32.777], zoom: 16, pitch: 68, bearing: -40, note: 'Next to Union Station, where every line meets' },
  { name: 'Margaret Hunt Hill Bridge', at: [-96.8205, 32.7815], zoom: 15.9, pitch: 72, bearing: -65, note: 'Calatrava’s arch over the Trinity' },
  { name: 'Cityplace tunnel', at: [-96.7935, 32.8047], zoom: 15.7, pitch: 58, bearing: 25, note: 'DART trains below US 75, seen through the ground' },
  { name: 'Fort Worth Stockyards', at: [-97.3467, 32.789], zoom: 16.2, pitch: 62, bearing: -20, note: 'Brick streets and a daily cattle drive' },
  { name: 'Tower of the Americas', at: [-98.4847, 29.4215], zoom: 15.9, pitch: 70, bearing: 160, note: 'Left over from the 1968 World’s Fair' },
  { name: 'San Jacinto Monument', at: [-95.0818, 29.7495], zoom: 16, pitch: 70, bearing: 88, note: 'A column with a star on top, by the ship channel' },
  { name: 'DFW Airport', at: [-97.0403, 32.8965], zoom: 13.8, pitch: 62, bearing: 0, note: 'Larger than Manhattan' },
  { name: 'Cadillac Ranch', at: [-101.987, 35.18735], zoom: 18.6, pitch: 74, bearing: 0, note: 'Ten cars, nose down in a field near Amarillo' },
];

export function goTo(p: Place) {
  if (world.riding) world.stopRide();
  world.fly({ center: p.at, zoom: innerWidth < 760 ? p.zoom - 0.4 : p.zoom, pitch: p.pitch, bearing: p.bearing });
}

export function showStop(e: StopEntry) {
  select({ kind: 'stop', ids: e.ids, name: e.name, agency: get().nets[e.agency].agency.id, at: e.at });
  world.fly({ center: e.at, zoom: Math.max(16, world.map.getZoom()), pitch: 58 });
}

export function showRoute(agency: number, route: number) {
  select({ kind: 'route', agency, route });
  const n = get().nets[agency];
  let box: [number, number, number, number] = [180, 90, -180, -90];
  n.shapes.forEach((s, i) => {
    if (n.shapeRoute[i] !== route) return;
    for (const [x, y] of decodeLine(s, 6)) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  });
  const wide = innerWidth >= 760;
  world.map.fitBounds(box, { padding: wide ? { top: 60, bottom: 170, left: 320, right: 400 } : { top: 90, bottom: 330, left: 30, right: 30 }, pitch: 30, duration: 1800 });
}

export function shareLink(): string {
  const s = get().selection;
  const u = new URL(location.href);
  u.search = s && (s.kind === 'vehicle' || s.kind === 'plane') ? `?ride=${encodeURIComponent(s.id)}` : '';
  return u.toString();
}
