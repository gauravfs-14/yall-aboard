/** Puts the compiled timetables and streets next to the built site, as plain files Cloudflare can serve. */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { AGENCIES } from '../server/agencies.ts';
import { Schedule } from '../server/schedule.ts';
import { readTile } from '../server/tiles.ts';
import type { Manifest } from '../web/src/station.worker.ts';

const OUT = 'dist-cloud/data';
mkdirSync(OUT, { recursive: true });
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 10);

const agencies: Manifest['agencies'] = [];
for (const cfg of AGENCIES) {
  const path = `data/${cfg.id}.json.gz`;
  if (!existsSync(path)) continue;
  copyFileSync(path, `${OUT}/${cfg.id}.json.gz`);
  const { agency } = new Schedule(cfg, agencies.length, JSON.parse(gunzipSync(readFileSync(path)).toString())).network();
  agencies.push({ ...agency, version: hash(path) });
}
if (!agencies.length) throw new Error('No timetable data found. Run `npm run data` first.');
copyFileSync('data/links.json.gz', `${OUT}/links.json.gz`);

const keys = Object.keys(JSON.parse(readFileSync('data/streets.json', 'utf8')));
for (const key of keys) {
  const path = `${OUT}/streets/${key}.gz`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, readTile(key)!);
}
writeFileSync(`${OUT}/streets.json.gz`, gzipSync(JSON.stringify(keys)));

const manifest: Manifest = { agencies, links: `/data/links.json.gz?v=${hash('data/links.json.gz')}`, streets: `/data/streets.json.gz?v=${hash('data/streets.json')}` };
writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest));

writeFileSync(
  'dist-cloud/_headers',
  `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/data/*
  Cache-Control: public, max-age=86400
/data/manifest.json
  ! Cache-Control
  Cache-Control: no-cache
`,
);
console.log(`${agencies.length} agencies and ${keys.length} street tiles packed`);
