import * as THREE from 'three';
import { CYCLE } from '../../../shared/roads.ts';
import { moods, type Sun } from './sun.ts';

/** Uniforms shared by every material in the 3D layer, so the whole scene agrees about the weather. */
export const shared = {
  uNight: { value: 0 },
  uTime: { value: 0 },
  uZenith: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color() },
  uHaze: { value: 1 / 11000 },
  /** Metres the scene origin has moved, so ripples stay put while the camera travels. */
  uShift: { value: new THREE.Vector2() },
  /** The vehicle being followed, and the radius to clear around the view of it. Zero is off. */
  uRider: { value: new THREE.Vector4() },
  /** Seconds into the cycle of the traffic lights. */
  uClock: { value: 0 },
};

const c = (h: string) => new THREE.Color(h);
const SKY = {
  zenith: [c('#3f7fc4'), c('#34437c'), c('#03060f')],
  horizon: [c('#cfe0e8'), c('#dba394'), c('#141d33')],
  sun: [c('#fff1d8'), c('#ffa066'), c('#7f9ae0')],
  sky: [c('#bdd8f2'), c('#93a0cf'), c('#2c3d69')],
  ground: [c('#a89c78'), c('#6d5a5c'), c('#10141f')],
};
const mix = (out: THREE.Color, set: THREE.Color[], m: { day: number; dusk: number; night: number }) =>
  out.setRGB(0, 0, 0).add(set[0].clone().multiplyScalar(m.day)).add(set[1].clone().multiplyScalar(m.dusk)).add(set[2].clone().multiplyScalar(m.night));

export class Lights {
  readonly sun = new THREE.DirectionalLight();
  readonly hemi = new THREE.HemisphereLight();
  /** Unit vector towards the light that casts shadows: the sun, or the moon after dark. */
  readonly dir = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    scene.add(this.sun, this.sun.target, this.hemi);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
  }

  set(s: Sun) {
    const m = moods(s.altitude);
    mix(shared.uZenith.value, SKY.zenith, m);
    mix(shared.uHorizon.value, SKY.horizon, m);
    mix(shared.uSunColor.value, SKY.sun, m);
    mix(this.hemi.color, SKY.sky, m);
    mix(this.hemi.groundColor, SKY.ground, m);
    shared.uNight.value = Math.min(1, m.night + m.dusk * 0.45);
    this.hemi.intensity = 2.1 * m.day + 1.9 * m.dusk + 2.3 * m.night;
    this.sun.color.copy(shared.uSunColor.value);
    this.sun.intensity = 3.4 * m.day + 2.6 * m.dusk + 0.9 * m.night;
    const up = s.altitude > -0.03;
    const alt = up ? Math.max(0.09, s.altitude) : 0.85;
    const az = up ? s.azimuth : 2.4;
    this.dir.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
    shared.uSunDir.value.set(Math.sin(s.azimuth) * Math.cos(s.altitude), Math.sin(s.altitude), -Math.cos(s.azimuth) * Math.cos(s.altitude));
  }
}

