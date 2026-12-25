import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { existsSync } from 'node:fs';
import type { DayProfile, LiveResponse } from '../shared/types.ts';
import { AGENCIES } from './agencies.ts';
import { realtime } from './live.ts';
import { flightRoute, planes } from './planes.ts';
import { nearTexas } from './region.ts';
import { Schedule } from './schedule.ts';
import { readTile } from './tiles.ts';
import { serviceStart } from './time.ts';
import { traffic } from './traffic.ts';

const schedules: Schedule[] = [];
for (const cfg of AGENCIES) {
  const s = Schedule.load(cfg, schedules.length);
  if (s) schedules.push(s);
}
if (!schedules.length) {
  console.error('No timetable data found. Run `npm run data` first.');
  process.exit(1);
}
const byId = new Map(schedules.map((s) => [s.cfg.id, s]));
const live = new Map(schedules.map((s) => [s.cfg.id, realtime(s)]));

const app = new Hono();
app.use('/api/*', compress());

const seconds = () => Date.now() / 1000;
const version = String(Date.now());

app.get('/api/agencies', (c) => c.json(schedules.map((s) => ({ ...s.network().agency, version }))));

/** Everything that only changes when the timetable does. */
app.get('/api/network/:id', (c) => {
  const s = byId.get(c.req.param('id'));
  if (!s) return c.json({ error: 'Unknown agency' }, 404);
  c.header('cache-control', 'public, max-age=86400');
  return c.json(s.network());
});

/** Key frames for every vehicle: around now, or `span` seconds from `at` when time travelling. */
let last: LiveResponse | null = null;
app.get('/api/vehicles', async (c) => {
  const now = seconds();
  const at = Number(c.req.query('at') ?? 0);
  if (at) {
    if (!Number.isFinite(at) || Math.abs(at - now) > 400 * 86400) return c.json({ error: 'Out of range' }, 400);
    const span = Math.min(3600, Math.max(30, Number(c.req.query('span')) || 60));
    const vehicles = schedules.flatMap((s) => local(s, s.vehicles(at - 5, at + span, at, null)));
    return c.json({ now, from: at - 5, to: at + span, vehicles, feeds: [] } satisfies LiveResponse);
  }
  if (last && now - last.now < 4) return c.json(last);
  const feeds: LiveResponse['feeds'] = [];
  const parts = await Promise.all(
    schedules.map(async (s) => {
      const state = await live.get(s.cfg.id)?.get();
      if (state) feeds.push({ agency: s.cfg.id, age: state.at ? Math.round(now - state.at) : null });
      return local(s, s.vehicles(now - 20, now + 75, now, state?.lookup ?? null));
    }),
  );
  last = { now, from: now - 20, to: now + 75, vehicles: parts.flat(), feeds };
  return c.json(last);
});

/** Amtrak trains run far past the state line. Everyone else stays home. */
function local(s: Schedule, list: LiveResponse['vehicles']) {
  if (s.cfg.id !== 'amtrak') return list;
  return list.filter((v) => {
    const { line, cum } = s.line(v.shape);
    const i = cum.findIndex((d) => d >= v.k[1]);
    const p = line[i < 0 ? line.length - 1 : i];
    return nearTexas(p[0], p[1], 0.4);
  });
}

app.get('/api/trip/:id', async (c) => {
  const [agency, date, ...rest] = c.req.param('id').split(':');
  const s = byId.get(agency);
  if (!s || !/^\d{8}$/.test(date ?? '')) return c.json({ error: 'Unknown trip' }, 404);
  const state = c.req.query('at') ? undefined : await live.get(agency)?.get();
  const t = s.trip(rest.join(':'), date, seconds(), state?.lookup ?? null);
  return t ? c.json(t) : c.json({ error: 'Unknown trip' }, 404);
});

app.get('/api/stop/:agency', async (c) => {
  const s = byId.get(c.req.param('agency'));
  const ids = (c.req.query('ids') ?? '').split(',').filter(Boolean).slice(0, 40);
  if (!s || !ids.length) return c.json({ error: 'Unknown stop' }, 404);
  const at = Number(c.req.query('at') ?? 0) || 0;
  const state = at ? undefined : await live.get(s.cfg.id)?.get();
  return c.json(s.departures(ids, at || seconds(), state?.lookup ?? null));
});

/** The streets of one map tile, stored compressed. */
app.get('/api/streets/:x/:y', (c) => {
  const z = readTile(`${c.req.param('x')}/${c.req.param('y')}`);
  c.header('cache-control', 'public, max-age=86400');
  if (!z) return c.json(null);
  return c.body(new Uint8Array(z), 200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
});

app.get('/api/planes', async (c) => c.json(await planes.get()));
app.get('/api/flight/:call', async (c) => c.json(await flightRoute(c.req.param('call').toUpperCase())));
app.get('/api/traffic', async (c) => c.json(await traffic.get()));

/** Vehicles in service through one day, 3 am to 3 am Central, every ten minutes. */
const profiles = new Map<string, DayProfile>();
app.get('/api/day/:date', (c) => {
  const date = c.req.param('date');
  if (!/^20\d{6}$/.test(date)) return c.json({ error: 'Bad date' }, 400);
  let p = profiles.get(date);
  if (!p) {
    const start = serviceStart('America/Chicago', date) + 3 * 3600;
    const counts = new Array<number>(145).fill(0);
    for (const s of schedules) if (s.cfg.id !== 'amtrak') s.tally(start, 600, counts);
    p = { date, start, step: 600, counts };
    if (profiles.size > 60) profiles.clear();
    profiles.set(date, p);
  }
  return c.json(p);
});

app.get('/api/health', (c) => c.json({ ok: true, agencies: schedules.length }));
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

if (existsSync('dist')) {
  app.use('/assets/*', async (c, next) => {
    await next();
    c.header('cache-control', 'public, max-age=31536000, immutable');
  });
  app.use('*', serveStatic({ root: './dist' }));
  app.get('*', serveStatic({ path: './dist/index.html' }));
}

const port = Number(process.env.PORT) || 8787;
serve({ fetch: app.fetch, port }, () => console.log(`Y'all Aboard on http://localhost:${port} with ${schedules.length} agencies`));
