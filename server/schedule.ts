import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { cumulative, decodeLine, snapToLine, type LngLat } from '../shared/geo.ts';
import type { Departure, LiveVehicle, Network, Source, TripDetail, TripStop } from '../shared/types.ts';
import type { AgencyConfig } from './agencies.ts';
import type { Compiled } from './compile.ts';
import { localDate, serviceStart, shiftDate, weekday } from './time.ts';

export interface Fix {
  lon: number;
  lat: number;
  t: number;
}

/** What the realtime feeds say about one trip. */
export interface TripLive {
  fix?: Fix;
  /** Expected times by stop id. */
  eta?: { stop: string; time?: number; delay?: number }[];
  canceled?: boolean;
}

export type LiveLookup = (trip: string, date: string) => TripLive | undefined;

interface Instance {
  trip: number;
  /** Epoch second of the trip's first departure. */
  start: number;
  date: string;
}

interface Placement {
  src: Source;
  delay: number;
  known: boolean;
}

/** GPS older than this no longer says where a bus is. Long-distance trains report less often. */
const STALE = 300;
const STALE_AMTRAK = 2400;

export class Schedule {
  readonly c: Compiled;
  readonly ix: number;
  readonly cfg: AgencyConfig;
  private lines: ({ line: LngLat[]; cum: number[] } | undefined)[] = [];
  private days = new Map<string, Instance[]>();
  private tripByGtfsId = new Map<string, number>();
  private patternsAtStop: Map<string, { pattern: number; seq: number }[]> | null = null;
  private span: Float64Array;

  constructor(cfg: AgencyConfig, ix: number, c: Compiled) {
    this.cfg = cfg;
    this.ix = ix;
    this.c = c;
    this.span = Float64Array.from(c.trips.profile, (p) => c.profiles[p][c.profiles[p].length / 2 - 1]);
    c.trips.id.forEach((id, i) => this.tripByGtfsId.set(id, i));
  }

  static load(cfg: AgencyConfig, ix: number): Schedule | null {
    const path = `data/${cfg.id}.json.gz`;
    if (!existsSync(path)) return null;
    return new Schedule(cfg, ix, JSON.parse(gunzipSync(readFileSync(path)).toString()));
  }

  network(): Network {
    const { c, cfg } = this;
    const shapeRoute = c.shapes.map(() => 0);
    for (const p of c.patterns) shapeRoute[p.shape] = p.route;
    return {
      agency: { id: cfg.id, name: cfg.name, city: cfg.city, tz: c.tz, live: !!cfg.positions || cfg.id === 'amtrak', from: c.from, to: c.to },
      routes: c.routes,
      shapes: c.shapes,
      heights: c.heights,
      shapeRoute,
      stops: c.stops,
    };
  }

  line(shape: number) {
    return (this.lines[shape] ??= (() => {
      const line = decodeLine(this.c.shapes[shape], 6);
      return { line, cum: cumulative(line) };
    })());
  }

  private runs(service: number, date: string): boolean {
    const s = this.c.services[service];
    if (s.remove.includes(date)) return false;
    if (s.add.includes(date)) return true;
    return date >= s.from && date <= s.to && (s.days & (1 << weekday(date))) !== 0;
  }

  /** All trips of one service date, sorted by start. */
  day(date: string): Instance[] {
    let list = this.days.get(date);
    if (list) return list;
    const { trips } = this.c;
    const on = this.c.services.map((_, i) => this.runs(i, date));
    const zero = serviceStart(this.c.tz, date);
    list = [];
    for (let i = 0; i < trips.id.length; i++) if (on[trips.service[i]]) list.push({ trip: i, start: zero + trips.start[i], date });
    list.sort((a, b) => a.start - b.start);
    if (this.days.size > 12) this.days.delete(this.days.keys().next().value!);
    this.days.set(date, list);
    return list;
  }

  /** How many days a trip can run past the date it started on. */
  private get reach(): number {
    return this.cfg.id === 'amtrak' ? 3 : 1;
  }

  /** Trips under way at some moment in [from, to], allowing for late running. */
  private *between(from: number, to: number, slack: number): Generator<Instance> {
    const today = localDate(this.c.tz, from);
    for (let back = -1; back <= this.reach; back++) {
      for (const x of this.day(shiftDate(today, -back))) {
        if (x.start > to + slack) break;
        if (x.start + this.span[x.trip] >= from - slack) yield x;
      }
    }
  }

