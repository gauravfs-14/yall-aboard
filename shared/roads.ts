/** Road classes, widest first. Railways follow after. */
export const KLASS = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, ramp: 5, street: 6, service: 7, rail: 10, light: 11, tram: 12 } as const;

export const FLAG = { oneway: 1, bridge: 2, concrete: 4, dirt: 8, walk: 16, embedded: 32, wired: 64, narrow: 128 } as const;

/** Coordinates in a road tile run from 0 to this across the tile. About 7 cm in Texas. */
export const ROAD_UNITS = 32768;

/**
 * One stretch of road or track between junctions: class, flags, lanes with, against and in the middle, half
 * width and lane width in cm, then at each end the clear distance in dm and the control (1 signal, 2 stop,
 * +4 crosswalk), turn lanes, and points as differences in x, y (tile units) and height (cm).
 */
export type TileEdge = [k: number, flags: number, f: number, b: number, c: number, hw: number, lw: number, t0: number, c0: number, t1: number, c1: number, turn: string | 0, pts: number[]];

/** Where roads meet: x, y, height, clock of the signal (0 for none), its main direction, and per arm its heading in milliradians, half width, class, flags, clear distance and end. */
export type TileJunction = [x: number, y: number, h: number, signal: number, axis: number, arms: [number, number, number, number, number, number][]];

/** Platform (1) or car park (0), closed or a line, height of the ground it stands on in cm, and points as differences in tile units. */
export type TileArea = [kind: 0 | 1, closed: 0 | 1, h: number, pts: number[]];

/** Part of a road or track that another tile draws but that comes close to something here: class, flags, half width in cm, points like those of an edge. */
export type TileNeighbour = [k: number, flags: number, hw: number, pts: number[]];

export interface RoadTile {
  e: TileEdge[];
  /** Only there to keep lamps, walls, masts and buildings out of the way of it. */
  n?: TileNeighbour[];
  j: TileJunction[];
  /** Platforms and car parks. */
  a?: TileArea[];
  /** Number of street corners. Tells town from country. */
  urban: number;
}

/** Seconds of green, yellow and all-red for each direction in turn. */
const GREEN = 26, YELLOW = 4, CLEAR = 2;
export const CYCLE = 2 * (GREEN + YELLOW + CLEAR);

/** What a signal shows: 0 green, 1 yellow, 2 red. `cross` is true for the lesser of the two directions. Real timings are not published. */
export function signalState(t: number, seed: number, cross: boolean): 0 | 1 | 2 {
  const s = (((t + seed * 7.3 + (cross ? CYCLE / 2 : 0)) % CYCLE) + CYCLE) % CYCLE;
  return s < GREEN ? 0 : s < GREEN + YELLOW ? 1 : 2;
}
export const signalCross = (axis: number, heading: number) => Math.abs(Math.sin(heading - axis)) > 0.7;
