import assert from 'node:assert/strict';
import test from 'node:test';
import type { LngLat } from '../shared/geo.ts';
import { CYCLE, KLASS, ROAD_UNITS, signalState } from '../shared/roads.ts';
import { Matcher } from '../server/match.ts';
import type { OsmData, OsmWay } from '../server/osm.ts';
import { buildNetwork, cutTiles } from '../server/roads.ts';

const LAT = 30.27;
const LON = -97.74;
const KX = 111320 * Math.cos((LAT * Math.PI) / 180);
const at = (x: number, y: number): LngLat => [LON + x / KX, LAT + y / 111320];
const back = ([lon, lat]: LngLat) => [(lon - LON) * KX, (lat - LAT) * 111320];

/** A tiny city: points in metres, and ways through them. */
function city(points: [number, number][], ways: [number[], Record<string, string>][], areas: OsmData['areas'] = [], marks: OsmData['marks'] = new Map()): OsmData {
  const p = points.map(([x, y]) => at(x, y));
  return { lon: Float64Array.from(p, (q) => q[0]), lat: Float64Array.from(p, (q) => q[1]), ways: ways.map(([refs, tags], id): OsmWay => ({ id, refs, tags })), areas, marks };
}

const AROUND: LngLat[][] = [[at(-400, 0), at(400, 0)], [at(0, -300), at(0, 300)]];

/** An avenue going east with a street crossing it. */
const cross = () => city([[-400, 0], [0, 0], [400, 0], [0, -300], [0, 300]], [[[0, 1, 2], { highway: 'secondary', lanes: '4' }], [[3, 1, 4], { highway: 'residential' }]], [], new Map([[1, 'signal']]));

test('a sloppy line ends up in the right-hand lane of the street', () => {
  const m = new Matcher(buildNetwork(cross()), false, AROUND);
  const east = m.match([at(-350, 14), at(-150, -12), at(20, 9), at(350, -10)], { rail: false, round: 3 });
  assert.ok(east && east.share > 0.95);
  for (const p of east.line.map(back).slice(1, -1)) assert.ok(p[1] < -1.5 && p[1] > -7.5, `eastbound at ${p[1].toFixed(1)} m`);
  const west = m.match([at(350, 5), at(0, -8), at(-350, 10)], { rail: false, round: 3 });
  for (const p of west!.line.map(back).slice(1, -1)) assert.ok(p[1] > 1.5 && p[1] < 7.5, `westbound at ${p[1].toFixed(1)} m`);
});

test('a turn follows both streets and keeps distances in order', () => {
  const m = new Matcher(buildNetwork(cross()), false, AROUND);
  const hit = m.match([at(-300, 6), at(-20, -5), at(8, 30), at(-6, 250)], { rail: false, round: 3 })!;
  const end = back(hit.line[hit.line.length - 1]);
  assert.ok(end[0] > 0 && end[0] < 5 && end[1] > 200);
  let last = -1;
  for (let d = 0; d <= 550; d += 25) {
    assert.ok(hit.along(d) >= last);
    last = hit.along(d);
  }
});

test('trains stay in the middle of the track', () => {
  const m = new Matcher(buildNetwork(city([[-400, 0], [400, 0]], [[[0, 1], { railway: 'light_rail' }]])), true, AROUND);
  const hit = m.match([at(-350, 7), at(0, -6), at(350, 5)], { rail: true, round: 5 })!;
  for (const p of hit.line.map(back)) assert.ok(Math.abs(p[1]) < 0.3);
});

test('a bridge clears the road below and slopes down to its ends', () => {
  const net = buildNetwork(city([[-600, 0], [-60, 0], [60, 0], [600, 0], [0, -300], [0, 300]], [
    [[0, 1], { highway: 'primary' }], [[1, 2], { highway: 'primary', bridge: 'yes', layer: '1' }], [[2, 3], { highway: 'primary' }], [[4, 5], { highway: 'secondary' }],
  ]));
  assert.ok(net.h[1] > 5, `deck at ${net.h[1]}`);
  assert.equal(net.h[4], 0);
  assert.ok(net.h[0] < 0.1);
});