  /** Adds the number of vehicles under way at each step to `counts`. */
  tally(start: number, step: number, counts: number[]) {
    const end = start + step * counts.length;
    for (const x of this.between(start, end, 0)) {
      const a = Math.max(0, Math.ceil((x.start - start) / step));
      const b = Math.min(counts.length - 1, Math.floor((x.start + this.span[x.trip] - start) / step));
      for (let i = a; i <= b; i++) counts[i]++;
    }
  }

  /** Combines the timetable with whatever is known live into one offset for the trip. */
  private place(x: Instance, live: TripLive | undefined, now: number): Placement {
    if (!live) return { src: 'timetable', delay: 0, known: false };
    const { trips, patterns, profiles } = this.c;
    const pattern = patterns[trips.pattern[x.trip]];
    const profile = profiles[trips.profile[x.trip]];
    const n = pattern.stops.length;
    let predicted: number | null = null;
    if (live.eta) {
      let from = 0;
      for (const e of live.eta) {
        for (let i = from; i < n; i++) {
          if (this.c.stops.id[pattern.stops[i]] !== e.stop) continue;
          from = i;
          const delay = e.time !== undefined ? e.time - (x.start + profile[i]) : e.delay;
          if (delay !== undefined && (predicted === null || x.start + profile[i] + predicted < now)) predicted = delay;
          break;
        }
        if (predicted !== null && x.start + profile[from] + predicted >= now) break;
      }
    }
    if (live.fix && now - live.fix.t < (this.cfg.id === 'amtrak' ? STALE_AMTRAK : STALE)) {
      const { line, cum } = this.line(pattern.shape);
      const p: LngLat = [live.fix.lon, live.fix.lat];
      const guess = this.distanceAt(x, live.fix.t - (predicted ?? 0));
      const room = this.cfg.id === 'amtrak' ? 400_000 : 3000;
      let snap = snapToLine(line, cum, p, Math.max(0, guess - room), guess + room);
      if (snap.off > 80) {
        const anywhere = snapToLine(line, cum, p);
        if (anywhere.off < snap.off - 50) snap = anywhere;
      }
      if (snap.off < (this.cfg.id === 'amtrak' ? 1500 : 150)) {
        const waiting = snap.along < 60;
        const delay = live.fix.t - (x.start + this.timeAt(pattern.d, profile, snap.along));
        // At the first stop the vehicle leaves on time or when it is ready, never early.
        if (waiting) return { src: 'gps', delay: Math.max(0, predicted ?? 0, now - x.start > 0 ? delay : 0), known: true };
        return { src: 'gps', delay, known: true };
      }
    }
    if (predicted !== null) return { src: 'predicted', delay: predicted, known: true };
    return { src: 'timetable', delay: 0, known: false };
  }

  private distanceAt(x: Instance, t: number): number {
    const p = this.c.patterns[this.c.trips.pattern[x.trip]];
    const prof = this.c.profiles[this.c.trips.profile[x.trip]];
    const n = p.d.length;
    const s = t - x.start;
    for (let i = 0; i < n; i++) {
      if (s < prof[i]) {
        if (i === 0) return p.d[0];
        const dep = prof[n + i - 1];
        if (s <= dep) return p.d[i - 1];
        return p.d[i - 1] + ((p.d[i] - p.d[i - 1]) * (s - dep)) / Math.max(1, prof[i] - dep);
      }
    }
    return p.d[n - 1];
  }

  /** Seconds into the trip at which it is due at distance d. */
  private timeAt(d: number[], profile: number[], at: number): number {
    const n = d.length;
    for (let i = 1; i < n; i++) {
      if (at <= d[i]) {
        const dep = profile[n + i - 1];
        const len = d[i] - d[i - 1];
        return len <= 0 ? dep : dep + ((profile[i] - dep) * Math.max(0, at - d[i - 1])) / len;
      }
    }
    return profile[n - 1];
  }

