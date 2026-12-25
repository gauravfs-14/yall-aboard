import type { ExpressionSpecification, LayerSpecification, Map as MapLibre, StyleSpecification } from 'maplibre-gl';
import texas from '../../../shared/texas.json';
import { moods } from './sun.ts';

/** Ground colours in three moods. The map blends between them as the sun moves. */
const PALETTE = {
  //            day        dusk       night
  land: ['#a9ad82', '#6d6c78', '#0c1220'],
  landFar: ['#e3e2d2', '#7f7a85', '#0b1019'],
  city: ['#a6ab7f', '#5f6364', '#101a22'],
  shops: ['#b9b6aa', '#6b6a7a', '#111828'],
  park: ['#96a86c', '#566257', '#0f1b1f'],
  wood: ['#7f9560', '#4d5a50', '#0d191c'],
  sand: ['#e0d3ac', '#a98f78', '#1b1d26'],
  industry: ['#b8b4aa', '#8a7c82', '#141a28'],
  water: ['#7fa9bd', '#8d7f9c', '#0a1a30'],
  road: ['#84868a', '#484658', '#2a2d3b'],
  town: ['#d8d5c6', '#8b7f88', '#2b2630'],
  roadFar: ['#f7f5ec', '#c9a596', '#4d4448'],
  major: ['#75777c', '#434155', '#2a3349'],
  majorFar: ['#ffffff', '#f0b583', '#94754f'],
  casing: ['#b9b6a6', '#5b5868', '#161e30'],
  paint: ['#f4f2e8', '#cdb3a8', '#7e88a3'],
  rail: ['#6d6862', '#4f4651', '#3b4560'],
  runway: ['#6f7175', '#4d4755', '#1d2538'],
  border: ['#6d6b52', '#5b4552', '#8ea3cf'],
  outside: ['#eeeee6', '#7d6a72', '#04070d'],
  label: ['#23312a', '#fff3ea', '#dfe6f5'],
  halo: ['#f3f2e6', '#3c3448', '#0a0f1a'],
  waterLabel: ['#2f5c74', '#4c2f45', '#7fa0cc'],
  network: ['#2f46b8', '#33307c', '#7f97ff'],
} as const;

type Key = keyof typeof PALETTE;
type RGB = [number, number, number];

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;

/** The same ground in the desert: caliche and dry grass. */
const DRY: Partial<Record<Key, readonly [string, string, string]>> = {
  land: ['#b9a67e', '#77685f', '#12141d'], city: ['#b5a684', '#6f645f', '#12161f'], park: ['#aaa06f', '#665f55', '#10181d'], wood: ['#96935f', '#575448', '#0e161a'],
};

/** 0 in green East Texas, 1 beyond the Pecos. */
export const dryness = (lon: number) => Math.min(1, Math.max(0, (-98.5 - lon) / 4));

function mixer(altitude: number, dry = 0) {
  const m = moods(altitude);
  return (k: Key) => {
    const d = DRY[k];
    const [a, b, c] = PALETTE[k].map((h, i) => (d ? hex(h).map((v, j) => v + (hex(d[i])[j] - v) * dry) : hex(h)));
    return `rgb(${[0, 1, 2].map((i) => Math.round(a[i] * m.day + b[i] * m.dusk + c[i] * m.night)).join(',')})`;
  };
}

const byZoom = (...stops: (number | string | ExpressionSpecification)[]) => ['interpolate', ['exponential', 1.6], ['zoom'], ...stops] as unknown as ExpressionSpecification;
/** Line width that follows real metres on the ground from zoom 14 up. */
const metres = (m: number, z14: number) => ['interpolate', ['exponential', 2], ['zoom'], 14, Math.max(z14, m / 8.2), 20, (m / 8.2) * 64] as unknown as ExpressionSpecification;

const klass = (...names: string[]) => ['match', ['get', 'class'], names, true, false] as unknown as ExpressionSpecification;
const ground = ['!=', ['get', 'brunnel'], 'tunnel'] as unknown as ExpressionSpecification;
const both = (...f: unknown[]) => ['all', ...f] as unknown as ExpressionSpecification;

/** Names across the line step back. This is a map of Texas. */
const home = ['case', ['within', { type: 'Polygon', coordinates: [texas] }], 1, 0.38] as unknown as ExpressionSpecification;

const FONT = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];

