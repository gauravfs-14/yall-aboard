import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { AGENCIES } from './agencies.ts';
import { planes as planeFeed } from './planes.ts';
import { Schedule } from './schedule.ts';
import { Station } from './station.ts';
import { readTile } from './tiles.ts';
import { traffic as trafficFeed } from './traffic.ts';

const stored = (name: string) => (existsSync(`data/${name}.json.gz`) ? JSON.parse(gunzipSync(readFileSync(`data/${name}.json.gz`)).toString()) : null);

const schedules: Schedule[] = [];
for (const cfg of AGENCIES) {
  const c = stored(cfg.id);
  if (c) schedules.push(new Schedule(cfg, schedules.length, c));
}
if (!schedules.length) {
  console.error('No timetable data found. Run `npm run data` first.');
  process.exit(1);
}
const station = new Station(schedules);
const planes = planeFeed();
const traffic = trafficFeed(stored('links') ?? {});

const app = new Hono();
app.use('/api/*', compress());
const version = String(Date.now());

app.get('/api/agencies', (c) => c.json(station.agencies().map((a) => ({ ...a, version }))));

/** Everything that only changes when the timetable does. */
app.get('/api/network/:id', (c) => {
  const n = station.network(c.req.param('id'));
  if (!n) return c.json({ error: 'Unknown agency' }, 404);
  c.header('cache-control', 'public, max-age=86400');
  return c.json(n);
});
app.get('/api/vehicles', async (c) => {
  const r = await station.vehicles(Number(c.req.query('at') ?? 0), Number(c.req.query('span')));
  return r ? c.json(r) : c.json({ error: 'Out of range' }, 400);
});
app.get('/api/trip/:id', async (c) => {
  const t = await station.trip(c.req.param('id'), Number(c.req.query('at') ?? 0) || 0);
  return t ? c.json(t) : c.json({ error: 'Unknown trip' }, 404);
});
app.get('/api/stop/:agency', async (c) => {
  const d = await station.stop(c.req.param('agency'), (c.req.query('ids') ?? '').split(',').filter(Boolean), Number(c.req.query('at') ?? 0) || 0);
  return d ? c.json(d) : c.json({ error: 'Unknown stop' }, 404);
});
app.get('/api/day/:date', (c) => {
  const p = station.day(c.req.param('date'));
  return p ? c.json(p) : c.json({ error: 'Bad date' }, 400);
});

/** The streets of one map tile, stored compressed. */
app.get('/api/streets/:x/:y', (c) => {
  const z = readTile(`${c.req.param('x')}/${c.req.param('y')}`);
  c.header('cache-control', 'public, max-age=86400');
  if (!z) return c.json(null);
  return c.body(new Uint8Array(z), 200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
});

app.get('/api/planes', async (c) => c.json(await planes.get()));
app.get('/api/traffic', async (c) => c.json(await traffic.get()));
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
