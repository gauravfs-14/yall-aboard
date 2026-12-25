import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { bearing, cumulative, decodeBing, decodeLine, encodeLine, simplify, type LngLat } from '../shared/geo.ts';
import type { Incident, RoadSpeed, TrafficResponse } from '../shared/types.ts';
import { Cached, getJson } from './cache.ts';

const BASE = 'https://its.txdot.gov/its/DistrictIts';
/** TxDOT's 25 districts. Some publish nothing, which is fine. */
const DISTRICTS = 'ABL AMA ATL AUS BMT BWD BRY CHS CRP DAL ELP FTW HOU LRD LBB LFK ODA PAR PHR SJT SAT TYL WAC WFS YKM'.split(' ');

interface Tvt {
  avgSpeed: number;
  icd_Id: string;
  timestampFormatted: string;
  travelTimeMinutes: number;
  tvtLink: {
    description: string;
    roadway: string;
    links: { encodedLinkMidpoints: string; startNodeLatString: string; startNodeLonString: string; endNodeLatString: string; endNodeLonString: string }[];
  };
}

interface RawIncident {
  icd_Id: string;
  eventTypeDescription: string;
  typeDesc: string;
  desc: string;
  severityDescription: string;
  statusDescription: string;
  confirmedDateTimeString: string;
  affectedLanesDisplayString: string | null;
  startLocationDisplayString: string | null;
  startLocation: { latString: string; lonString: string } | null;
}

async function all<T>(endpoint: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let failed = 0;
  // Four at a time: this is a public web server, not a bulk API.
  for (let i = 0; i < DISTRICTS.length; i += 4) {
    const batch = await Promise.allSettled(
      DISTRICTS.slice(i, i + 4).map((d) => getJson<Record<string, T[]>>(`${BASE}/${endpoint}?districtCode=${d}`, 25_000)),
    );
    for (const r of batch) {
      if (r.status === 'fulfilled') out.push(...(r.value?.[key] ?? []));
      else failed++;
    }
  }
  if (failed === DISTRICTS.length) throw new Error('no answer');
  return out;
}

/** Road names as they are printed on the shield: "IH35W" becomes "I-35W", "LP-1604" becomes "Loop 1604". */
export function shield(road: string): string {
  const s = road.trim().replace(/\s*Toll$/i, '');
  const m = /^(IH|I|US|SH|LP|SL|FM|RM|SS|BW)[\s-]*(\d+\s*[NSEW]?)\b/i.exec(s);
  if (!m) return s;
  const kind = m[1].toUpperCase();
  const num = m[2].replace(/\s/g, '').toUpperCase();
  if (kind === 'IH' || kind === 'I') return `I-${num}`;
  if (kind === 'LP' || kind === 'SL') return `Loop ${num}`;
  return `${kind} ${num}`;
}

/**
 * TxDOT measures travel time between signs, and those stretches overlap: a 40-mile option and the 5-mile
 * pieces inside it. The shortest stretch is the most precise, so it claims the road and longer ones fill gaps.
 */