export function buildStyle(): StyleSpecification {
  const c = mixer(1);
  const omt = { source: 'omt' } as const;
  const roads: [string, ExpressionSpecification, number, number, number, 'road' | 'major'][] = [
    // id, filter, first zoom, width at z14, real width in metres, colour
    ['service', klass('service', 'track'), 14, 0.8, 5, 'road'],
    ['minor', klass('minor'), 12, 1, 8.5, 'road'],
    ['secondary', klass('secondary', 'tertiary'), 9, 1.8, 13, 'road'],
    ['primary', klass('primary', 'trunk'), 7, 2.4, 16, 'major'],
    ['motorway', klass('motorway'), 4, 3, 17, 'major'],
  ];
  const layers: LayerSpecification[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': c('land') } },
    { id: 'residential', type: 'fill', ...omt, 'source-layer': 'landuse', filter: klass('residential', 'suburb', 'neighbourhood'), paint: { 'fill-color': c('city') } },
    { id: 'shops', type: 'fill', ...omt, 'source-layer': 'landuse', filter: klass('commercial', 'retail'), paint: { 'fill-color': c('shops') } },
    { id: 'industry', type: 'fill', ...omt, 'source-layer': 'landuse', filter: klass('industrial', 'railway', 'military', 'quarry'), paint: { 'fill-color': c('industry') } },
    { id: 'grass', type: 'fill', ...omt, 'source-layer': 'landcover', filter: klass('grass', 'farmland', 'wetland'), paint: { 'fill-color': c('park'), 'fill-opacity': 0.6 } },
    { id: 'park', type: 'fill', ...omt, 'source-layer': 'park', paint: { 'fill-color': c('park'), 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.35, 12, 0.8] } },
    { id: 'wood', type: 'fill', ...omt, 'source-layer': 'landcover', filter: klass('wood'), paint: { 'fill-color': c('wood'), 'fill-opacity': 0.65 } },
    { id: 'sand', type: 'fill', ...omt, 'source-layer': 'landcover', filter: klass('sand', 'rock'), paint: { 'fill-color': c('sand') } },
    { id: 'hills', type: 'hillshade', source: 'relief', maxzoom: 13, paint: { 'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 5, 0.55, 12.9, 0.1], 'hillshade-shadow-color': '#4d4632', 'hillshade-highlight-color': '#fffbe8', 'hillshade-accent-color': '#5a5138' } },
    { id: 'waterway', type: 'line', ...omt, 'source-layer': 'waterway', filter: ground, paint: { 'line-color': c('water'), 'line-width': byZoom(8, 0.6, 14, 2.4, 18, 14) } },
    { id: 'water', type: 'fill', ...omt, 'source-layer': 'water', filter: both(['!=', ['get', 'brunnel'], 'tunnel'], ['!=', ['get', 'intermittent'], 1]), paint: { 'fill-color': c('water') } },
    { id: 'apron', type: 'fill', ...omt, 'source-layer': 'aeroway', filter: ['==', ['geometry-type'], 'Polygon'], minzoom: 11, paint: { 'fill-color': c('industry') } },
    { id: 'runway', type: 'line', ...omt, 'source-layer': 'aeroway', filter: both(['==', ['geometry-type'], 'LineString'], klass('runway')), minzoom: 9, paint: { 'line-color': c('runway'), 'line-width': metres(50, 5) } },
    { id: 'taxiway', type: 'line', ...omt, 'source-layer': 'aeroway', filter: both(['==', ['geometry-type'], 'LineString'], klass('taxiway')), minzoom: 12, paint: { 'line-color': c('runway'), 'line-width': metres(20, 1.5) } },
    { id: 'path', type: 'line', ...omt, 'source-layer': 'transportation', filter: both(ground, klass('path')), minzoom: 15, paint: { 'line-color': c('casing'), 'line-width': metres(2.5, 0.6) } },
    ...roads.map(([id, f, z, w, m]): LayerSpecification => ({
      id: `${id}-case`,
      type: 'line',
      ...omt,
      'source-layer': 'transportation',
      filter: both(ground, f),
      minzoom: Math.max(13.5, z),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': c('casing'), 'line-width': metres(m + 4.5, w + 1) },
    })),
    ...roads.map(([id, f, z, w, m, color]): LayerSpecification => ({
      id,
      type: 'line',
      ...omt,
      'source-layer': 'transportation',
      filter: both(ground, f),
      minzoom: z,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': c(color),
        'line-width': ['interpolate', ['exponential', 1.7], ['zoom'], 5, 0.4, 14, Math.max(w, m / 8.2), 20, (m / 8.2) * 64],
      },
    })),
    { id: 'lanes', type: 'line', ...omt, 'source-layer': 'transportation', filter: both(ground, klass('motorway', 'trunk', 'primary', 'secondary')), minzoom: 15.5, paint: { 'line-color': c('paint'), 'line-width': metres(0.3, 0.2), 'line-dasharray': [10, 24], 'line-opacity': 0.8 } },
    { id: 'rail-bed', type: 'line', ...omt, 'source-layer': 'transportation', filter: both(ground, klass('rail', 'transit')), minzoom: 13, paint: { 'line-color': c('casing'), 'line-width': metres(4.5, 1.4) } },
    { id: 'rail', type: 'line', ...omt, 'source-layer': 'transportation', filter: both(ground, klass('rail', 'transit')), minzoom: 8, paint: { 'line-color': c('rail'), 'line-width': metres(1.6, 0.8), 'line-opacity': RAIL_FADE } },
    { id: 'ties', type: 'line', ...omt, 'source-layer': 'transportation', filter: both(ground, klass('rail', 'transit')), minzoom: 16, paint: { 'line-color': c('rail'), 'line-width': metres(2.6, 1), 'line-dasharray': [0.12, 0.26] } },
    { id: 'net-bus', type: 'line', source: 'network', filter: ['==', ['get', 'mode'], 'bus'], maxzoom: 15, paint: { 'line-color': c('network'), 'line-width': byZoom(6, 0.5, 12, 1.2), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.2, 11, 0.28, 14, 0.12, 15, 0] } },
    { id: 'net-rail', type: 'line', source: 'network', filter: ['!=', ['get', 'mode'], 'bus'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': byZoom(5, 1.4, 12, 3, 16, 3), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.75, 14, 0.8, 15.5, 0] } },
    { id: 'speeds', type: 'line', source: 'roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': byZoom(6, 1, 11, 2.4, 14, 5, 17, 8), 'line-offset': byZoom(9, 0, 12, 1.5, 15, 3), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5.5, 0.55, 13, 0.9, 14.5, 0.35, 16, 0.12] } },
    { id: 'line-case', type: 'line', source: 'focus', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': byZoom(6, 4, 14, 8, 18, 14), 'line-opacity': 0.9 } },
    { id: 'line', type: 'line', source: 'focus', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': byZoom(6, 2.2, 14, 5, 18, 9) } },
    { id: 'outside', type: 'fill', source: 'outside', paint: { 'fill-color': c('outside'), 'fill-antialias': false, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.62, 11, 0] } },
    { id: 'state', type: 'line', source: 'texas', paint: { 'line-color': c('border'), 'line-width': byZoom(4, 1.2, 10, 2.5), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.9, 12, 0] } },
    { id: 'stops', type: 'circle', source: 'stops', filter: ['==', ['get', 'rail'], 0], minzoom: 14, paint: { 'circle-radius': byZoom(14, 1.8, 18, 6), 'circle-color': '#ffffff', 'circle-stroke-color': '#00539b', 'circle-stroke-width': byZoom(14, 1, 18, 2.6), 'circle-pitch-alignment': 'map' } },
    { id: 'stations', type: 'circle', source: 'stops', filter: ['==', ['get', 'rail'], 1], minzoom: 10, paint: { 'circle-radius': byZoom(10, 2, 14, 5, 18, 10), 'circle-color': '#ffffff', 'circle-stroke-color': '#00539b', 'circle-stroke-width': byZoom(10, 1, 14, 2.4, 18, 4), 'circle-pitch-alignment': 'map' } },
    { id: 'focus-stops', type: 'circle', source: 'focus', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': byZoom(6, 1.5, 12, 3.6, 18, 9), 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': byZoom(6, 1, 12, 2, 18, 4), 'circle-pitch-alignment': 'map' } },
    // The 3D layer goes in here, below the labels.
    { id: 'water-name', type: 'symbol', ...omt, 'source-layer': 'water_name', minzoom: 9, layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-max-width': 7 }, paint: { 'text-color': c('waterLabel'), 'text-halo-color': c('halo'), 'text-halo-width': 1 } },
    { id: 'road-name', type: 'symbol', ...omt, 'source-layer': 'transportation_name', minzoom: 14.5, filter: klass('primary', 'secondary', 'tertiary', 'trunk', 'minor'), layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11, 'symbol-spacing': 420 }, paint: { 'text-color': c('label'), 'text-halo-color': c('halo'), 'text-halo-width': 1.4, 'text-opacity': 0.8 } },
    { id: 'station-name', type: 'symbol', source: 'stops', filter: ['==', ['get', 'rail'], 1], minzoom: 12.5, layout: { 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': 11.5, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-max-width': 9, 'text-justify': 'left' }, paint: { 'text-color': c('label'), 'text-halo-color': c('halo'), 'text-halo-width': 1.6 } },
    { id: 'incidents', type: 'symbol', source: 'incidents', minzoom: 8, layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 13, 1], 'icon-allow-overlap': true } },
    { id: 'suburb-name', type: 'symbol', ...omt, 'source-layer': 'place', minzoom: 11.5, maxzoom: 16, filter: klass('suburb', 'neighbourhood', 'village'), layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11.5, 'text-max-width': 7 }, paint: { 'text-color': c('label'), 'text-halo-color': c('halo'), 'text-halo-width': 1.4, 'text-opacity': 0.75 } },
    { id: 'town-name', type: 'symbol', ...omt, 'source-layer': 'place', minzoom: 7.5, maxzoom: 14, filter: klass('town'), layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 13, 14], 'text-max-width': 8 }, paint: { 'text-color': c('label'), 'text-halo-color': c('halo'), 'text-opacity': home, 'text-halo-width': 1.4 } },
    { id: 'city-name', type: 'symbol', ...omt, 'source-layer': 'place', minzoom: 4, maxzoom: 14, filter: both(klass('city'), ['!=', ['get', 'name'], 'Nuevo Laredo']), layout: { 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['<=', ['coalesce', ['get', 'rank'], 10], 5], 13, 10], 12, 20], 'text-max-width': 8, 'symbol-sort-key': ['+', ['coalesce', ['get', 'rank'], 99], ['case', ['==', home, 1], 0, 100]] }, paint: { 'text-color': c('label'), 'text-halo-color': c('halo'), 'text-opacity': home, 'text-halo-width': 1.6 } },
  ];
  const empty = { type: 'FeatureCollection' as const, features: [] };
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      relief: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 11,
        attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles</a>',
      },
      network: { type: 'geojson', data: empty, tolerance: 0.5 },
      roads: { type: 'geojson', data: empty },
      focus: { type: 'geojson', data: empty, tolerance: 0.1 },
      stops: { type: 'geojson', data: empty },
      incidents: { type: 'geojson', data: empty },
      texas: { type: 'geojson', data: empty },
      outside: { type: 'geojson', data: empty },
    },
    layers,
  };
}