const HAZE = /* glsl */ `
uniform float uHaze; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uNight; uniform float uTime; uniform vec4 uRider; uniform float uClock;
float hazeAt(float d){ float x = d * uHaze; return 1.0 - exp(-x * x * 1.6); }
vec3 skyColor(vec3 d){
  float h = clamp(d.y, 0.0, 1.0);
  vec3 s = mix(uHorizon, uZenith, 1.0 - exp(-h * 4.2));
  float a = max(dot(d, uSunDir), 0.0);
  return s + uSunColor * (pow(a, 6.0) * 0.16 + pow(a, 60.0) * 0.25) * smoothstep(-0.18, 0.02, uSunDir.y);
}
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

/**
 * Lambert with four additions: haze that matches the sky, glass that mirrors it, lamps that come on after
 * dark, and paint that can be set per instance. `facade` draws windows from wall coordinates instead.
 */
export function material(kind: 'model' | 'facade' | 'plant' | 'monument', extra: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...extra });
  // Monuments are models with floodlights at their feet.
  const flood = kind === 'monument';
  const key = kind;
  if (kind === 'monument') kind = 'model';
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vW;
        ${kind === 'facade' ? 'attribute vec4 facade; varying vec4 vF;' : ''}
        ${kind === 'model' ? 'attribute vec2 aux; attribute vec3 tint; varying float vGlow; varying float vX; varying float vPhase;' : ''}
        ${kind === 'plant' ? 'uniform float uTime;' : ''}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        vColor.rgb = pow(vColor.rgb, vec3(2.2));
        ${kind === 'facade' ? 'vF = facade;' : ''}
        ${kind === 'model' ? 'vGlow = aux.x; vX = position.x; vPhase = tint.x; vColor.rgb = mix(vColor.rgb, pow(tint, vec3(2.2)), aux.y);' : ''}`)
      .replace('#include <project_vertex>', `
        ${kind === 'plant' ? 'transformed.xz += sin(uTime * 1.3 + instanceMatrix[3].xz * 0.3) * 0.05 * max(0.0, position.y - 2.0) * 0.4;' : ''}
        #include <project_vertex>
        vec4 wp0 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp0 = instanceMatrix * wp0;
        #endif
        vW = (modelMatrix * wp0).xyz;`);
    if (kind !== 'model')
      s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uRider.w > 0.0) {
          // Walls and trees between the camera and the vehicle dissolve, so a ride never loses sight of it.
          vec3 span = uRider.xyz - cameraPosition;
          float along = dot(vW - cameraPosition, span) / dot(span, span);
          float off = distance(vW, cameraPosition + span * along);
          float keep = max(smoothstep(0.5, 1.0, off / uRider.w), smoothstep(0.86, 0.98, along));
          if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= keep) discard;
        }`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        ${HAZE}
        varying vec3 vW;
        ${kind === 'facade' ? 'varying vec4 vF;' : ''}
        ${kind === 'model' ? 'varying float vGlow; varying float vX; varying float vPhase;' : ''}`)
      // Normals are given per face and always point outwards, whichever way the triangle winds.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <emissivemap_fragment>', kind === 'facade' ? FACADE : kind === 'model' ? MODEL + (flood ? 'totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.66) * uNight * mix(0.75, 0.42, clamp(vW.y / 90.0, 0.0, 1.0)) * step(vGlow, 0.5);' : '') : '')
      .replace('#include <fog_fragment>', `
        vec3 toFrag = vW - cameraPosition;
        float dist = length(toFrag);
        vec3 hz = skyColor(normalize(vec3(toFrag.x, max(0.02, toFrag.y), toFrag.z)));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, sRGBTransferOETF(vec4(hz, 1.0)).rgb, hazeAt(dist));`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

const REFLECT = /* glsl */ `
  vec3 eye = normalize(vW - cameraPosition);
  vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  vec3 rd = reflect(eye, wn);
  float fres = 0.16 + 0.84 * pow(1.0 - clamp(abs(dot(eye, wn)), 0.0, 1.0), 4.0);
  vec3 mirror = skyColor(vec3(rd.x, abs(rd.y), rd.z));
`;

const MODEL = /* glsl */ `
  if (vGlow > 0.5) {
    ${REFLECT}
    if (vGlow < 1.5) {
      totalEmissiveRadiance += mirror * fres * 0.75;
      totalEmissiveRadiance += vec3(1.0, 0.86, 0.62) * 0.55 * uNight * (0.82 + 0.18 * sin(vX * 2.1));
    } else if (vGlow < 2.5) totalEmissiveRadiance += vec3(1.0, 0.95, 0.82) * (0.5 + 2.4 * uNight);
    else if (vGlow < 3.5) totalEmissiveRadiance += vec3(1.0, 0.05, 0.03) * (0.25 + 1.1 * uNight);
    else if (vGlow < 4.5) totalEmissiveRadiance += vec3(1.0, 0.55, 0.08) * (0.7 + 0.6 * uNight);
    else if (vGlow > 8.5) totalEmissiveRadiance += diffuseColor.rgb * (0.8 + 1.4 * uNight);
    // Cabin lights are on after dark. By day light comes in through the glass.
    else if (vGlow > 7.5) totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.2), vec3(0.5, 0.45, 0.36), uNight);
    else {
      // Traffic light: green, yellow, red. The dark lenses stay nearly black.
      float s = mod(uClock + vPhase, ${CYCLE.toFixed(1)});
      float state = s < 26.0 ? 0.0 : s < 30.0 ? 1.0 : 2.0;
      totalEmissiveRadiance += diffuseColor.rgb * (abs(vGlow - 5.0 - state) < 0.5 ? 1.6 + 1.2 * uNight : 0.0);
      diffuseColor.rgb *= 0.12;
    }
  }
`;

const FACADE = /* glsl */ `
  float H = abs(vF.z);
  if (H > 0.0) {
    ${REFLECT}
    bool house = vF.z < 0.0;
    float seed = vF.w;
    float tower = step(45.0, H);
    vec2 cell = house ? vec2(3.6 + seed, 3.0) : vec2(mix(3.4 + seed * 1.6, 1.8 + seed, tower), mix(3.7, 4.0, tower));
    vec2 g = vF.xy / cell;
    vec2 f = fract(g);
    vec2 id = floor(g);
    vec2 w = max(fwidth(g), vec2(1e-4));
    vec2 lo = house ? vec2(0.33, 0.32) : mix(vec2(0.2 + seed * 0.1, 0.28), vec2(0.06, 0.16), tower);
    vec2 hi = house ? vec2(0.67, 0.76) : mix(vec2(0.8 - seed * 0.1, 0.82), vec2(0.94, 0.95), tower);
    bool shop = !house && H > 9.0 && H < 45.0 && vF.y < 4.0 && seed > 0.35;
    if (shop) { lo = vec2(0.07, 0.1); hi = vec2(0.93, 0.8); }
    vec2 e = smoothstep(lo - w, lo + w, f) * (1.0 - smoothstep(hi - w, hi + w, f));
    float cover = (hi.x - lo.x) * (hi.y - lo.y);
    // Far away, windows melt into an even tone instead of flickering.
    float far = smoothstep(0.35, 0.9, max(w.x, w.y));
    float glass = mix(e.x * e.y, cover, far);
    if (vF.y > H - 0.7) glass *= 1.0 - far * 0.5;
    if (house && hash21(id + seed * 91.0) < 0.3) glass *= far;
    diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 5.0, vF.y));
    if (H < 45.0 && !house) diffuseColor.rgb *= 1.0 - 0.08 * (1.0 - smoothstep(0.0, 0.05 + w.y, f.y)) * (1.0 - far);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.035, 0.05, 0.065), diffuseColor.rgb * 0.35, 0.3 * tower), glass);
    totalEmissiveRadiance += mirror * fres * glass * mix(0.55, 0.95, tower) * (1.0 - 0.5 * uNight);
    float r = hash21(id + floor(seed * 977.0));
    float share = (house ? 0.4 : mix(0.2, 0.27, tower)) * (0.35 + 1.3 * fract(seed * 57.0));
    // Offices empty floor by floor.
    if (!house && hash21(vec2(id.y, floor(seed * 331.0))) < 0.35) share *= 0.25;
    if (shop) share = 0.75;
    float on = mix(step(1.0 - share, r), share, far) * smoothstep(0.15, 0.75, uNight);
    vec3 lamp = mix(vec3(1.0, 0.66, 0.32), vec3(0.95, 0.9, 0.78), fract(r * 7.3) * (house ? 0.3 : 0.9));
    totalEmissiveRadiance += lamp * on * glass * (0.3 + 0.6 * fract(r * 13.7)) * mix(1.0, 0.75, far);
  }
`;

/** Draws sky above the horizon and haze over the flat map below it, in one full-screen triangle. */
export function skyPass(): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { ...shared, uInverse: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uGap: { value: 0.01 } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `varying vec2 vP; uniform mat4 uInverse; uniform vec3 uEye; uniform float uGap; ${HAZE}
      void main(){
        vec4 q = uInverse * vec4(vP, 0.5, 1.0);
        vec3 d = normalize(q.xyz / q.w - uEye);
        vec3 col; float a = 1.0;
        if (d.y >= 0.0) {
          col = skyColor(d);
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * smoothstep(0.99985, 0.99993, s) * 3.0;
          vec2 sg = vec2(atan(d.x, d.z) * 90.0, d.y * 110.0);
          float star = hash21(floor(sg));
          float pt = smoothstep(0.28, 0.0, length(fract(sg) - 0.5)) * step(0.972, star);
          col += vec3(0.85, 0.9, 1.0) * pt * smoothstep(0.7, 1.0, uNight) * smoothstep(0.02, 0.25, d.y) * (0.4 + 0.6 * fract(star * 91.0));
        } else {
          // MapLibre stops drawing ground at 85% of the way to the horizon.
          a = max(hazeAt(uEye.y / max(1e-5, -d.y)), smoothstep(-uGap * 1.7, -uGap * 1.05, d.y));
          col = skyColor(normalize(vec3(d.x, 0.02, d.z)));
        }
        gl_FragColor = vec4(sRGBTransferOETF(vec4(col, 1.0)).rgb, a);
      }`,
    // Counts as opaque so it is drawn before the buildings, yet still mixes with the map beneath.
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

export function waterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uBase: { value: new THREE.Color('#123a4c') } },
    vertexShader: 'varying vec3 vW; void main(){ vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
    fragmentShader: `varying vec3 vW; uniform vec3 uBase; uniform vec2 uShift; ${HAZE}
      float wave(vec2 p){ return sin(p.x) * sin(p.y); }
      void main(){
        vec3 eye = vW - cameraPosition; float dist = length(eye); eye /= dist;
        vec2 p = vW.xz + uShift;
        float t = uTime;
        float fade = 1.0 / (1.0 + dist * 0.0022);
        vec2 n = vec2(wave(p * 0.31 + t * 0.7) + wave(p.yx * 0.83 - t * 1.1) * 0.6, wave(p.yx * 0.27 - t * 0.6) + wave(p * 0.71 + t * 1.3) * 0.6);
        n += vec2(wave(p * 2.3 + t * 2.0), wave(p.yx * 2.1 - t * 2.2)) * 0.35;
        vec3 N = normalize(vec3(n.x * 0.05 * fade, 1.0, n.y * 0.05 * fade));
        vec3 r = reflect(eye, N); r.y = abs(r.y);
        float fr = 0.04 + 0.96 * pow(1.0 - max(dot(-eye, N), 0.0), 5.0);
        vec3 deep = uBase * mix(1.0, 0.16, uNight);
        vec3 col = mix(deep, skyColor(r), clamp(fr + 0.08, 0.0, 0.9));
        col += uSunColor * pow(max(dot(r, uSunDir), 0.0), 380.0) * 2.6 * smoothstep(-0.02, 0.04, uSunDir.y);
        col = mix(col, skyColor(normalize(vec3(eye.x, 0.02, eye.z))), hazeAt(dist));
        gl_FragColor = vec4(sRGBTransferOETF(vec4(col, 1.0)).rgb, 1.0);
      }`,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

const NOISE = /* glsl */ `
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
float seg2(vec2 p, vec2 a, vec2 b){ vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
float head(vec2 p, vec2 at, vec2 dir){ p -= at; float y = dot(p, dir); float x = abs(dot(p, vec2(-dir.y, dir.x))); return max(x * 0.8 + y * 0.6 - 0.42, -y); }
`;

/** Everything underfoot: asphalt, concrete, paint, pavement, ballast. One shader, told apart by the material number of each strip. */
const GROUND = /* glsl */ `
  float u = vD.x, v = vD.y, k = floor(vD.z + 0.5), hw = vD.w;
  vec2 wp = vW.xz + uShift;
  float dist0 = distance(vW, cameraPosition);
  float close = 1.0 - smoothstep(25.0, 90.0, dist0);
  float big = vn(wp * 0.06), mid = vn(wp * 0.7), grain = mix(0.5, hash21(floor(wp * 28.0)), close * 0.8);
  float a = 1.0;
  vec3 g = vec3(0.1);
  if (k == 1.0) {
    g = vec3(0.112, 0.112, 0.115) * (0.8 + 0.3 * big + 0.12 * mid) * (0.86 + 0.28 * grain);
    if (hw < 30.0) {
      // Tyres polish two bands in every lane, and oil darkens the strip between them.
      float lane = abs(fract((u + hw) / 3.5) - 0.5);
      g *= 1.0 + 0.1 * smoothstep(0.1, 0.22, lane) * (1.0 - smoothstep(0.3, 0.42, lane));
      vec2 patch_ = vec2(floor((v + hw * 37.0) / 9.0), floor((u + hw) / 2.6));
      g *= 1.0 - 0.22 * step(hash21(patch_ + floor(hw * 91.0)), 0.05);
    }
    // Hairline cracks, sealed with tar where the road is old.
    float crack = abs(vn(wp * 1.1 + vn(wp * 4.0) * 0.6) - 0.5);
    g *= 1.0 - 0.3 * close * (1.0 - smoothstep(0.004, 0.02, crack)) * smoothstep(0.62, 0.72, vn(wp * 0.05 + 31.0));
  } else if (k == 2.0) {
    g = vec3(0.37, 0.36, 0.33) * (0.84 + 0.22 * big + 0.1 * mid) * (0.93 + 0.14 * grain);
    if (hw < 30.0) {
      float lane = abs(fract((u + hw) / 3.7) - 0.5);
      g *= 1.0 - 0.13 * (1.0 - smoothstep(0.08, 0.3, lane));
      float w = fwidth(v / 4.6) + 0.003;
      g *= 1.0 - 0.3 * close * (1.0 - smoothstep(w, w * 2.5, abs(fract(v / 4.6) - 0.5)));
    }
  } else if (k == 3.0) g = vec3(0.38, 0.31, 0.21) * (0.75 + 0.3 * mid + 0.2 * grain);
  else if (k == 0.0 || k == 7.0) {
    float d = abs(u) - hw;
    g = vec3(0.45, 0.435, 0.4) * (0.86 + 0.16 * big + 0.08 * mid) * (0.95 + 0.1 * grain);
    float turf = k == 0.0 ? smoothstep(0.24, 0.26, d) * (1.0 - smoothstep(1.48, 1.52, d)) : 0.0;
    vec2 cell = vec2(v, d) / 1.5;
    vec2 w = fwidth(cell) * 0.7 + 0.003;
    vec2 j = smoothstep(w, w * 2.0, abs(fract(cell) - 0.5));
    if (d > 0.24) g *= 1.0 - 0.2 * close * (1.0 - j.x * (k == 7.0 ? j.y : 1.0));
    else g *= mix(1.0, 1.12, smoothstep(0.02, 0.06, d)) * mix(0.7, 1.0, smoothstep(0.0, 0.05, d));
    #ifdef RAISED
      g = mix(g, vec3(0.16, 0.19, 0.08) * (0.7 + 0.5 * mid), turf);
    #else
      a = 1.0 - turf;
    #endif
  } else if (k == 6.0) g = vec3(0.47, 0.455, 0.42);
  else if (k == 4.0) {
    g = vec3(0.23, 0.205, 0.18) * (0.6 + 0.5 * mid + 0.55 * grain);
    float t = v / 0.58, w = fwidth(t);
    float tie = smoothstep(0.0, 0.04 + w, 0.2 - abs(fract(t) - 0.5));
    tie = mix(tie, 0.4, smoothstep(0.3, 0.9, w)) * (1.0 - smoothstep(1.28, 1.32, abs(u)));
    g = mix(g, vec3(0.17, 0.14, 0.115) * (0.75 + 0.5 * grain), tie);
    a = 1.0 - smoothstep(hw - 0.5, hw, abs(u) + 0.35 * mid);
    #ifdef RAISED
      a = 1.0;
    #endif
  } else if (k == 5.0) {
    g = vec3(0.33, 0.32, 0.3) * (0.85 + 0.25 * big) * (0.93 + 0.14 * grain);
    g *= 1.0 - 0.7 * (1.0 - smoothstep(0.07, 0.1, abs(abs(u) - 0.7555)));
  } else {
    float wear = 0.62 + 0.38 * smoothstep(0.18, 0.6, vn(wp * 2.2) * 0.6 + big * 0.5);
    a = wear * 0.92;
    g = vec3(0.72, 0.72, 0.7);
    if (k == 12.0 || k == 13.0) g = vec3(0.7, 0.42, 0.03);
    if (k == 11.0 || k == 13.0) {
      // Ten feet of paint, thirty feet of road.
      float t = v / 12.2, w = fwidth(t) + 0.002;
      float on = smoothstep(0.0, w, 0.125 - abs(fract(t) - 0.5));
      a *= mix(on, 0.25, smoothstep(0.25, 0.7, w));
    }
    if (k == 14.0) {
      float t = u / 1.15, w = fwidth(t) + 0.002;
      a *= mix(smoothstep(0.0, w, 0.27 - abs(fract(t) - 0.5)), 0.5, smoothstep(0.4, 1.0, w));
    }
    if (k >= 20.0) {
      vec2 p = vec2(u - hw, v);
      float d = 9.0;
      float code = k - 20.0;
      float left = mod(code, 2.0), ahead = mod(floor(code / 2.0), 2.0), right = floor(code / 4.0);
      if (ahead > 0.5) d = min(seg2(p, vec2(0.0, -1.7), vec2(0.0, 0.9)) - 0.08, head(p, vec2(0.0, 0.7), vec2(0.0, 1.0)));
      if (left > 0.5) d = min(d, min(min(seg2(p, vec2(0.0, -1.7), vec2(0.0, 0.1)), seg2(p, vec2(0.0, 0.1), vec2(-0.3, 0.45))) - 0.08, head(p, vec2(-0.3, 0.45), normalize(vec2(-1.0, 0.25)))));
      if (right > 0.5) d = min(d, min(min(seg2(p, vec2(0.0, -1.7), vec2(0.0, 0.1)), seg2(p, vec2(0.0, 0.1), vec2(0.3, 0.45))) - 0.08, head(p, vec2(0.3, 0.45), normalize(vec2(1.0, 0.25)))));
      a *= 1.0 - smoothstep(-0.01, 0.03 + fwidth(p.x), d);
    }
    // Thin lines far away are less than a pixel wide and would sparkle.
    a *= mix(1.0, 0.45, smoothstep(250.0, 1400.0, dist0));
  }
  diffuseColor = vec4(g, a);
`;

export function groundMaterial(coat: number, raised: boolean): THREE.MeshLambertMaterial {
  const paint = !raised || coat === 2;
  const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: paint, depthWrite: !paint, polygonOffset: raised, polygonOffsetFactor: -coat, polygonOffsetUnits: -coat * 4 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 data; varying vec4 vD; varying vec3 vW;')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvD = data; vW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        ${raised ? '#define RAISED' : ''}
        ${HAZE} ${NOISE} uniform vec2 uShift; varying vec4 vD; varying vec3 vW;`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', GROUND)
      .replace('#include <fog_fragment>', `
        vec3 toFrag = vW - cameraPosition;
        vec3 hz = skyColor(normalize(vec3(toFrag.x, 0.02, toFrag.z)));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, sRGBTransferOETF(vec4(hz, 1.0)).rgb, hazeAt(length(toFrag)));`);
  };
  m.customProgramCacheKey = () => `ground${raised ? 'R' : ''}`;
  return m;
}

/** Grass, dirt and wear on the flat colours of the map: a sheet that only darkens and lightens what lies beneath. */
export function turfMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: 'varying vec3 vW; void main(){ vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
    fragmentShader: `varying vec3 vW; uniform vec2 uShift; ${HAZE} ${NOISE}
      void main(){
        vec2 p = vW.xz + uShift; float d = distance(vW, cameraPosition);
        float near = 1.0 - smoothstep(20.0, 120.0, d);
        float n = vn(p * 0.021) * 0.5 + vn(p * 0.09) * 0.3 + vn(p * 0.45) * 0.2;
        float blades = mix(0.5, hash21(floor(p * 16.0)) * 0.5 + vn(p * 3.1) * 0.5, near);
        float m = 0.78 + 0.34 * n + 0.2 * (blades - 0.5);
        vec3 tone = mix(vec3(1.03, 1.0, 0.9), vec3(0.93, 1.02, 0.9), vn(p * 0.013 + 7.0));
        gl_FragColor = vec4(mix(vec3(1.0), tone * m, 1.0 - hazeAt(d)) , 1.0);
      }`,
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    depthWrite: false,
  });
}

/** Pools of light on the pavement, one per street lamp. */
export function lampMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: `attribute vec3 at; varying vec2 vP; varying vec3 vW;
      void main(){ vP = position.xz * 2.0; vW = (modelMatrix * vec4(position.x * 34.0 + at.x, at.y + 0.05, position.z * 34.0 + at.z, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
    fragmentShader: `varying vec2 vP; varying vec3 vW; ${HAZE}
      void main(){
        float r = length(vP); if (r > 1.0) discard;
        float pool = pow(1.0 - r, 1.6) * 0.34;
        float d = distance(vW, cameraPosition);
        gl_FragColor = vec4(vec3(1.0, 0.76, 0.46) * pool * smoothstep(0.25, 0.9, uNight) * (1.0 - hazeAt(d)), 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

/** The lamp itself, seen as a small bright halo. */
export function glowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uSize: { value: 800 } },
    vertexShader: `uniform float uSize; varying float vA; ${HAZE}
      void main(){ vec4 p = viewMatrix * modelMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(uSize * 2.6 / -p.z, 2.0, 90.0); vA = (1.0 - hazeAt(-p.z)) * smoothstep(0.25, 0.9, uNight) * mix(0.45, 1.0, clamp(uSize * 1.4 / -p.z / 6.0, 0.0, 1.0)); }`,
    fragmentShader: 'varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; gl_FragColor = vec4(mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.95, 0.85), smoothstep(0.4, 0.0, r)) * (pow(1.0 - r, 3.0) + smoothstep(0.16, 0.05, r)) * vA, 1.0); }',
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}