export function untangle(raw: Tvt[]): (RoadSpeed & { raw: LngLat[] })[] {
  const lines = raw
    .filter((r) => r.avgSpeed > 0 && r.avgSpeed < 100 && r.tvtLink?.links?.length)
    .map((r) => {
      const line: LngLat[] = [];
      for (const l of r.tvtLink.links) {
        line.push([+l.startNodeLonString, +l.startNodeLatString], ...decodeBing(l.encodedLinkMidpoints ?? ''), [+l.endNodeLonString, +l.endNodeLatString]);
      }
      const clean = line.filter((p) => p[0] < -93 && p[0] > -107.5 && p[1] > 25 && p[1] < 37);
      return { r, line: clean, len: clean.length > 1 ? cumulative(clean).at(-1)! : 0 };
    })
    .filter((x) => x.len > 200)
    .sort((a, b) => a.len - b.len);

  const taken = new Set<string>();
  const out: (RoadSpeed & { raw: LngLat[] })[] = [];
  for (const { r, line } of lines) {
    const fine = densify(line, 120);
    const mine: string[] = [];
    let run: LngLat[] = [];
    let part = 0;
    const flush = () => {
      if (run.length > 3) {
        out.push({
          id: `${r.icd_Id}#${part++}`,
          name: tidy(r.tvtLink.description),
          road: shield(r.tvtLink.roadway ?? ''),
          mph: Math.round(r.avgSpeed),
          minutes: r.travelTimeMinutes,
          updated: r.timestampFormatted,
          line: encodeLine(simplify(run, 3).map((i) => run[i])),
          h: 0,
          lanes: null,
          raw: run,
        });
      }
      run = [];
    };
    for (let i = 0; i < fine.length; i++) {
      const p = fine[i];
      const dir = Math.round(bearing(fine[Math.max(0, i - 1)], fine[Math.min(fine.length - 1, i + 1)]) / 90) % 4;
      const cx = Math.round(p[0] / 0.0015);
      const cy = Math.round(p[1] / 0.0013);
      let free = true;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (taken.has(`${cx + dx}|${cy + dy}|${dir}`)) free = false;
      if (free) {
        run.push(p);
        mine.push(`${cx}|${cy}|${dir}`);
      } else flush();
    }
    flush();
    for (const k of mine) taken.add(k);
  }
  return out;
}

function tidy(s: string): string {
  return s
    .replace(/\s*-\s*INRIX$/i, '')
    .replace(/\/\s*$/, '')
    .replace(/\bIH[\s-]?(\d+)/g, 'I-$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function densify(line: LngLat[], step: number): LngLat[] {
  const cum = cumulative(line);
  const out: LngLat[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const n = Math.max(1, Math.ceil((cum[i + 1] - cum[i]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  out.push(line[line.length - 1]);
  return out;
}

/** A measured stretch after it was moved onto the carriageway, with height in dm and lanes at each point. */
export interface PlacedLink {
  line: string;
  h: number[];
  lanes: number[];
}

/** Every stretch TxDOT measures, for the compiler to place on the road. */
export async function roadLinks(): Promise<{ id: string; line: LngLat[] }[]> {
  return untangle(await all<Tvt>('GetTvtStatusListByDistrict', 'tvtStatuses')).map((r) => ({ id: r.id, line: r.raw }));
}

let placed: Record<string, PlacedLink> | null = null;
function onRoad(r: RoadSpeed & { raw: LngLat[] }): RoadSpeed {
  placed ??= existsSync('data/links.json.gz') ? JSON.parse(gunzipSync(readFileSync('data/links.json.gz')).toString()) : {};
  const { raw: _, ...rest } = r;
  const p = placed![r.id];
  // Stretches are cut differently when a sensor is silent. Then the stored one may start or end elsewhere.
  if (!p) return { ...rest, line: encodeLine(decodeLine(rest.line), 6) };
  return { ...rest, line: p.line, h: p.h.some((v) => v) ? p.h : 0, lanes: p.lanes };
}

export const traffic = new Cached<TrafficResponse>('traffic', 120_000, { roads: [], incidents: [] }, async () => {
  const roads = untangle(await all<Tvt>('GetTvtStatusListByDistrict', 'tvtStatuses')).map(onRoad);
  const raw = await all<RawIncident>('GetIncidentListByDistrict', 'incidents');
  const incidents: Incident[] = raw.flatMap((x) => {
    const lat = +(x.startLocation?.latString ?? 0);
    const lon = +(x.startLocation?.lonString ?? 0);
    if (!lat || !lon || /clear/i.test(x.statusDescription ?? '')) return [];
    const kind = [x.eventTypeDescription, x.desc, x.typeDesc].find((s) => s && s !== 'Unknown') ?? 'Incident';
    return [{ id: x.icd_Id, kind, where: tidy(x.startLocationDisplayString ?? ''), lanes: x.affectedLanesDisplayString ?? '', since: x.confirmedDateTimeString ?? '', severity: x.severityDescription ?? '', lon, lat }];
  });
  return { roads, incidents };
});
