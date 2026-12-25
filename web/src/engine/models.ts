import type * as THREE from 'three';
import type { Mode } from '../../../shared/types.ts';
import { cabin, cockpit, ROOMS } from './interior.ts';
import { body, GLOW, Kit, trucks, windows, type Coat } from './kit.ts';

const T: Coat = { c: 'tint' };
const WHITE: Coat = { c: '#eceeec' };
const GREY: Coat = { c: '#a9adaf' };
const DARK: Coat = { c: '#23262a' };
const ROOF: Coat = { c: '#d3d5d3' };
const GLASS: Coat = { c: '#10181f', g: GLOW.glass };
/** Windscreens stay dark at night: nobody drives with the light on behind them. */
const SCREEN: Coat = { c: '#10181f', g: GLOW.screen };
const BLACK: Coat = { c: '#101214' };

/** Forty-foot low-floor city bus. The tint is the agency's colour. */
function bus(): Kit {
  const k = new Kit();
  const doors: [number, number][] = [[0.75, 1.95], [6.5, 7.8]];
  body(k, {
    length: 12.2, width: 2.55, y: [0.32, 1.35, 2.45, 3.05], skirt: 0.95,
    front: { len: 0.7, rake: 0.32, taper: 0.1 }, rear: { len: 0.35, rake: 0.08, taper: 0.05 },
    sides: windows(0.5, 11.2, 1.55, 0.14, doors),
    paint: { low: T, wall: WHITE, band: DARK, pillar: DARK, top: T, roof: ROOF, door: GLASS },
    face: { screen: SCREEN, low: T, top: DARK }, back: { screen: DARK, low: T, top: T }, kerbside: true,
  });
  // Destination sign, roof pack and bicycle rack: every Texas city bus has all three.
  k.box(5.72, 5.8, 2.54, 2.86, -0.9, 0.9, BLACK);
  k.box(-4.9, -1.6, 3.0, 3.32, -0.95, 0.95, WHITE);
  k.box(0.4, 2.2, 3.0, 3.24, -0.85, 0.85, GREY);
  for (const z of [-0.8, 0, 0.8]) k.box(6.15, 6.75, 0.72, 0.78, z - 0.03, z + 0.03, GREY);
  k.box(6.7, 6.76, 0.72, 0.78, -0.85, 0.85, GREY);
  for (const x of [3.55, -3.1]) for (const s of [-1, 1]) {
    k.wheel(x, 0.5, s * 1.272, 0.63, 0.014, BLACK, '#0c0d0e');
    k.wheel(x, 0.48, s * 1.15, 0.48, 0.3);
  }
  // Door leaves, sliding upper panes, marker lights, mirrors, wipers, engine grille and rear lamps.
  for (const [a, b] of doors) for (const x of [a, (a + b) / 2, b]) k.box(6.1 - x - 0.035, 6.1 - x + 0.035, 0.4, 2.42, 1.262, 1.285, BLACK);
  for (const s of [-1, 1]) {
    k.box(-5, 5.1, 2.1, 2.125, s * 1.268 - 0.008, s * 1.268 + 0.008, BLACK);
    k.box(-5.6, 5.3, 0.93, 0.965, s * 1.274 - 0.006, s * 1.274 + 0.006, DARK);
    for (const x of [5, 0.6, -5.3]) k.box(x - 0.07, x + 0.07, 0.8, 0.86, s * 1.28 - 0.01, s * 1.28 + 0.01, { c: '#d98a1c', g: GLOW.sign });
    k.bar([5.75, 2.5, s * 1.1], [6.35, 2.35, s * 1.42], 0.025, BLACK, 5);
    k.box(6.3, 6.4, 1.8, 2.35, s * 1.42 - 0.13, s * 1.42 + 0.13, BLACK);
    k.box(-6.14, -6.09, 1.32, 1.5, s * 1.02 - 0.08, s * 1.02 + 0.08, { c: '#8c1414', g: GLOW.tail });
    k.box(-6.08, -6.02, 2.72, 2.8, s * 0.95 - 0.1, s * 0.95 + 0.1, { c: '#8c1414', g: GLOW.tail });
  }
  for (const z of [-0.95, 0.1]) k.bar([6.1, 1.4, z], [6, 1.6, z + 0.7], 0.012, BLACK, 4);
  for (let i = 0; i < 6; i++) k.box(-6.12, -6.08, 0.62 + i * 0.1, 0.67 + i * 0.1, -0.7, 0.7, BLACK);
  k.box(-6.13, -6.09, 0.42, 0.56, -0.16, 0.16, WHITE);
  k.box(6.09, 6.16, 0.36, 0.5, -1.15, 1.15, BLACK);
  return k;
}

/** Overhead wire collector. */
function pantograph(k: Kit, x: number, y: number) {
  for (const z of [-0.35, 0.35]) {
    k.bar([x - 0.8, y, z], [x + 0.5, y + 0.75, z * 0.8], 0.035, DARK, 4);
    k.bar([x + 0.5, y + 0.75, z * 0.8], [x - 0.3, y + 1.5, z * 0.6], 0.03, DARK, 4);
  }
  k.box(x - 0.45, x - 0.15, y + 1.48, y + 1.55, -0.85, 0.85, DARK);
}

