import { readFileSync } from 'node:fs';
import type { LngLat } from '../shared/geo.ts';

/** Outline of Texas, from the Census Bureau, simplified to about two kilometres. */
const RING: LngLat[] = JSON.parse(readFileSync(new URL('../shared/texas.json', import.meta.url), 'utf8'));

export function inTexas(lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = RING.length - 1; i < RING.length; j = i++) {
    const [xi, yi] = RING[i];
    const [xj, yj] = RING[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** In Texas, or within roughly `deg` degrees of it. */
export function nearTexas(lon: number, lat: number, deg: number): boolean {
  if (inTexas(lon, lat)) return true;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
    if (inTexas(lon + dx * deg, lat + dy * deg)) return true;
  }
  return false;
}
