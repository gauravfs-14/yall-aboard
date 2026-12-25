/** The kinds of vehicle a person can tell apart on the map. */
export type Mode = 'bus' | 'lightrail' | 'streetcar' | 'commuter' | 'amtrak' | 'plane';

/** Where a position comes from. Always shown to the rider. */
export type Source =
  /** Reported by the vehicle itself. */
  | 'gps'
  /** Timetable, shifted by a live prediction. */
  | 'predicted'
  /** Timetable only. */
  | 'timetable';

export interface AgencyInfo {
  id: string;
  name: string;
  city: string;
  tz: string;
  live: boolean;
  /** First and last service date in the feed, YYYYMMDD. */
  from: string;
  to: string;
}

export interface RouteInfo {
  id: string;
  short: string;
  long: string;
  color: string;
  mode: Mode;
}

/** Static network for one agency. Shapes are encoded polylines with six decimals. */
export interface Network {
  agency: AgencyInfo;
  routes: RouteInfo[];
  shapes: string[];
  heights: (number[] | 0)[];
  /** Route indices drawn by each shape. */
  shapeRoute: number[];
  stops: { id: string[]; name: string[]; lon: number[]; lat: number[]; rail: number[] };
}

/**
 * One moving vehicle as [t0, d0, t1, d1, ...]: at epoch second t it is d metres along its shape.
 * The browser only ever interpolates, so every kind of vehicle is animated the same way.
 */
export interface LiveVehicle {
  id: string;
  agency: number;
  route: number;
  shape: number;
  head: string;
  src: Source;
  /** Seconds late, null when unknown. */
  delay: number | null;
  k: number[];
}

export interface LiveResponse {
  /** Server clock, epoch seconds. */
  now: number;
  /** Window covered by the key frames. */
  from: number;
  to: number;
  vehicles: LiveVehicle[];
  feeds: { agency: string; age: number | null }[];
}

export interface TripStop {
  stop: string;
  name: string;
  lon: number;
  lat: number;
  d: number;
  /** Scheduled and expected departure, epoch seconds. */
  sched: number;
  eta: number;
}

export interface TripDetail {
  id: string;
  number: string | null;
  stops: TripStop[];
}

export interface Departure {
  trip: string;
  route: number;
  head: string;
  sched: number;
  eta: number;
  src: Source;
}

export interface Plane {
  id: string;
  call: string;
  reg: string;
  type: string;
  lon: number;
  lat: number;
  /** Metres above sea level, 0 on the ground. */
  alt: number;
  /** Metres per second. */
  speed: number;
  climb: number;
  track: number;
  /** Epoch seconds of the position. */
  t: number;
}

export interface FlightRoute {
  airline: string | null;
  from: { code: string; city: string } | null;
  to: { code: string; city: string } | null;
}

export interface RoadSpeed {
  id: string;
  name: string;
  road: string;
  mph: number;
  minutes: number;
  updated: string;
  /** Encoded polyline with six decimals. */
  line: string;
  /** Height in decimetres and number of lanes at each point, when the stretch is known in the street network. */
  h: number[] | 0;
  lanes: number[] | null;
}

export interface Incident {
  id: string;
  kind: string;
  where: string;
  lanes: string;
  since: string;
  severity: string;
  lon: number;
  lat: number;
}

export interface TrafficResponse {
  roads: RoadSpeed[];
  incidents: Incident[];
}

export interface DayProfile {
  /** Service date in Central Time, YYYYMMDD. */
  date: string;
  start: number;
  step: number;
  counts: number[];
}