/** DART's Kinki Sharyo: two high-floor ends around a low middle section, white with a yellow stripe. */
function dartCar(): Kit {
  const k = new Kit();
  const Y: Coat = { c: '#ffc81f' };
  for (const [x, L, flip] of [[12.6, 13.2, 1], [0, 11.2, 0], [-12.6, 13.2, -1]] as const) {
    const shaped = { len: 1.5, rake: 0.75, taper: 0.22 };
    const plain = { len: 0.2, rake: 0, taper: 0.05 };
    body(k, {
      x, length: L, width: 2.7, y: [flip ? 0.55 : 0.35, 1.75, 2.85, 3.6], skirt: 1.15,
      front: flip === 1 ? shaped : plain, rear: flip === -1 ? shaped : plain,
      sides: windows(flip === 1 ? 1.9 : 0.5, L - (flip === -1 ? 1.9 : 0.5), 1.7, 0.16, flip ? [[4.2, 5.5], [9, 10.3]] : [[4.9, 6.3]]),
      paint: { low: Y, wall: WHITE, band: DARK, pillar: DARK, top: WHITE, roof: GREY, door: { c: '#f3d15c' } },
      face: flip === 1 ? { screen: SCREEN, low: Y, top: DARK } : { screen: DARK, low: DARK, top: DARK },
      back: flip === -1 ? { screen: SCREEN, low: Y, top: DARK } : { screen: DARK, low: DARK, top: DARK },
    });
    k.box(x - 3, x + 2.4, 3.55, 3.85, -0.9, 0.9, GREY);
  }
  k.box(18.55, 18.62, 2.95, 3.2, -0.7, 0.7, BLACK);
  trucks(k, [14.6, 5.9, -5.9, -14.6]);
  pantograph(k, 9.5, 3.6);
  return k;
}

/** Siemens S70 of Houston METRORail: five sections' worth of glass, silver, with a red nose. */
function houstonCar(): Kit {
  const k = new Kit();
  const S: Coat = { c: '#dfe3e6' };
  for (const [x, L, flip] of [[9.4, 10.6, 1], [0, 8, 0], [-9.4, 10.6, -1]] as const) {
    const shaped = { len: 2.2, rake: 1.45, taper: 0.3 };
    const plain = { len: 0.2, rake: 0, taper: 0.05 };
    body(k, {
      x, length: L, width: 2.65, y: [0.32, 1.2, 2.55, 3.55], skirt: 0.75,
      front: flip === 1 ? shaped : plain, rear: flip === -1 ? shaped : plain,
      sides: windows(flip === 1 ? 2.3 : 0.5, L - (flip === -1 ? 2.3 : 0.5), 1.9, 0.14, flip ? [[5.4, 6.7]] : [[1.6, 2.9], [5.1, 6.4]]),
      paint: { low: T, wall: S, band: DARK, pillar: DARK, top: S, roof: GREY, door: GLASS },
      face: flip === 1 ? { screen: SCREEN, low: T, top: DARK } : { screen: DARK, low: DARK, top: DARK },
      back: flip === -1 ? { screen: SCREEN, low: T, top: DARK } : { screen: DARK, low: DARK, top: DARK },
    });
    k.box(x - 3, x + 2.6, 3.5, 3.85, -0.95, 0.95, S);
  }
  k.box(13.35, 13.42, 2.62, 2.85, -0.65, 0.65, BLACK);
  trucks(k, [9.6, 0, -9.6], 0.36);
  pantograph(k, 5.6, 3.55);
  return k;
}

/** Brookville Liberty, the Dallas streetcar that crosses the Trinity on batteries. */
function modernStreetcar(): Kit {
  const k = new Kit();
  for (const [x, L, flip] of [[6.6, 7, 1], [0, 6, 0], [-6.6, 7, -1]] as const) {
    const shaped = { len: 1.7, rake: 1.1, taper: 0.28 };
    const plain = { len: 0.2, rake: 0, taper: 0.05 };
    body(k, {
      x, length: L, width: 2.5, y: [0.32, 1.2, 2.55, 3.6],
      front: flip === 1 ? shaped : plain, rear: flip === -1 ? shaped : plain,
      sides: windows(flip === 1 ? 1.8 : 0.4, L - (flip === -1 ? 1.8 : 0.4), 1.8, 0.14, flip ? [] : [[2.2, 3.7]]),
      paint: { low: { c: '#1f4fa3' }, wall: WHITE, band: DARK, pillar: DARK, top: { c: '#1f4fa3' }, roof: GREY, door: GLASS },
      face: flip === 1 ? { screen: SCREEN, low: { c: '#1f4fa3' }, top: DARK } : { screen: DARK, low: DARK, top: DARK },
      back: flip === -1 ? { screen: SCREEN, low: { c: '#1f4fa3' }, top: DARK } : { screen: DARK, low: DARK, top: DARK },
    });
    k.box(x - 2, x + 1.8, 3.55, 3.95, -0.9, 0.9, GREY);
  }
  trucks(k, [6, -6], 0.34);
  return k;
}

