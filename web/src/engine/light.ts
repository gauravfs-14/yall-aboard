import * as THREE from 'three';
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
uniform float uHaze; uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uNight; uniform float uTime; uniform vec4 uRider;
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
        ${kind === 'model' ? 'attribute vec2 aux; attribute vec3 tint; varying float vGlow; varying float vX;' : ''}
        ${kind === 'plant' ? 'uniform float uTime;' : ''}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        vColor.rgb = pow(vColor.rgb, vec3(2.2));
        ${kind === 'facade' ? 'vF = facade;' : ''}
        ${kind === 'model' ? 'vGlow = aux.x; vX = position.x; vColor.rgb = mix(vColor.rgb, pow(tint, vec3(2.2)), aux.y);' : ''}`)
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
        ${kind === 'model' ? 'varying float vGlow; varying float vX;' : ''}`)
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
    else totalEmissiveRadiance += vec3(1.0, 0.55, 0.08) * (0.7 + 0.6 * uNight);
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

/** Pools of sodium light on the pavement, one per street lamp. */
export function lampMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: `attribute vec2 at; varying vec2 vP; varying vec3 vW;
      void main(){ vP = position.xz * 2.0; vW = (modelMatrix * vec4(position.x * 34.0 + at.x, 0.04, position.z * 34.0 + at.y, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
    fragmentShader: `varying vec2 vP; varying vec3 vW; ${HAZE}
      void main(){
        float r = length(vP); if (r > 1.0) discard;
        float pool = pow(1.0 - r, 1.7) * 0.42 + smoothstep(0.07, 0.02, r) * 0.9;
        float d = distance(vW, cameraPosition);
        gl_FragColor = vec4(vec3(1.0, 0.7, 0.36) * pool * smoothstep(0.25, 0.9, uNight) * (1.0 - hazeAt(d)), 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}
