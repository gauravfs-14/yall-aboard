import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import type { RoadTile } from '../shared/roads.ts';

const INDEX = 'data/streets.json';
const BLOB = 'data/streets.bin';

/** All street tiles go into one file, already compressed, with a small index beside it. */
export function writeTiles(tiles: Map<string, RoadTile>): number {
  const index: Record<string, [number, number]> = {};
  const parts: Buffer[] = [];
  let at = 0;
  for (const [key, t] of tiles) {
    const z = gzipSync(JSON.stringify(t));
    index[key] = [at, z.length];
    parts.push(z);
    at += z.length;
  }
  writeFileSync(BLOB, Buffer.concat(parts));
  writeFileSync(INDEX, JSON.stringify(index));
  return tiles.size;
}

let index: Record<string, [number, number]> | null = null;
let fd = -1;

/** One compressed tile, or null where the network was not kept. */
export function readTile(key: string): Buffer | null {
  if (!index) {
    if (!existsSync(INDEX) || !existsSync(BLOB)) index = {};
    else {
      index = JSON.parse(readFileSync(INDEX, 'utf8')) as Record<string, [number, number]>;
      fd = openSync(BLOB, 'r');
      process.once('exit', () => closeSync(fd));
    }
  }
  const e = Object.hasOwn(index, key) ? index[key] : undefined;
  if (!e) return null;
  const out = Buffer.alloc(e[1]);
  readSync(fd, out, 0, e[1], e[0]);
  return out;
}