/** McKinney Avenue's restored cars: arched windows, clerestory roof, trolley pole. */
function trolley(): Kit {
  const k = new Kit();
  const G: Coat = { c: '#1f5b3a' };
  const C: Coat = { c: '#ecdca8' };
  body(k, {
    length: 13.4, width: 2.5, y: [0.75, 1.75, 2.75, 3.35], skirt: 1.1,
    front: { len: 1.2, rake: 0, taper: 0.3 }, rear: { len: 1.2, rake: 0, taper: 0.3 },
    sides: windows(1.7, 11.7, 0.85, 0.2, [[0.6, 1.35], [12.05, 12.8]]),
    paint: { low: { c: '#7d2320' }, wall: G, band: C, pillar: C, top: C, roof: { c: '#5d5a52' }, door: G },
    face: { screen: SCREEN, low: G, top: C }, back: { screen: SCREEN, low: G, top: C },
  });
  k.box(-4.6, 4.6, 3.3, 3.75, -0.6, 0.6, C);
  k.box(-4.9, 4.9, 3.73, 3.82, -0.78, 0.78, { c: '#5d5a52' });
  k.bar([-0.5, 3.85, 0], [-6.6, 5.6, 0], 0.035, DARK, 4);
  k.box(6.66, 6.9, 1.9, 2.2, -0.16, 0.16, { c: '#fff6dd', g: GLOW.head });
  trucks(k, [4, -4], 0.4);
  return k;
}

/** Stadler end car: the pointed nose of the GTW and the FLIRT. */
function stadlerCab(): Kit {
  const k = new Kit();
  body(k, {
    length: 20, width: 2.95, y: [0.45, 1.5, 2.65, 3.95], skirt: 0.95,
    front: { len: 3.2, rake: 2.3, taper: 0.3 }, rear: { len: 0.2, rake: 0, taper: 0.04 },
    sides: windows(3.6, 19.6, 1.95, 0.16, [[7, 8.4], [14.4, 15.8]]),
    paint: { low: T, wall: WHITE, band: DARK, pillar: DARK, top: WHITE, roof: GREY, door: T },
    face: { screen: SCREEN, low: T, top: DARK }, back: { screen: DARK, low: DARK, top: DARK },
  });
  k.box(-7, 2.5, 3.9, 4.25, -1.05, 1.05, GREY);
  k.box(7.1, 7.18, 3.05, 3.3, -0.55, 0.55, BLACK);
  trucks(k, [6.4, -8.6]);
  return k;
}

/** Short engine module in the middle of a Stadler diesel train. */
function stadlerPower(): Kit {
  const k = new Kit();
  body(k, {
    length: 6.6, width: 2.95, y: [0.45, 1.5, 2.65, 4.05], skirt: 0.95, sides: [],
    front: { len: 0.2, rake: 0, taper: 0.04 }, rear: { len: 0.2, rake: 0, taper: 0.04 },
    paint: { low: T, wall: WHITE, band: DARK, top: WHITE, roof: GREY },
    face: { screen: DARK, low: DARK, top: DARK }, back: { screen: DARK, low: DARK, top: DARK },
  });
  for (let i = 0; i < 5; i++) k.box(-2.6 + i * 1.1, -1.9 + i * 1.1, 1.4, 2.6, -1.49, 1.49, GREY);
  trucks(k, [0]);
  return k;
}

function stadlerCoach(): Kit {
  const k = new Kit();
  body(k, {
    length: 17, width: 2.95, y: [0.45, 1.5, 2.65, 3.95], skirt: 0.95,
    front: { len: 0.2, rake: 0, taper: 0.04 }, rear: { len: 0.2, rake: 0, taper: 0.04 },
    sides: windows(0.6, 16.4, 1.95, 0.16, [[3.6, 5], [12, 13.4]]),
    paint: { low: T, wall: WHITE, band: DARK, pillar: DARK, top: WHITE, roof: GREY, door: T },
    face: { screen: DARK, low: DARK, top: DARK }, back: { screen: DARK, low: DARK, top: DARK },
  });
  k.box(-5, 5, 3.9, 4.2, -1.05, 1.05, GREY);
  trucks(k, [-7.4]);
  return k;
}

/** Diesel locomotive with a sloped cab. */
function loco(low: Coat, wall: Coat, stripe: Coat, top: Coat): Kit {
  const k = new Kit();
  body(k, {
    length: 20.5, width: 3, y: [0.95, 2.35, 3.2, 4.4], skirt: 1.45,
    front: { len: 2.4, rake: 1.5, taper: 0.2 }, rear: { len: 0.4, rake: 0.1, taper: 0.05 },
    sides: [[2.2, 3.2, 'win']],
    paint: { low, wall, band: stripe, top, roof: GREY },
    face: { screen: SCREEN, low, top }, back: { screen: DARK, low: wall, top },
  });
  for (let i = 0; i < 3; i++) k.box(-7.5 + i * 3.2, -5.2 + i * 3.2, 4.3, 4.65, -0.9, 0.9, DARK);
  k.box(-3, 3, 0.4, 0.95, -1.2, 1.2, DARK);
  trucks(k, [6.4, -6.4], 0.5);
  return k;
}

/** Bombardier BiLevel, with the elongated octagon profile seen across North America. */
function bilevel(): Kit {
  const k = new Kit();
  const B: Coat = { c: '#1c3f7c' };
  body(k, {
    length: 25.6, width: 3, y: [0.45, 1.25, 2.05, 4.85], skirt: 0.8,
    front: { len: 0.4, rake: 0.05, taper: 0.1 }, rear: { len: 0.4, rake: 0.05, taper: 0.1 },
    sides: windows(4.6, 21, 1.9, 0.3, [[6, 7.4], [18.2, 19.6]]),
    paint: { low: WHITE, wall: WHITE, band: WHITE, pillar: WHITE, top: B, roof: GREY, door: { c: '#c9202c' } },
    face: { screen: DARK, low: WHITE, top: WHITE }, back: { screen: DARK, low: WHITE, top: WHITE },
  });
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) k.box(-8.6 + i * 1.95, -7.1 + i * 1.95, 2.75, 3.4, s * 1.485 - 0.02, s * 1.485 + 0.02, GLASS);
  trucks(k, [10.4, -10.4]);
  return k;
}

