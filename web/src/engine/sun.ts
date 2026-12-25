const RAD = Math.PI / 180;

export interface Sun {
  /** Radians above the horizon. */
  altitude: number;
  /** Radians clockwise from north. */
  azimuth: number;
}

/** Position of the sun, good to about a tenth of a degree. */
export function sunAt(t: number, lon: number, lat: number): Sun {
  const d = t / 86400 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const l = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = 23.439 * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const h = (18.697374558 + 24.06570982441908 * d) * 15 * RAD + lon * RAD - ra;
  const p = lat * RAD;
  const altitude = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h));
  const azimuth = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(h));
  return { altitude, azimuth: (azimuth + 2 * Math.PI) % (2 * Math.PI) };
}

export type LightMode = 'sun' | 'day' | 'dusk' | 'night';

/** The sun for a fixed lighting mode, for people who prefer the map in one mood. */
export function lightFor(mode: LightMode, t: number, lon: number, lat: number): Sun {
  if (mode === 'day') return { altitude: 48 * RAD, azimuth: 215 * RAD };
  if (mode === 'dusk') return { altitude: 1.6 * RAD, azimuth: 262 * RAD };
  if (mode === 'night') return { altitude: -30 * RAD, azimuth: 320 * RAD };
  return sunAt(t, lon, lat);
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How much of each mood applies at a sun height: they always add up to one. */
export function moods(altitude: number): { day: number; dusk: number; night: number } {
  const deg = altitude / RAD;
  const day = smooth(2, 14, deg);
  const night = 1 - smooth(-9, -1, deg);
  return { day, night, dusk: Math.max(0, 1 - day - night) };
}
