/**
 * Where answers come from. Normally that is the server. In the cloud build there is none: a worker in this
 * browser holds the timetables and answers the same addresses.
 */
import type { StationReply } from './station.worker.ts';

const CLOUD = import.meta.env.MODE === 'cloud';

/** Who told us where the planes are. */
export const PLANES_BY = CLOUD ? 'adsb.lol' : 'adsb.fi';

let ask: ((url: string) => Promise<unknown>) | null = null;
let known: Set<string> | null = null;

if (CLOUD) {
  const worker = new Worker(new URL('./station.worker.ts', import.meta.url), { type: 'module' });
  const open = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  let next = 0;
  worker.onmessage = ({ data }: MessageEvent<StationReply>) => {
    if ('streets' in data) {
      known = new Set(data.streets);
      return;
    }
    const p = open.get(data.n);
    open.delete(data.n);
    if (data.error === undefined) p?.ok(data.body);
    else p?.no(new Error(data.error));
  };
  ask = (url) =>
    new Promise((ok, no) => {
      open.set(++next, { ok, no });
      worker.postMessage({ n: next, url });
    });
}

export async function json<T>(url: string): Promise<T> {
  if (ask) return (await ask(url)) as T;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** Address of the streets in one map tile, or nothing when we have none there. */
export function streets(key: string): string {
  if (!CLOUD) return `${location.origin}/api/streets/${key}`;
  return known && !known.has(key) ? '' : `${location.origin}/data/streets/${key}.gz`;
}