/** Superliner: sixteen feet of stainless steel with red, white and blue along the middle. */
function superliner(): Kit {
  const k = new Kit();
  const S: Coat = { c: '#c3c8cb' };
  body(k, {
    length: 25.9, width: 3.1, y: [0.5, 1.45, 2.15, 4.9], skirt: 0.95,
    front: { len: 0.25, rake: 0, taper: 0.05 }, rear: { len: 0.25, rake: 0, taper: 0.05 },
    sides: windows(3.5, 22, 2.3, 1, [[12.3, 13.6]]),
    paint: { low: S, wall: S, band: S, pillar: S, top: S, roof: GREY, door: { c: '#8f979c' } },
    face: { screen: DARK, low: S, top: S }, back: { screen: DARK, low: S, top: S },
  });
  for (const s of [-1, 1]) {
    k.box(-12.8, 12.8, 2.35, 2.75, s * 1.53 - 0.02, s * 1.53 + 0.02, { c: '#1d3f7d' });
    k.box(-12.8, 12.8, 2.27, 2.34, s * 1.535 - 0.02, s * 1.535 + 0.02, { c: '#c22a34' });
    for (let i = 0; i < 11; i++) k.box(-11.8 + i * 2.2, -10.4 + i * 2.2, 3.1, 3.85, s * 1.525 - 0.025, s * 1.525 + 0.025, GLASS);
  }
  trucks(k, [10.2, -10.2]);
  return k;
}

function wing(k: Kit, root: number, tip: number, span: number, sweep: number, x: number, y: number, rise: number, thick: number, coat: Coat, tipCoat = coat) {
  for (const s of [-1, 1]) {
    const cut = 0.88;
    const at = (f: number, back: number, up: number): [number, number, number] => {
      const chord = root + (tip - root) * f;
      return [x - sweep * f - back * chord, y + rise * f + (up * thick * (1 - f * 0.7)) / 2, s * span * f];
    };
    for (const [a, b, c] of [[0, cut, coat], [cut, 1, tipCoat]] as const) {
      const mid = at((a + b) / 2, 0.5, 0);
      k.quad(at(a, 0, 0), at(b, 0, 0), at(b, 0.4, 1), at(a, 0.4, 1), mid, c);
      k.quad(at(a, 0.4, 1), at(b, 0.4, 1), at(b, 1, 0), at(a, 1, 0), mid, c);
      k.quad(at(a, 0, 0), at(b, 0, 0), at(b, 0.4, -1), at(a, 0.4, -1), mid, c);
      k.quad(at(a, 0.4, -1), at(b, 0.4, -1), at(b, 1, 0), at(a, 1, 0), mid, c);
    }
  }
}

function fuselage(k: Kit, stations: [number, number, number][], coat: (x: number, angle: number) => Coat, N = 18) {
  for (let i = 0; i < stations.length - 1; i++) {
    const [x0, r0, y0] = stations[i];
    const [x1, r1, y1] = stations[i + 1];
    for (let j = 0; j < N; j++) {
      const a = (j / N) * Math.PI * 2;
      const b = ((j + 1) / N) * Math.PI * 2;
      const p = (x: number, r: number, y: number, t: number): [number, number, number] => [x, y + Math.sin(t) * r, Math.cos(t) * r];
      k.quad(p(x0, r0, y0, a), p(x0, r0, y0, b), p(x1, r1, y1, b), p(x1, r1, y1, a), [(x0 + x1) / 2, (y0 + y1) / 2, 0], coat((x0 + x1) / 2, (a + b) / 2));
    }
  }
}

/** Single-aisle jet. The tint paints the fin and the winglets. */
function airliner(): Kit {
  const k = new Kit();
  const st: [number, number, number][] = [[19.2, 0.15, 3.1], [18.6, 0.75, 3.15], [17.4, 1.35, 3.3], [15.8, 1.8, 3.45], [14, 1.95, 3.5]];
  for (let x = 13.4; x >= -8; x -= 0.6) st.push([x, 1.95, 3.5]);
  st.push([-12, 1.6, 3.8], [-16, 0.9, 4.3], [-19, 0.25, 4.7]);
  fuselage(k, st, (x, a) => {
    const up = Math.sin(a);
    if (x > 16.1 && x < 17.6 && up > 0.35 && up < 0.95) return GLASS;
    if (x < 14 && x > -9 && up > 0.12 && up < 0.45 && Math.round(x / 0.6) % 2 === 0) return GLASS;
    return up < -0.55 ? GREY : WHITE;
  });
  wing(k, 6.2, 1.7, 17, 8.2, 4.4, 2.6, 1.5, 0.75, { c: '#c4c9cc' }, T);
  wing(k, 3.4, 1.3, 6.4, 3.2, -14.4, 4.7, 0.6, 0.3, { c: '#d3d7d9' });
  const fin: [number, number, number][] = [[-12.4, 5.2, 0], [-17.4, 11.4, 0], [-19.6, 11.4, 0], [-18.4, 5, 0]];
  for (const s of [-1, 1]) k.quad(...(fin.map((p, i) => [p[0], p[1], s * (i === 0 || i === 3 ? 0.18 : 0.06)]) as [[number, number, number], [number, number, number], [number, number, number], [number, number, number]]), [-17, 8, -s], T);
  for (const s of [-1, 1]) {
    const eng = (x: number, r: number): [number, number, number] => [x, r, 1.75];
    const kk = new Kit();
    fuselage(kk, [eng(4.6, 0.85), eng(4.1, 1.05), eng(2.2, 1.05), eng(0.6, 0.7)], (x) => (x > 4.2 ? GREY : T), 12);
    k.join(kk, s * 5.7);
    k.box(0.8, 3.4, 2.3, 2.9, s * 5.7 - 0.12, s * 5.7 + 0.12, GREY);
    k.box(-3.9, -3.7, 3.55, 3.75, s * 16.8, s * 17.1, { c: s > 0 ? '#2bff88' : '#ff3030', g: s > 0 ? GLOW.head : GLOW.tail });
  }
  return k;
}

