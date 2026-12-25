import type { AgencyInfo, DayProfile, Departure, LiveResponse, LiveVehicle, Network, TripDetail } from '../shared/types.ts';
import type { Cached } from './cache.ts';
import { realtime, type LiveState, type Wire } from './live.ts';
import { nearTexas } from './region.ts';
import type { Schedule } from './schedule.ts';
import { serviceStart } from './time.ts';

/** Answers every question about trips and stops. Runs on a server, or in the visitor's own browser. */
export class Station {
  private byId: Map<string, Schedule>;
  private live: Map<string, Cached<LiveState> | null>;
  private last: LiveResponse | null = null;
  private profiles = new Map<string, DayProfile>();
  readonly schedules: Schedule[];
  /** The clock, in epoch seconds. */
  readonly now: () => number;

  constructor(schedules: Schedule[], wire?: Wire, now = () => Date.now() / 1000) {
    this.schedules = schedules;
    this.now = now;
    this.byId = new Map(schedules.map((s) => [s.cfg.id, s]));
    this.live = new Map(schedules.map((s) => [s.cfg.id, realtime(s, wire)]));
  }

  agencies(): AgencyInfo[] {
    return this.schedules.map((s) => s.network().agency);
  }

  network(id: string): Network | null {
    return this.byId.get(id)?.network() ?? null;
  }

  /** Key frames for every vehicle: around now, or `span` seconds from `at` when time travelling. */
  async vehicles(at = 0, span = 60): Promise<LiveResponse | null> {
    const now = this.now();
    if (at) {
      if (!Number.isFinite(at) || Math.abs(at - now) > 400 * 86400) return null;
      const to = at + Math.min(3600, Math.max(30, span || 60));
      return { now, from: at - 5, to, vehicles: this.schedules.flatMap((s) => local(s, s.vehicles(at - 5, to, at, null))), feeds: [] };
    }
    if (this.last && Math.abs(now - this.last.now) < 4) return this.last;
    const feeds: LiveResponse['feeds'] = [];
    const parts = await Promise.all(
      this.schedules.map(async (s) => {
        const state = await this.live.get(s.cfg.id)?.get();
        if (state) feeds.push({ agency: s.cfg.id, age: state.at ? Math.round(now - state.at) : null });
        return local(s, s.vehicles(now - 20, now + 75, now, state?.lookup ?? null));
      }),
    );
    return (this.last = { now, from: now - 20, to: now + 75, vehicles: parts.flat(), feeds });
  }

  async trip(key: string, at = 0): Promise<TripDetail | null> {
    const [agency, date, ...rest] = key.split(':');
    const s = this.byId.get(agency);
    if (!s || !/^\d{8}$/.test(date ?? '')) return null;
    const state = at ? undefined : await this.live.get(agency)?.get();
    return s.trip(rest.join(':'), date, this.now(), state?.lookup ?? null);
  }

  async stop(agency: string, ids: string[], at = 0): Promise<Departure[] | null> {
    const s = this.byId.get(agency);
    if (!s || !ids.length) return null;
    const state = at ? undefined : await this.live.get(agency)?.get();
    return s.departures(ids.slice(0, 40), at || this.now(), state?.lookup ?? null);
  }

  /** Vehicles in service through one day, 3 am to 3 am Central, every ten minutes. */
  day(date: string): DayProfile | null {
    if (!/^20\d{6}$/.test(date)) return null;
    let p = this.profiles.get(date);
    if (!p) {
      const start = serviceStart('America/Chicago', date) + 3 * 3600;
      const counts = new Array<number>(145).fill(0);
      for (const s of this.schedules) if (s.cfg.id !== 'amtrak') s.tally(start, 600, counts);
      p = { date, start, step: 600, counts };
      if (this.profiles.size > 60) this.profiles.clear();
      this.profiles.set(date, p);
    }
    return p;
  }
}

/** Amtrak trains run far past the state line. Everyone else stays home. */
function local(s: Schedule, list: LiveVehicle[]) {
  if (s.cfg.id !== 'amtrak') return list;
  return list.filter((v) => {
    const { line, cum } = s.line(v.shape);
    const i = cum.findIndex((d) => d >= v.k[1]);
    const p = line[i < 0 ? line.length - 1 : i];
    return nearTexas(p[0], p[1], 0.4);
  });
}