  vehicles(from: number, to: number, now: number, live: LiveLookup | null): LiveVehicle[] {
    const out: LiveVehicle[] = [];
    const { trips, patterns, profiles, stops } = this.c;
    const slack = live ? (this.cfg.id === 'amtrak' ? 43200 : 5400) : 0;
    for (const x of this.between(from, to, slack)) {
      const l = live?.(trips.id[x.trip], x.date);
      if (l?.canceled) continue;
      const { src, delay, known } = this.place(x, l, now);
      const start = x.start + delay;
      const span = this.span[x.trip];
      if (start > to || start + span < from) {
        // A vehicle with GPS that waits at its first stop is already on the street.
        if (!(src === 'gps' && start > to && start - to < 600)) continue;
      }
      const pi = trips.pattern[x.trip];
      const { d, stops: seq, route, shape, head } = patterns[pi];
      const prof = profiles[trips.profile[x.trip]];
      const n = d.length;
      const k: number[] = [];
      const push = (t: number, m: number) => {
        const e = k.length;
        if (e >= 4 && k[e - 1] === m && k[e - 3] === m) k[e - 2] = t;
        else if (e < 2 || t > k[e - 2]) k.push(t, m);
      };
      for (let i = 0; i < n; i++) {
        const arr = start + prof[i];
        const dep = start + prof[n + i];
        // Keep the last frame before the window, everything inside it and one after.
        if (i + 1 < n && start + prof[i + 1] < from) continue;
        push(Math.round(arr), d[i]);
        // Rail feeds leave out dwell. A train that never stops looks wrong, so it takes the time from the next leg.
        const rail = stops.rail[seq[i]] === 1 && i > 0 && i < n - 1;
        const dwell = dep > arr ? dep - arr : rail ? Math.min(25, (start + prof[i + 1] - arr) * 0.3) : 0;
        if (dwell > 0) push(Math.round(arr + dwell), d[i]);
        if (arr > to) break;
      }
      if (k.length < 2) continue;
      out.push({ id: `${this.cfg.id}:${x.date}:${trips.id[x.trip]}`, agency: this.ix, route, shape, head, src, delay: known ? Math.round(delay) : null, k });
    }
    return out;
  }

  trip(id: string, date: string, now: number, live: LiveLookup | null): TripDetail | null {
    const i = this.tripByGtfsId.get(id);
    if (i === undefined) return null;
    const x = { trip: i, start: serviceStart(this.c.tz, date) + this.c.trips.start[i], date };
    const { delay } = this.place(x, live?.(id, date), now);
    const p = this.c.patterns[this.c.trips.pattern[i]];
    const prof = this.c.profiles[this.c.trips.profile[i]];
    const n = p.stops.length;
    const s = this.c.stops;
    const stops: TripStop[] = p.stops.map((j, k) => {
      const sched = x.start + prof[k === n - 1 ? k : n + k];
      return { stop: s.id[j], name: s.name[j], lon: s.lon[j], lat: s.lat[j], d: p.d[k], sched, eta: Math.round(sched + delay) };
    });
    return { id, number: this.c.trips.num[i] || null, stops };
  }

  departures(stopIds: string[], now: number, live: LiveLookup | null, limit = 14): Departure[] {
    if (!this.patternsAtStop) {
      this.patternsAtStop = new Map();
      this.c.patterns.forEach((p, pattern) =>
        p.stops.forEach((j, seq) => {
          if (seq === p.stops.length - 1) return;
          const id = this.c.stops.id[j];
          const list = this.patternsAtStop!.get(id);
          if (list) list.push({ pattern, seq });
          else this.patternsAtStop!.set(id, [{ pattern, seq }]);
        }),
      );
    }
    const at = new Map<number, number>();
    for (const id of stopIds) for (const { pattern, seq } of this.patternsAtStop.get(id) ?? []) at.set(pattern, seq);
    const { trips, profiles, patterns } = this.c;
    const out: Departure[] = [];
    for (const x of this.between(now - 600, now + 6 * 3600, 5400)) {
      const seq = at.get(trips.pattern[x.trip]);
      if (seq === undefined) continue;
      const prof = profiles[trips.profile[x.trip]];
      const sched = x.start + prof[prof.length / 2 + seq];
      if (sched < now - 5400) continue;
      const l = live?.(trips.id[x.trip], x.date);
      if (l?.canceled) continue;
      const { delay, src } = this.place(x, l, now);
      const eta = Math.round(sched + delay);
      if (eta < now - 20) continue;
      const p = patterns[trips.pattern[x.trip]];
      out.push({ trip: `${this.cfg.id}:${x.date}:${trips.id[x.trip]}`, route: p.route, head: p.head, sched, eta, src });
    }
    return out.sort((a, b) => a.eta - b.eta).slice(0, limit);
  }

  /** Finds the trip of a numbered train that left on a given date. */
  tripByNumber(num: string, date: string): string | null {
    const { trips } = this.c;
    for (let i = 0; i < trips.id.length; i++) if (trips.num[i] === num && this.runs(trips.service[i], date)) return trips.id[i];
    return null;
  }
}

