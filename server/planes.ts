import type { FlightRoute, Plane } from '../shared/types.ts';
import { Cached, getJson } from './cache.ts';
import { nearTexas } from './region.ts';

interface Adsb {
  hex: string;
  flight?: string;
  r?: string;
  t?: string;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  category?: string;
  lat?: number;
  lon?: number;
  seen_pos?: number;
}

/** Field elevation in feet. The map is flat, so altitudes are shown above the nearest of these. */
const FIELDS: [number, number, number][] = [
  [-97.04, 32.9, 607], [-96.85, 32.85, 487], [-95.34, 29.98, 97], [-95.28, 29.65, 46], [-97.67, 30.19, 542],
  [-98.47, 29.53, 809], [-106.38, 31.81, 3962], [-101.82, 33.66, 3282], [-101.7, 35.22, 3607], [-102.2, 31.94, 2871],
  [-97.5, 27.77, 44], [-99.46, 27.54, 508], [-98.24, 26.18, 107], [-97.43, 25.91, 22], [-100.5, 31.36, 1919],
  [-99.68, 32.41, 1791], [-98.49, 33.99, 1019], [-97.23, 31.61, 516], [-94.02, 29.95, 15], [-103.67, 30.37, 4849],
];

function groundFeet(lon: number, lat: number): number {
  let sum = 0;
  let weight = 0;
  for (const [x, y, h] of FIELDS) {
    const w = 1 / ((x - lon) ** 2 + (y - lat) ** 2 + 1e-5) ** 2;
    sum += w * h;
    weight += w;
  }
  return sum / weight;
}

/** Three circles of 250 nautical miles cover the state. */
const CIRCLES = [[31.3, -98.2], [31.5, -104], [28.2, -97.8]];

export const planes = new Cached<Plane[]>('planes', 8000, [], async () => {
  const seen = new Map<string, Plane>();
  const answers = await Promise.allSettled(
    CIRCLES.map(([lat, lon]) => getJson<{ now: number; ac: Adsb[] }>(`https://api.adsb.lol/v2/lat/${lat}/lon/${lon}/dist/250`)),
  );
  if (answers.every((a) => a.status === 'rejected')) throw new Error('no answer');
  for (const a of answers) {
    if (a.status === 'rejected') continue;
    for (const p of a.value.ac) {
      if (p.lat === undefined || p.lon === undefined || (p.seen_pos ?? 0) > 60 || p.category?.startsWith('C')) continue;
      if (!nearTexas(p.lon, p.lat, 0.25)) continue;
      const ground = p.alt_baro === 'ground';
      const feet = ground ? 0 : Math.max(0, (p.alt_geom ?? (p.alt_baro as number) ?? 0) - groundFeet(p.lon, p.lat));
      seen.set(p.hex, {
        id: p.hex,
        call: (p.flight ?? '').trim() || p.r || p.hex.toUpperCase(),
        reg: p.r ?? '',
        type: p.t ?? '',
        lon: p.lon,
        lat: p.lat,
        alt: Math.round(feet * 0.3048),
        speed: +((p.gs ?? 0) * 0.514444).toFixed(1),
        climb: ground ? 0 : +((p.baro_rate ?? 0) * 0.00508).toFixed(1),
        track: Math.round(p.track ?? p.true_heading ?? 0),
        t: Math.round(a.value.now / 1000 - (p.seen_pos ?? 0)),
      });
    }
  }
  return [...seen.values()];
});

const routes = new Map<string, FlightRoute | null>();

/** Airline and airports of a flight number, from adsbdb. Private flights have none. */
export async function flightRoute(call: string): Promise<FlightRoute | null> {
  if (!/^[A-Z]{3}\d/.test(call) || call.length > 8) return null;
  if (routes.has(call)) return routes.get(call)!;
  try {
    type Port = { iata_code: string; municipality: string };
    type Answer = { response: { flightroute?: { airline?: { name: string }; origin?: Port; destination?: Port } } };
    const j = await getJson<Answer>(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(call)}`, 6000);
    const f = j.response.flightroute;
    const port = (p?: Port) => (p ? { code: p.iata_code, city: p.municipality } : null);
    const r = f ? { airline: f.airline?.name ?? null, from: port(f.origin), to: port(f.destination) } : null;
    if (routes.size > 3000) routes.clear();
    routes.set(call, r);
    return r;
  } catch {
    return null;
  }
}