/** The cabin with the wing outside, as seen from a window seat behind it. */
function planeCabin(): Kit {
  const k = cabin(new Kit());
  wing(k, 6.2, 1.7, 17, 8.2, 4.4, 2.6, 1.5, 0.75, { c: '#c4c9cc' }, T);
  return k;
}

/** Business jets and small airliners with engines on the tail. */
function smallJet(): Kit {
  const k = new Kit();
  const st: [number, number, number][] = [[9.6, 0.08, 1.9], [9, 0.45, 1.95], [7.8, 0.85, 2.1], [6.6, 1, 2.2]];
  for (let x = 6; x >= -4; x -= 0.7) st.push([x, 1, 2.2]);
  st.push([-7, 0.6, 2.4], [-9.4, 0.12, 2.7]);
  fuselage(k, st, (x, a) => {
    const up = Math.sin(a);
    if (x > 6.8 && x < 8.4 && up > 0.4) return GLASS;
    if (x < 5.6 && x > -3 && up > 0.1 && up < 0.5 && Math.round(x / 0.7) % 2 === 0) return GLASS;
    return WHITE;
  }, 14);
  wing(k, 3.4, 1.1, 8.6, 3.2, 1.6, 1.5, 0.5, 0.4, { c: '#d3d7d9' });
  wing(k, 1.7, 0.8, 3.2, 1.2, -8.6, 5.4, 0, 0.15, WHITE);
  k.quad([-6.2, 3, 0.1], [-8.4, 5.5, 0.05], [-10.2, 5.5, 0.05], [-9, 2.8, 0.1], [-8, 4, -1], T);
  k.quad([-6.2, 3, -0.1], [-8.4, 5.5, -0.05], [-10.2, 5.5, -0.05], [-9, 2.8, -0.1], [-8, 4, 1], T);
  for (const s of [-1, 1]) k.box(-6.6, -3.8, 2.5, 3.3, s * 1.55 - 0.4, s * 1.55 + 0.4, GREY);
  return k;
}

/** High-wing single, the kind that fills Texas skies on a Saturday. */
function propeller(): Kit {
  const k = new Kit();
  fuselage(k, [[2.4, 0.2, 1.3], [2.2, 0.5, 1.3], [1, 0.62, 1.4], [0.2, 0.75, 1.55], [-1.4, 0.65, 1.55], [-3, 0.32, 1.6], [-5, 0.1, 1.75]], (x, a) => (x < 1 && x > -1.5 && Math.sin(a) > 0.15 && Math.sin(a) < 0.95 ? GLASS : Math.sin(a) < -0.1 ? T : WHITE), 10);
  wing(k, 1.6, 1.1, 5.5, 0.2, 0.7, 2.3, 0.15, 0.2, WHITE);
  wing(k, 0.9, 0.6, 1.7, 0.2, -4.2, 1.75, 0, 0.08, WHITE);
  k.quad([-4, 1.8, 0.03], [-4.9, 3, 0.03], [-5.4, 3, 0.03], [-5.1, 1.7, 0.03], [-5, 2, -1], T);
  k.quad([-4, 1.8, -0.03], [-4.9, 3, -0.03], [-5.4, 3, -0.03], [-5.1, 1.7, -0.03], [-5, 2, 1], T);
  k.box(2.42, 2.5, 0.4, 2.2, -0.08, 0.08, DARK);
  for (const z of [-1.1, 1.1]) k.wheel(-0.1, 0.25, z, 0.25, 0.14);
  k.wheel(1.9, 0.22, 0, 0.22, 0.12);
  return k;
}

function helicopter(): Kit {
  const k = new Kit();
  fuselage(k, [[2.9, 0.1, 1.4], [2.4, 0.7, 1.5], [1.2, 1.05, 1.7], [-0.8, 1, 1.75], [-2, 0.4, 2], [-6.4, 0.14, 2.3]], (x, a) => (x > 0.6 && Math.sin(a) > -0.2 ? GLASS : T), 12);
  k.box(-0.3, 0.3, 2.6, 3.15, -0.3, 0.3, DARK);
  k.box(-5.2, 5.2, 3.15, 3.2, -0.14, 0.14, DARK);
  k.box(-0.14, 0.14, 3.15, 3.2, -5.2, 5.2, DARK);
  k.box(-6.8, -6.1, 1.9, 3.3, -0.04, 0.04, T);
  for (const z of [-1, 1]) {
    k.box(-1.6, 1.9, 0.1, 0.18, z - 0.05, z + 0.05, DARK);
    for (const x of [-0.8, 0.9]) k.bar([x, 0.15, z], [x, 1, z * 0.6], 0.04, DARK, 4);
  }
  return k;
}

