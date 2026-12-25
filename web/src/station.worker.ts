/** The timetable engine inside the visitor's browser. Speaks the same addresses as the server. */
import { AGENCIES } from '../../server/agencies.ts';
import type { Compiled } from '../../server/compile.ts';
import type { Wire } from '../../server/live.ts';
import { planes as planeFeed, type PlaneAnswer } from '../../server/planes.ts';
import { Schedule } from '../../server/schedule.ts';
import { Station } from '../../server/station.ts';
import { traffic as trafficFeed, type Ask, type Placed } from '../../server/traffic.ts';
import type { AgencyInfo } from '../../shared/types.ts';
import { unpack } from './unpack.ts';

export type StationReply = { n: number; body?: unknown; error?: string } | { streets: string[] };

/** What `cloud/pack.ts` writes. */
export interface Manifest {
  agencies: (AgencyInfo & { version: string })[];
  links: string;
  streets: string;
}

/** Seconds this computer's clock is behind the relay's. */
let skew = 0;
const now = () => Date.now() / 1000 + skew;

async function relay(path: string): Promise<Response> {
  const r = await fetch(`/feed/${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const t = Number(r.headers.get('x-now')) / 1000;
  if (t) skew = Math.abs(t - Date.now() / 1000) > 2 ? t - Date.now() / 1000 : 0;
  return r;
}

/** All GTFS-realtime files come in one parcel: a line of JSON with their names and lengths, then the files. */
let parcel: { at: number; files: Promise<Map<string, Uint8Array>> } | null = null;
function files() {
  if (!parcel || Date.now() - parcel.at > 8000) {
    parcel = {
      at: Date.now(),
      files: relay('live').then(async (r) => {
        const all = new Uint8Array(await r.arrayBuffer());
        const end = all.indexOf(10);
        const out = new Map<string, Uint8Array>();
        let at = end + 1;
        for (const [name, len] of JSON.parse(new TextDecoder().decode(all.subarray(0, end))) as [string, number][]) out.set(name, all.subarray(at, (at += len)));
        return out;
      }),
    };
  }
  return parcel.files;
}

const wire: Wire = {
  async gtfs(agency, what) {
    const f = (await files()).get(`${agency}/${what}`);
    if (!f?.length) throw new Error('no answer');
    return f;
  },
  trains: async () => (await relay('trains')).json(),
};

const ask: Ask = async <T>(endpoint: string, key: string) => {
  const parts = (await (await relay(endpoint === 'GetTvtStatusListByDistrict' ? 'speeds' : 'incidents')).json()) as Record<string, T[]>[];
  return parts.flatMap((p) => p?.[key] ?? []);
};

const manifest = fetch('/data/manifest.json').then((r) => r.json() as Promise<Manifest>);
void manifest.then((m) => unpack<string[]>(m.streets)).then((streets) => postMessage({ streets } satisfies StationReply)).catch(() => {});

const loaded = manifest.then((m) =>
  m.agencies.map((a, ix) => unpack<Compiled>(`/data/${a.id}.json.gz?v=${a.version}`).then((c) => new Schedule(AGENCIES.find((x) => x.id === a.id)!, ix, c))),
);
const station = loaded.then((all) => Promise.all(all)).then((s) => new Station(s, wire, now));
const planes = planeFeed(async () => (await relay('planes')).json() as Promise<PlaneAnswer[]>, 30_000);
const traffic = manifest.then((m) => unpack<Placed>(m.links)).catch((): Placed => ({})).then((placed) => trafficFeed(placed, ask));

async function answer(url: string): Promise<unknown> {
  const u = new URL(url, 'http://station');
  const [what, ...rest] = u.pathname.slice(5).split('/');
  const id = decodeURIComponent(rest.join('/'));
  const at = Number(u.searchParams.get('at')) || 0;
  switch (what) {
    case 'agencies':
      return (await manifest).agencies;
    case 'network': {
      // Each agency appears on the map as soon as its own file is there.
      const i = (await manifest).agencies.findIndex((a) => a.id === id);
      return (await (await loaded)[i])?.network();
    }
    case 'vehicles':
      return (await station).vehicles(at, Number(u.searchParams.get('span')));
    case 'trip':
      return (await station).trip(id, at);
    case 'stop':
      return (await station).stop(id, (u.searchParams.get('ids') ?? '').split(',').filter(Boolean), at);
    case 'day':
      return (await station).day(id);
    case 'planes':
      return planes.get();
    case 'traffic':
      return (await traffic).get();
  }
}

self.onmessage = async ({ data }: MessageEvent<{ n: number; url: string }>) => {
  try {
    const body = await answer(data.url);
    postMessage(body == null ? { n: data.n, error: 'Not found' } : { n: data.n, body });
  } catch (e) {
    postMessage({ n: data.n, error: (e as Error).message });
  }
};
