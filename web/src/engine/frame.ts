import type { LngLat } from '../../../shared/geo.ts';

const CIRC = 40075016.686;

/**
 * The scene is drawn around the map centre, in metres: x east, y up, z south.
 * GPUs work in 32-bit floats, and world coordinates that large would make vehicles shake.
 */
export class Frame {
  mx = 0;
  my = 0;
  /** Metres per unit of web mercator at the centre's latitude. */
  scale = 1;

  set(lon: number, lat: number) {
    this.mx = mercX(lon);
    this.my = mercY(lat);
    this.scale = CIRC * Math.cos((lat * Math.PI) / 180);
  }

  x(lon: number): number {
    return (mercX(lon) - this.mx) * this.scale;
  }

  z(lat: number): number {
    return (mercY(lat) - this.my) * this.scale;
  }
}

export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
export const lonOf = (x: number) => x * 360 - 180;
export const latOf = (y: number) => (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90;

/** A point `m` metres from `p` on a compass bearing. */
export function offset(p: LngLat, bearing: number, m: number): LngLat {
  const r = (bearing * Math.PI) / 180;
  return [p[0] + (Math.sin(r) * m) / (111320 * Math.cos((p[1] * Math.PI) / 180)), p[1] + (Math.cos(r) * m) / 111320];
}