export function car(): Kit {
  const k = new Kit();
  body(k, {
    length: 4.7, width: 1.85, y: [0.28, 0.92, 1.36, 1.46], front: { len: 1.9, rake: 1.75, taper: 0.12 }, rear: { len: 1.2, rake: 0.95, taper: 0.1 },
    sides: [[1.2, 2.45, 'win'], [2.52, 3.9, 'win']], paint: { low: T, wall: T, band: T, pillar: T, top: T, roof: T },
    face: { screen: SCREEN, low: T, top: T }, back: { screen: SCREEN, low: T, top: T },
  });
  for (const x of [1.45, -1.4]) for (const z of [-0.82, 0.82]) k.wheel(x, 0.33, z, 0.33, 0.22);
  return k;
}

/** Crew cab pickup. This is Texas. */
export function pickup(): Kit {
  const k = new Kit();
  body(k, {
    x: 0.35, length: 3.2, width: 2, y: [0.5, 1.25, 1.82, 1.95], front: { len: 0.8, rake: 0.7, taper: 0.06 }, rear: { len: 0.4, rake: 0.2, taper: 0.05 },
    sides: [[0.6, 1.6, 'win'], [1.68, 2.8, 'win']], paint: { low: T, wall: T, band: T, pillar: T, top: T, roof: T },
    face: { screen: SCREEN, low: T, top: T }, back: { screen: SCREEN, low: T, top: T },
  });
  k.box(1.6, 2.95, 0.5, 1.22, -0.97, 0.97, T);
  k.box(-2.95, -1.2, 0.5, 0.75, -0.97, 0.97, T);
  for (const z of [-0.93, 0.93]) k.box(-2.95, -1.2, 0.7, 1.24, z - 0.05, z + 0.05, T);
  k.box(-2.98, -2.9, 0.6, 1.24, -0.97, 0.97, T);
  for (const z of [-0.75, 0.75]) {
    k.box(2.93, 2.98, 0.86, 1.08, z - 0.18, z + 0.18, { c: '#fff6dd', g: GLOW.head });
    k.box(-3.02, -2.97, 0.86, 1.12, z - 0.12, z + 0.12, { c: '#8c1414', g: GLOW.tail });
  }
  for (const x of [1.95, -1.95]) for (const z of [-0.88, 0.88]) k.wheel(x, 0.41, z, 0.41, 0.26);
  return k;
}

function semi(): Kit {
  const k = new Kit();
  body(k, {
    x: 8.2, length: 4.4, width: 2.45, y: [0.6, 1.9, 2.75, 3.6], front: { len: 1.4, rake: 1.1, taper: 0.12 }, sides: [[1.2, 2.2, 'win']],
    paint: { low: T, wall: T, band: T, top: T, roof: T }, face: { screen: SCREEN, low: T, top: T }, back: { screen: DARK, low: DARK, top: T },
  });
  k.box(-9.6, 5.6, 1.15, 4.05, -1.28, 1.28, WHITE);
  for (const s of [-1, 1]) k.box(-9.66, -9.6, 1.2, 1.4, s * 1.05 - 0.15, s * 1.05 + 0.15, { c: '#8c1414', g: GLOW.tail });
  for (const x of [9.2, 5.4, 4.1, -7.2, -8.5]) for (const z of [-1.08, 1.08]) k.wheel(x, 0.52, z, 0.52, 0.34);
  return k;
}

export const MODELS = {
  bus, dartCar, houstonCar, modernStreetcar, trolley, stadlerCab, stadlerPower, stadlerCoach, bilevel, superliner,
  treLoco: () => loco({ c: '#1c3f7c' }, WHITE, { c: '#c9202c' }, WHITE),
  amtrakLoco: () => loco({ c: '#16335f' }, { c: '#c9ced1' }, { c: '#1d4b8f' }, { c: '#16335f' }),
  dartCarRear: () => dartCar().trailing(),
  stadlerCabRear: () => stadlerCab().trailing(),
  airliner, smallJet, propeller, helicopter, car, pickup, semi,
  ...ROOMS, planeCabin, planeCockpit: cockpit,
};
export type ModelName = keyof typeof MODELS;
const cache = new Map<ModelName, THREE.BufferGeometry>();
export function modelGeometry(name: ModelName): THREE.BufferGeometry {
  let g = cache.get(name);
  if (!g) cache.set(name, (g = MODELS[name]().build()));
  return g;
}

export interface Unit {
  model: ModelName;
  length: number;
  /** Driven backwards, for the cab at the far end. */
  flip?: boolean;
}

/** A place to sit: which car, the inside of it, and where the eyes are in that car's own axes. */
export interface Seat {
  unit: number;
  room: ModelName;
  /** Middle of the room along the car, for cars drawn as one model with several sections. */
  at: number;
  eye: [number, number, number];
}

