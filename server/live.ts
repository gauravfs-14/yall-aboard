import gtfs from 'gtfs-realtime-bindings';
import { Cached, getJson } from './cache.ts';
import { localDate } from './time.ts';
import type { LiveLookup, Schedule, TripLive } from './schedule.ts';

const { FeedMessage, TripDescriptor } = gtfs.transit_realtime;

export interface LiveState {
  lookup: LiveLookup;
  /** Epoch second of the feed. */
  at: number | null;
}

const NOTHING: LiveState = { lookup: () => undefined, at: null };

async function feed(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'transit-map/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));
}

export function realtime(s: Schedule): Cached<LiveState> | null {
  const { positions, updates, id } = s.cfg;
  if (id === 'amtrak') return new Cached('amtrak live', 30_000, NOTHING, () => amtrak(s));
  if (!positions || !updates) return null;
  return new Cached(`${id} live`, 12_000, NOTHING, async () => {
    const [vp, tu] = await Promise.all([feed(positions), feed(updates)]);
    const trips = new Map<string, TripLive>();
    // Feeds that leave out the date can only mean the trip that is running now.
    const at = (trip: string, date?: string | null) => {
      const key = date ? `${trip}|${date}` : trip;
      let x = trips.get(key);
      if (!x) trips.set(key, (x = {}));
      return x;
    };
    for (const e of tu.entity) {
      const u = e.tripUpdate;
      if (!u?.trip.tripId) continue;
      const x = at(u.trip.tripId, u.trip.startDate);
      if (u.trip.scheduleRelationship === TripDescriptor.ScheduleRelationship.CANCELED) x.canceled = true;
      x.eta = (u.stopTimeUpdate ?? []).flatMap((su) => {
        const ev = su.departure?.time || su.departure?.delay != null ? su.departure : su.arrival;
        if (!su.stopId || !ev) return [];
        const time = Number(ev.time ?? 0);
        return [{ stop: su.stopId, time: time > 0 ? time : undefined, delay: ev.delay ?? undefined }];
      });
    }
    for (const e of vp.entity) {
      const v = e.vehicle;
      if (!v?.trip?.tripId || !v.position) continue;
      const t = Number(v.timestamp ?? 0) || Number(vp.header.timestamp ?? 0);
      if (!v.position.latitude) continue;
      const x = at(v.trip.tripId, v.trip.startDate);
      x.fix = { lon: v.position.longitude, lat: v.position.latitude, t };
      x.canceled = false;
    }
    return { lookup: (trip, date) => trips.get(`${trip}|${date}`) ?? trips.get(trip), at: Number(vp.header.timestamp ?? 0) };
  });
}

interface AmtrakTrain {
  routeName: string;
  trainNum: string;
  trainID: string;
  lat: number;
  lon: number;
  trainState: string;
  updatedAt?: string;
  lastValTS?: string;
  stations: { code: string; schDep: string | null; schArr: string | null; dep: string | null; arr: string | null }[];
}

async function amtrak(s: Schedule): Promise<LiveState> {
  const all = await getJson<Record<string, AmtrakTrain[]>>('https://api-v3.amtraker.com/v3/trains', 30_000);
  const trips = new Map<string, TripLive>();
  let newest = 0;
  for (const t of Object.values(all).flat()) {
    if (!['Texas Eagle', 'Sunset Limited', 'Heartland Flyer'].includes(t.routeName) || t.trainState !== 'Active') continue;
    const first = t.stations?.[0];
    const left = Date.parse(first?.schDep ?? first?.schArr ?? '') / 1000;
    if (!left) continue;
    // Timetable days are counted in Eastern Time, so a 10 pm start in Los Angeles belongs to the next day.
    const origin = localDate(s.c.tz, left);
    const trip = s.tripByNumber(t.trainNum, origin);
    if (!trip) continue;
    const at = Date.parse(t.lastValTS ?? t.updatedAt ?? '') / 1000;
    if (!at) continue;
    newest = Math.max(newest, at);
    trips.set(`${trip}|${origin}`, {
      fix: { lon: t.lon, lat: t.lat, t: at },
      eta: t.stations.flatMap((x) => {
        const time = Date.parse(x.dep ?? x.arr ?? '') / 1000;
        return time ? [{ stop: x.code, time }] : [];
      }),
    });
  }
  return { lookup: (trip, date) => trips.get(`${trip}|${date}`), at: newest || null };
}
