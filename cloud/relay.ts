/**
 * Passes on the live feeds to browsers. Every feed is kept for a few seconds, so the source sees the same
 * number of requests with one visitor as with a thousand. Only the addresses below exist: this is no open proxy.
 */
import { AGENCIES } from '../server/agencies.ts';
import { SELDOM } from '../server/planes.ts';
import { BASE, DISTRICTS } from '../server/traffic.ts';

interface Env {
  ASSETS: { fetch: (r: Request) => Promise<Response> };
  /** Free key from adsb.lol. Doubles the daily allowance and keeps it for this site alone. */
  ADSB_KEY?: string;
}
interface Context {
  waitUntil: (p: Promise<unknown>) => void;
}

const HEAD = { 'user-agent': 'transit-map/1.0' };
const pull = async (url: string, more = {}) => {
  const r = await fetch(url, { headers: { ...HEAD, ...more }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r;
};

/** One answer in bytes, or nothing when it failed. The free plan has little time to compute, so nothing is parsed here. */
const raw = (url: string) =>
  pull(url)
    .then((r) => r.arrayBuffer())
    .catch((e) => {
      console.warn((e as Error).message);
      return new ArrayBuffer(0);
    });

/** Answers in JSON, put side by side in a list without reading them. */
const list = (parts: ArrayBuffer[]) => {
  const good = parts.filter((b) => b.byteLength && [0x7b, 0x5b].includes(new Uint8Array(b, 0, 1)[0]));
  if (!good.length) throw new Error('no answer');
  return new Response(new Blob(['[', ...good.flatMap((b, i) => (i ? [',', b] : [b])), ']']), { headers: { 'content-type': 'application/json' } });
};
const districts = async (endpoint: string) => list(await Promise.all(DISTRICTS.map((d) => raw(`${BASE}/${endpoint}?districtCode=${d}`))));

/** Seconds to keep, and how to get it. */
const FEEDS: Record<string, [number, (env: Env) => Promise<Response>]> = {
  live: [
    12,
    async () => {
      const wanted = AGENCIES.flatMap((a) => (a.positions && a.updates ? [[`${a.id}/positions`, a.positions], [`${a.id}/updates`, a.updates]] : []));
      const got = await Promise.all(wanted.map(([, url]) => raw(url)));
      if (got.every((b) => !b.byteLength)) throw new Error('no answer');
      const index = `${JSON.stringify(wanted.map(([name], i) => [name, got[i].byteLength]))}\n`;
      return new Response(new Blob([index, ...got]), { headers: { 'content-type': 'application/x-protobuf' } });
    },
  ],
  trains: [60, async () => new Response((await pull('https://api-v3.amtraker.com/v3/trains')).body, { headers: { 'content-type': 'application/json' } })],
  planes: [
    90,
    async (env) => {
      const out: ArrayBuffer[] = [];
      for (const [i, url] of SELDOM.entries()) {
        if (i) await new Promise((r) => setTimeout(r, 300));
        // All or nothing: with one circle missing, half the state's planes would blink out.
        out.push(await (await pull(url, env.ADSB_KEY ? { 'x-api-key': env.ADSB_KEY } : {})).arrayBuffer());
      }
      return list(out);
    },
  ],
  speeds: [120, () => districts('GetTvtStatusListByDistrict')],
  incidents: [120, () => districts('GetIncidentListByDistrict')],
};

const running = new Map<string, number>();
/** When a source last refused. It is left alone for a minute after that. */
const refused = new Map<string, number>();

export default {
  async fetch(req: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/feed/')) return env.ASSETS.fetch(req);
    const name = url.pathname.slice(6);
    if (req.method !== 'GET' || !Object.hasOwn(FEEDS, name)) return new Response('Not found', { status: 404 });
    const [ttl, load] = FEEDS[name];
    const cache = (caches as unknown as { default: Cache }).default;
    const key = new Request(`${url.origin}/feed/${name}`);

    const refresh = async () => {
      running.set(name, Date.now());
      try {
        const r = await load(env);
        const body = await r.arrayBuffer();
        const headers = { 'content-type': r.headers.get('content-type')!, 'x-at': String(Date.now()) };
        // Kept much longer than it is fresh, to have something to show while a source is down.
        await cache.put(key, new Response(body, { headers: { ...headers, 'cache-control': 'public, max-age=900' } }));
        return new Response(body, { headers });
      } catch (e) {
        refused.set(name, Date.now());
        throw e;
      } finally {
        running.delete(name);
      }
    };
    const send = (r: Response) => {
      const headers = new Headers({ 'content-type': r.headers.get('content-type')!, 'x-at': r.headers.get('x-at')!, 'x-now': String(Date.now()), 'cache-control': 'no-store' });
      return new Response(r.body, { headers });
    };

    const kept = await cache.match(key);
    const age = kept ? (Date.now() - Number(kept.headers.get('x-at'))) / 1000 : Infinity;
    if (kept && age < ttl) return send(kept);
    const busy = Date.now() - Math.max(running.get(name) ?? 0, (refused.get(name) ?? 0) + 40_000) < 20_000;
    if (kept && (busy || age < ttl * 4)) {
      // A little old is better than waiting. The next one to ask gets the new one.
      if (!busy) ctx.waitUntil(refresh().catch((e) => console.warn(name, (e as Error).message)));
      return send(kept);
    }
    if (Date.now() - (refused.get(name) ?? 0) < 60_000) return kept ? send(kept) : new Response('The source is not answering', { status: 502 });
    try {
      return send(await refresh());
    } catch (e) {
      console.warn(name, (e as Error).message);
      return kept ? send(kept) : new Response('The source is not answering', { status: 502 });
    }
  },
};