/** Close up, streets are drawn in 3D and the painted ones underneath fade away. */
export function roadsOnMap(map: MapLibre, on: boolean) {
  for (const id of ROAD_LAYERS) {
    map.setPaintProperty(id, 'line-opacity-transition', { duration: 400 });
    map.setPaintProperty(id, 'line-opacity', on ? (id === 'rail' ? RAIL_FADE : 1) : 0);
  }
}
const RAIL_FADE = ['interpolate', ['linear'], ['zoom'], 8, 0.3, 13, 1] as unknown as ExpressionSpecification;
const ROAD_LAYERS = ['service', 'minor', 'secondary', 'primary', 'motorway'].flatMap((id) => [`${id}-case`, id]).concat('lanes', 'rail-bed', 'rail', 'ties');

/** Repaints the ground for a sun height. Cheap enough to call whenever the light has visibly moved. */
export function paintGround(map: MapLibre, altitude: number, dry = 0) {
  const c = mixer(altitude, dry);
  const night = moods(altitude).night;
  const near = (a: Key, b: Key) => ['interpolate', ['linear'], ['zoom'], 10, c(a), 14.5, c(b)] as unknown as ExpressionSpecification;
  const set = (id: string, prop: string, v: unknown) => map.setPaintProperty(id, prop as never, v as never);
  set('bg', 'background-color', near('landFar', 'land'));
  set('residential', 'fill-color', near('town', 'city'));
  set('shops', 'fill-color', near('town', 'shops'));
  set('outside', 'fill-color', c('outside'));
  set('industry', 'fill-color', c('industry'));
  set('apron', 'fill-color', c('industry'));
  for (const id of ['grass', 'park']) set(id, 'fill-color', c('park'));
  set('wood', 'fill-color', c('wood'));
  set('sand', 'fill-color', c('sand'));
  for (const id of ['water', 'waterway']) set(id, 'fill-color'.replace('fill', id === 'water' ? 'fill' : 'line'), c('water'));
  for (const id of ['runway', 'taxiway']) set(id, 'line-color', c('runway'));
  for (const id of ['service', 'minor', 'secondary', 'primary', 'motorway']) {
    set(`${id}-case`, 'line-color', c('casing'));
    const big = id === 'primary' || id === 'motorway';
    set(id, 'line-color', big ? near('majorFar', 'major') : near('roadFar', 'road'));
  }
  set('path', 'line-color', c('casing'));
  set('lanes', 'line-color', c('paint'));
  set('rail-bed', 'line-color', c('casing'));
  for (const id of ['rail', 'ties']) set(id, 'line-color', c('rail'));
  set('net-bus', 'line-color', c('network'));
  set('state', 'line-color', c('border'));
  set('hills', 'hillshade-shadow-color', night > 0.5 ? '#02040a' : '#4d4632');
  set('hills', 'hillshade-highlight-color', night > 0.5 ? '#26324d' : '#fffbe8');
  set('hills', 'hillshade-accent-color', night > 0.5 ? '#05080f' : '#5a5138');
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol' || l.id === 'incidents') continue;
    set(l.id, 'text-color', c(l.id === 'water-name' ? 'waterLabel' : 'label'));
    set(l.id, 'text-halo-color', c('halo'));
  }
}
