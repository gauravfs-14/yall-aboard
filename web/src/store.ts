import { create } from 'zustand';
import type { DayProfile, Departure, FlightRoute, Incident, Mode, Network, TripDetail } from '../../shared/types.ts';
import type { RideView } from './engine/world.ts';
import type { LightMode } from './engine/sun.ts';

export type Selection =
  | { kind: 'vehicle'; id: string }
  | { kind: 'plane'; id: string }
  | { kind: 'stop'; ids: string[]; name: string; agency: string; at: [number, number] }
  | { kind: 'incident'; id: string }
  | { kind: 'route'; agency: number; route: number };

export interface State {
  ready: boolean;
  /** Agencies loaded out of the total, for the opening moment. */
  loaded: number;
  total: number;
  problem: string | null;
  nets: Network[];
  counts: Record<Mode, number>;
  hidden: Mode[];
  traffic: boolean;
  jams: number;
  incidents: Incident[];
  selection: Selection | null;
  trip: TripDetail | null;
  flight: FlightRoute | null | undefined;
  departures: Departure[] | null;
  ride: RideView | null;
  live: boolean;
  speed: number;
  paused: boolean;
  day: DayProfile | null;
  light: LightMode;
  clean: boolean;
  /** Where the map is centred, refreshed when it comes to rest. */
  center: [number, number];
  zoom: number;
  /** Bumped a few times a second so that moving numbers redraw. */
  pulse: number;
  feedAge: Record<string, number | null>;
}

export const useStore = create<State>(() => ({
  ready: false,
  loaded: 0,
  total: 0,
  problem: null,
  nets: [],
  counts: { bus: 0, lightrail: 0, streetcar: 0, commuter: 0, amtrak: 0, plane: 0 },
  hidden: [],
  traffic: true,
  jams: 0,
  incidents: [],
  selection: null,
  trip: null,
  flight: undefined,
  departures: null,
  ride: null,
  live: true,
  speed: 1,
  paused: false,
  day: null,
  light: 'sun',
  clean: false,
  center: [-99.3, 31.4],
  zoom: 5,
  pulse: 0,
  feedAge: {},
}));

export const set = useStore.setState;
export const get = useStore.getState;