test('tiles carry streets, signals, car parks and platforms', () => {
  const osm = city(
    [[-400, 0], [0, 0], [400, 0], [0, -300], [0, 300], [-200, 100], [200, 100], [-30, 103], [30, 103], [30, 107], [-30, 107], [50, 20], [90, 20], [90, 60], [50, 60]],
    [[[0, 1, 2], { highway: 'secondary', lanes: '4' }], [[3, 1, 4], { highway: 'secondary' }], [[5, 6], { railway: 'light_rail' }]],
    [{ kind: 'platform', closed: true, layer: 0, refs: [7, 8, 9, 10] }, { kind: 'parking', closed: true, layer: 0, refs: [11, 12, 13, 14] }],
    new Map([[1, 'signal']]),
  );
  const tiles = [...cutTiles(buildNetwork(osm)).values()];
  const areas = tiles.flatMap((t) => t.a ?? []);
  assert.deepEqual(areas.map((a) => a[0]).sort(), [0, 1]);
  assert.ok(tiles.some((t) => t.e.some((e) => e[0] === KLASS.light)));
  assert.ok(tiles.some((t) => t.j.some((j) => j[3] > 0)));
  for (const t of tiles) for (const e of t.e) assert.ok(Math.abs(e[12][0]) < ROAD_UNITS * 2);
});

test('crossing directions never have green together', () => {
  for (let t = 0; t < CYCLE; t += 0.5) assert.ok(signalState(t, 5, false) === 2 || signalState(t, 5, true) === 2);
});

test('a track and a road that share a bridge lie equally high, on the approach too', () => {
  const across = { highway: 'primary', lanes: '4' };
  const net = buildNetwork(city(
    [[-400, 0], [-100, 0], [100, 0], [400, 0], [-400, 4.5], [-130, 4.5], [140, 4.5], [400, 4.5], [0, -200], [0, 200]],
    [[[0, 1], { highway: 'secondary', oneway: 'yes' }], [[1, 2], { highway: 'secondary', oneway: 'yes', bridge: 'yes', layer: '1' }], [[2, 3], { highway: 'secondary', oneway: 'yes' }],
      [[4, 5], { railway: 'tram' }], [[5, 6], { railway: 'tram', bridge: 'yes', layer: '1' }], [[6, 7], { railway: 'tram' }], [[8, 9], across]],
  ));
  const heights = (rail: boolean) => net.edges.filter((e) => e.way.rail === rail && e.way.name === '' && e.way.k !== KLASS.primary)
    .flatMap((e) => e.nodes.map((n) => ({ x: back([net.lon[n], net.lat[n]])[0], h: net.h[n] }))).sort((a, b) => a.x - b.x);
  const road = heights(false);
  const on = (x: number) => {
    const i = Math.max(1, road.findIndex((p) => p.x >= x));
    const a = road[i - 1], b = road[i];
    return a.h + (b.h - a.h) * Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x || 1)));
  };
  assert.ok(Math.max(...road.map((p) => p.h)) > 5);
  for (const p of heights(true)) assert.ok(Math.abs(p.h - on(p.x)) < 0.25, `track at ${p.h.toFixed(2)}, road at ${on(p.x).toFixed(2)}, x ${p.x.toFixed(0)}`);
});

test('a tile knows the track that another tile draws right beside its road', () => {
  // The two lines have their middles on either side of a tile border.
  const N = 16384;
  const border = (Math.ceil(((LON + 180) / 360) * N) / N) * 360 - 180;
  const x = (border - LON) * KX;
  const tiles = cutTiles(buildNetwork(city([[x - 300, 0], [x - 60, 0], [x + 100, 0], [x - 100, 5], [x + 60, 5], [x + 300, 5]], [[[0, 1, 2], { highway: 'secondary' }], [[3, 4, 5], { railway: 'tram' }]])));
  const owner = [...tiles.values()].find((t) => t.e.some((e) => e[0] === KLASS.secondary) && !t.e.some((e) => e[0] === KLASS.tram));
  assert.ok(owner, 'road and track belong to different tiles');
  assert.ok(owner.n?.some((n) => n[0] === KLASS.tram));
});