/** Where the lit destination sign is on the front car: distance ahead of its middle, height, width and height of the panel, and how far it leans back per metre. */
export type Panel = [x: number, y: number, w: number, h: number, lean: number];
export const DESTINATION: Partial<Record<ModelName, Panel>> = {
  bus: [5.861, 2.7, 1.72, 0.27, 0.188], dartCar: [18.678, 3.075, 1.34, 0.21, 0.405], houstonCar: [13.768, 2.735, 1.24, 0.2, 0.617], stadlerCab: [8.445, 3.175, 1.04, 0.21, 0.939],
};

export interface Consist {
  units: Unit[];
  /** The driver's place and a window seat on the right. */
  cab: Seat;
  seat: Seat;
  tint: string;
  length: number;
  /** What rolls on this line, for the detail panel. */
  about: { name: string; facts: [string, string][]; note?: string };
}

/** Where the headlights are, for everything that lights the road ahead: metres in front of the model's middle. */
export const BEAM: Partial<Record<ModelName, number>> = {
  bus: 6.1, car: 2.3, pickup: 2.9, semi: 10.2, dartCar: 19.2, houstonCar: 14.6, modernStreetcar: 10, trolley: 6.8, stadlerCab: 9.9, treLoco: 10.2, amtrakLoco: 10.2,
  busRoom: 6.1, dartRoom: 6.6, houstonRoom: 5.2, tramRoom: 3.4, trolleyRoom: 6.8, stadlerRoom: 9.9, locoRoom: 10.2,
};

const u = (model: ModelName, length: number, flip = false): Unit => ({ model, length, flip });
const place = (room: ModelName, eye: Seat['eye'], unit = 0, at = 0): Seat => ({ unit, room, at, eye });
const consist = (units: Unit[], [cab, seat]: [Seat, Seat], tint: string, name: string, facts: [string, string][], note?: string): Consist => ({ units, cab, seat, tint, length: units.reduce((s, x) => s + x.length, 0), about: { name, facts, note } });

const BUS_TINT: Record<string, string> = {
  capmetro: '#1c63b7', via: '#c5282f', dart: '#f2c21c', metro: '#c8202f', trinity: '#2f8f5b', sunmetro: '#e2711d', laredo: '#2558a8', lubbock: '#a3202c',
  galveston: '#1a8f9c', mcallen: '#5b3f98', fortbend: '#1f5fa8', ezrider: '#d9792b', concho: '#5c7f3a', longview: '#2a6f4e', tline: '#34548f', star: '#7c3aa0',
};

/** The rolling stock that usually works a line. Feeds do not name the exact vehicle. */
export function consistFor(agency: string, short: string, mode: Mode): Consist {
  if (mode === 'amtrak') {
    const heartland = /heartland/i.test(short);
    const coaches = heartland ? 3 : 7;
    return consist([u('amtrakLoco', 21), ...Array.from({ length: coaches }, () => u('superliner', 26.4))], [place('locoRoom', [7.75, 3.12, -0.75]), place('superlinerRoom', [2.55, 3.62, 1.02], 2)], '#1d4b8f', 'Amtrak Superliner train', [['Coach height', '16 ft 2 in'], ['Coach length', '85 ft'], ['Top speed', '100 mph'], ['Decks', 'Two']], 'Two-deck cars built for long distances in the West.');
  }
  if (mode === 'lightrail' && agency === 'metro') return consist([u('houstonCar', 29.6)], [place('houstonRoom', [3, 1.98, -0.25], 0, 9.4), place('houstonRoom', [-3.4, 1.86, 0.84], 0, 9.4)], short === '700' ? '#d5202b' : short === '800' ? '#3e7e00' : '#5a2a91', 'METRORail light rail', [['Built by', 'Siemens, CAF'], ['Length', '96 ft'], ['Power', '750 V overhead'], ['Opened', '2004']], 'The Red Line runs in the street through downtown and the Medical Center.');
  if (mode === 'lightrail') return consist([u('dartCar', 38.8), u('dartCarRear', 38.8, true)], [place('dartRoom', [4.6, 2.4, -0.3], 0, 12.6), place('dartRoom', [0.35, 2.3, 0.86], 0, 12.6)], '#ffc81f', 'DART light rail, two cars', [['Built by', 'Kinki Sharyo'], ['Length', '124 ft a car'], ['Top speed', '65 mph'], ['Opened', '1996']], 'High-floor cars from the nineties, lengthened with a low middle section.');
  if (mode === 'streetcar' && /620|dallas/i.test(short)) return consist([u('modernStreetcar', 20.4)], [place('tramRoom', [1.3, 1.98, -0.25], 0, 6.6), place('tramRoom', [-1.7, 1.86, 0.78], 0, 6.6)], '#1f4fa3', 'Dallas Streetcar', [['Built by', 'Brookville'], ['Length', '66 ft'], ['Power', 'Wire and battery'], ['Opened', '2015']], 'Drops its pantograph and crosses the Houston Street Viaduct on battery power.');
  if (mode === 'streetcar') return consist([u('trolley', 13.4)], [place('trolleyRoom', [5.2, 2.5, -0.2]), place('trolleyRoom', [0.1, 2.28, 0.78])], '#1f5b3a', 'McKinney Avenue trolley', [['Fare', 'Free'], ['Oldest car', '1909'], ['Power', '600 V overhead'], ['Line opened', '1989']], 'Restored antique streetcars. Each car looks different.');
  if (mode === 'commuter' && agency === 'capmetro') return consist([u('stadlerCab', 20), u('stadlerPower', 6.6), u('stadlerCabRear', 20, true)], [place('stadlerRoom', [6.9, 2.15, -0.3]), place('stadlerRoom', [-1.3, 2.08, 0.98])], '#c8202f', 'CapMetro Rail', [['Built by', 'Stadler, GTW 2/6'], ['Power', 'Diesel-electric'], ['Line', '32 miles'], ['Opened', '2010']], 'The engine sits in the short module in the middle.');
  if (mode === 'commuter' && /tre/i.test(short) && !/tex/i.test(short)) return consist([u('treLoco', 20.9), u('bilevel', 26), u('bilevel', 26), u('bilevel', 26)], [place('locoRoom', [7.75, 3.12, -0.75]), place('bilevelRoom', [2.6, 3.32, 1], 2)], '#1c3f7c', 'Trinity Railway Express', [['Coaches', 'Bombardier BiLevel'], ['Power', 'Diesel'], ['Links', 'Dallas and Fort Worth'], ['Opened', '1996']], 'Runs push-pull: the engine stays at the same end both ways.');
  if (mode === 'commuter') {
    const silver = !/tex/i.test(short);
    return consist([u('stadlerCab', 20), u('stadlerCoach', 17), u('stadlerPower', 6.6), u('stadlerCoach', 17), u('stadlerCabRear', 20, true)], [place('stadlerRoom', [6.9, 2.15, -0.3]), place('stadlerRoom', [-1.3, 2.08, 0.98])], silver ? '#9aa4ad' : '#1d5fae', silver ? 'DART Silver Line' : 'TEXRail', [['Built by', 'Stadler, FLIRT'], ['Power', 'Diesel-electric'], ['Links', silver ? 'Plano and DFW Airport' : 'Fort Worth and DFW Airport'], ['Opened', silver ? '2025' : '2019']]);
  }
  return consist([u('bus', 12.2)], [place('busRoom', [4.45, 1.86, -0.62]), place('busRoom', [1.22, 1.62, 0.66])], BUS_TINT[agency] ?? '#2f46b8', 'City bus', [['Length', '40 ft'], ['Bike rack', 'On the front']], 'Drawn as a standard 40-foot bus.');
}

/** Seats on a plane. Smaller jets borrow the airliner's cabin at their own size. */
export const PLANE_CAB = place('planeCockpit', [16.25, 4.2, -0.42]);
export const PLANE_SEAT = place('planeCabin', [-3.72, 4.04, 1.44]);

const AIRLINE: Record<string, string> = {
  SWA: '#304cb2', AAL: '#b61f2e', ENY: '#b61f2e', PSA: '#b61f2e', UAL: '#1b4f9c', SKW: '#1b4f9c', DAL: '#a6192e', NKS: '#ffe600', FFT: '#1f7a3d', ASA: '#0f3b5f', JBU: '#1d3c8f',
  FDX: '#4d148c', UPS: '#5b3a1e', VOI: '#a1c935', AMX: '#0b2343', VIV: '#1e9b48', BAW: '#1f3f7a', DLH: '#0a1d3f', KLM: '#1aa3dd', UAE: '#c8102e', QTR: '#5c0632', SCX: '#f58220', JSX: '#c8102e',
};
const HELI = /^(H\d|EC\d|R22|R44|R66|B06|B07|B4\d\d|AS\d|A109|A139|S76|UH|MD5|MD6|G2CA)/;
const PROP = /^(C1\d\d|C20\d|C21\d|C82|PA|P28|P32|BE3|BE5|BE7|SR2|SR3|M20|DA4|DA2|RV|AA5|C72|C77|P46|AC|TB|GLAS|CH7|LEG2|NAV|T6|TEX2|E300|SLG|BL8|VTOL|C42|C31|C33|C34|C41)/;
const JET = /^(C5\d|C6\d|C25|C68|C7\d0|CL|CRJ|E13|E14|E135|E145|E50|E55|E54|F2TH|F900|FA|G\d|GL|GA|H25|HDJT|LJ|PC24|BE40|EA50|GALX|J328|PRM|SF50|B350|BE20|BE9|B190|BE30|TBM|PC12|C208|SW4|AT\d|DH8|MU2|P180|T38|F16|F35|HAWK)/;

export function planeModel(type: string, call: string): { model: ModelName; tint: string; span: number } {
  const tint = AIRLINE[call.slice(0, 3)] ?? '#4a6076';
  if (HELI.test(type)) return { model: 'helicopter', tint: '#b5302a', span: 11 };
  if (PROP.test(type)) return { model: 'propeller', tint: '#b5302a', span: 11 };
  if (JET.test(type)) return { model: 'smallJet', tint, span: 18 };
  return { model: 'airliner', tint, span: 36 };
}

/** Wide-bodies and jumbos, scaled up from the single-aisle model. */
export function planeScale(type: string): number {
  if (/^A38|^B74/.test(type)) return 1.9;
  if (/^(A33|A34|A35|B77|B78|B76|MD11|A30|C17|C5M|B52)/.test(type)) return 1.65;
  if (/^(E17|E19|E75|CRJ9|CRJX|A22|BCS|E29)/.test(type)) return 0.85;
  return 1;
}
