import * as THREE from 'three';
import { cumulative, decodeLine, mercX, mercY, segmentAt, type LngLat } from '../../../shared/geo.ts';
import type { LiveResponse, LiveVehicle, Mode, Network, Plane, RouteInfo } from '../../../shared/types.ts';
import { clock } from './clock.ts';
import { offset, type Frame } from './frame.ts';
import { plain, pose, type Instances } from './instances.ts';
import { Signs } from './led.ts';
import { consistFor, DESTINATION, planeModel, planeScale, type Consist, type Seat, type Unit } from './models.ts';

export const MODE_COLOR: Record<Mode, string> = {
  bus: '#5b8cff',
  lightrail: '#ff5a36',
  streetcar: '#ffc531',
  commuter: '#e6459f',
  amtrak: '#38c7c0',
  plane: '#ffffff',
};
const MODES = Object.keys(MODE_COLOR) as Mode[];

export interface Vehicle {
  id: string;
  data: LiveVehicle;
  net: Network;
  route: RouteInfo;
  mode: Mode;
  line: LngLat[];
  /** Metres above the ground at each point. Below zero in a tunnel. */
  h: Float32Array;
  cum: number[];
  consist: Consist;
  tint: THREE.Color;
  /** Metres between where it is drawn and where the data says it is. Fades to nothing after an update. */
  slip: number;
  slipAt: number;
  d: number;
  lon: number;
  lat: number;
  x: number;
  y: number;
  z: number;
  /** Direction of travel in scene space. */
  dx: number;
  dz: number;
}

export interface Aircraft {
  id: string;
  data: Plane;
  model: ReturnType<typeof planeModel>;
  scale: number;
  tint: THREE.Color;
  slip: LngLat;
  slipAt: number;
  lon: number;
  lat: number;
  alt: number;
  movedAt?: number;
  x: number;
  z: number;
}

const MAX = 6000;
const LABELS = 600;
const COLS = 16;
const ROWS = 32;

interface Sign {
  x: number;
  y: number;
  z: number;
  text: string;
  color: string;
  px: number;
  py: number;
  rank: number;
}

export interface Pick {
  kind: 'vehicle' | 'plane';
  id: string;
}

export class Fleet {
  readonly group = new THREE.Group();
  readonly vehicles = new Map<string, Vehicle>();
  readonly planes = new Map<string, Aircraft>();
  readonly nets: (Network | undefined)[] = [];
  readonly hidden = new Set<Mode>();
  selected: string | null = null;
  riding: string | null = null;
  /** The moment being drawn. World sets both, so that a ride's camera and its vehicle never disagree by a frame. */
  t = 0;
  wall = 0;
  /** While someone sits inside, that car is drawn as a room. */
  inside: { id: string; seat: Seat; scale?: number } | null = null;
  readonly room = new THREE.Matrix4();
  private pending: LiveVehicle[] = [];
  private lines = new Map<string, { line: LngLat[]; cum: number[]; h: Float32Array }>();
  private consists = new Map<string, Consist>();
  private dots: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  private info = new Float32Array(MAX * 3);
  private labels: THREE.Mesh;
  private labelGeo = new THREE.InstancedBufferGeometry();
  private lPos = new THREE.InstancedBufferAttribute(new Float32Array(LABELS * 3), 3);
  private lCell = new THREE.InstancedBufferAttribute(new Float32Array(LABELS * 2), 2);
  private atlas = document.createElement('canvas');
  private atlasTex: THREE.CanvasTexture;
  private cells = new Map<string, number>();
  private ring: THREE.Mesh;
  private signs = new Signs();
  /** The line of the selected vehicle, laid on the streets. Up close the map's own line lies hidden below them. */
  private path: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> & { line?: LngLat[] };
  private spot = new THREE.Vector3();
  readonly uniforms = { uPixel: { value: 1 }, uFade: { value: 1 }, uGlow: { value: 0 }, uView: { value: new THREE.Vector2(1, 1) }, uSpin: { value: 0 }, uRim: { value: new THREE.Color() } };

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('info', new THREE.BufferAttribute(this.info, 3).setUsage(THREE.DynamicDrawUsage));
    this.dots = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `attribute vec3 color; attribute vec3 info; varying vec3 vC; varying vec3 vI; uniform float uPixel; uniform float uGlow;
          void main(){ vC = color; vI = info; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_PointSize = info.x * uPixel * (info.z > 0.5 ? 3.2 : uGlow > 0.5 ? 3.9 : 2.0); }`,
        fragmentShader: `varying vec3 vC; varying vec3 vI; uniform float uFade; uniform float uGlow; uniform float uSpin; uniform vec3 uRim;
          float seg(vec2 p, vec2 a, vec2 b){ vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
          void main(){
            vec2 p = (gl_PointCoord - 0.5) * 2.0;
            if (vI.z > 0.5) {
              float a = vI.y - uSpin; p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p; p.x = abs(p.x);
              float d = min(seg(p, vec2(0.0, -0.72), vec2(0.0, 0.62)) - 0.09, min(seg(p, vec2(0.0, -0.12), vec2(0.72, 0.2)) - 0.09, seg(p, vec2(0.0, 0.55), vec2(0.3, 0.7)) - 0.06));
              float in1 = 1.0 - smoothstep(-0.03, 0.05, d); float rim = 1.0 - smoothstep(0.05, 0.17, d);
              gl_FragColor = vec4(mix(uRim, vC, in1), max(in1, rim * 0.75));
            } else {
              float r = length(p); if (r > 1.0) discard;
              if (uGlow > 0.5) {
                // After dark every vehicle is a light.
                float core = 1.0 - smoothstep(0.3, 0.42, r); float halo = pow(1.0 - r, 2.2) * 0.75;
                gl_FragColor = vec4(mix(vC, vec3(1.0), core * 0.35), max(core, halo));
              } else {
                float core = 1.0 - smoothstep(0.6, 0.72, r);
                gl_FragColor = vec4(mix(uRim, vC, core), (1.0 - smoothstep(0.86, 1.0, r)) * (0.55 + 0.45 * core));
              }
            }
            gl_FragColor.a *= vI.z > 0.5 ? 1.0 : uFade;
          }`,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 40;

    this.atlas.width = 2048;
    this.atlas.height = 1280;
    this.atlasTex = new THREE.CanvasTexture(this.atlas);
    this.atlasTex.generateMipmaps = false;
    this.atlasTex.minFilter = THREE.LinearFilter;
    this.atlasTex.flipY = false;
    this.labelGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    this.labelGeo.setIndex([0, 1, 2, 0, 2, 3]);
    this.labelGeo.setAttribute('iPos', this.lPos.setUsage(THREE.DynamicDrawUsage));
    this.labelGeo.setAttribute('iCell', this.lCell.setUsage(THREE.DynamicDrawUsage));
    this.labels = new THREE.Mesh(
      this.labelGeo,
      new THREE.ShaderMaterial({
        uniforms: { ...this.uniforms, uAtlas: { value: this.atlasTex } },
        vertexShader: `attribute vec3 iPos; attribute vec2 iCell; varying vec2 vUv; uniform vec2 uView; uniform float uPixel;
          void main(){
            vec4 c = projectionMatrix * viewMatrix * vec4(iPos, 1.0);
            vec2 px = vec2(position.x - 0.5, position.y) * vec2(64.0, 20.0) * uPixel;
            c.xy += px / uView * 2.0 * c.w; gl_Position = c;
            vUv = vec2((iCell.x + position.x) / ${COLS}.0, (iCell.y + 1.0 - position.y) / ${ROWS}.0);
          }`,
        fragmentShader: 'varying vec2 vUv; uniform sampler2D uAtlas; void main(){ vec4 t = texture2D(uAtlas, vUv); if (t.a < 0.02) discard; gl_FragColor = vec4(t.rgb, t.a); }',
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.labels.frustumCulled = false;
    this.labels.renderOrder = 41;

    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
    this.ring.renderOrder = -2;
    this.path = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
    this.path.renderOrder = -3.2;
    this.path.frustumCulled = false;
    this.group.add(this.path, this.dots, this.labels, this.ring, this.signs.mesh);
  }

  addNetwork(ix: number, n: Network) {
    this.nets[ix] = n;
    const waiting = this.pending;
    this.pending = [];
    this.merge(waiting);
  }

  /** Takes a fresh set of key frames. Vehicles glide to their new place instead of jumping. */
  set(r: LiveResponse) {
    const seen = new Set(r.vehicles.map((v) => v.id));
    for (const id of this.vehicles.keys()) if (!seen.has(id)) this.vehicles.delete(id);
    this.pending = [];
    this.merge(r.vehicles);
  }

  private merge(list: LiveVehicle[]) {
    const t = clock.now();
    for (const v of list) {
      const net = this.nets[v.agency];
      if (!net) {
        this.pending.push(v);
        continue;
      }
      const old = this.vehicles.get(v.id);
      if (old) {
        const was = this.along(old, t);
        old.data = v;
        const gap = was - keyed(v.k, t);
        const limit = old.mode === 'amtrak' ? 5000 : 500;
        old.slip = clock.live && Math.abs(gap) < limit ? gap : 0;
        old.slipAt = performance.now();
        continue;
      }
      const route = net.routes[v.route];
      const key = `${v.agency}/${v.shape}`;
      let l = this.lines.get(key);
      if (!l) {
        const line = decodeLine(net.shapes[v.shape], 6);
        const h = new Float32Array(line.length);
        const up = net.heights[v.shape];
        if (up) for (let i = 0, y = 0; i < h.length; i++) h[i] = (y += up[i]) / 10;
        this.lines.set(key, (l = { line, cum: cumulative(line), h }));
      }
      if (l.line.length < 2) continue;
      const ck = `${net.agency.id}/${route.id}`;
      let consist = this.consists.get(ck);
      if (!consist) this.consists.set(ck, (consist = consistFor(net.agency.id, `${route.short} ${route.long}`.trim(), route.mode)));
      this.vehicles.set(v.id, { id: v.id, data: v, net, route, mode: route.mode, ...l, consist, tint: plain(consist.tint), slip: 0, slipAt: 0, d: 0, lon: 0, lat: 0, x: 0, y: 0, z: 0, dx: 1, dz: 0 });
    }
  }

  setPlanes(list: Plane[]) {
    const seen = new Set<string>();
    const t = clock.now();
    for (const p of list) {
      seen.add(p.id);
      const old = this.planes.get(p.id);
      if (old) {
        const fresh = dead(p, t);
        old.slip = [old.lon - fresh[0], old.lat - fresh[1]];
        if (Math.hypot(...old.slip) > 0.03) old.slip = [0, 0];
        old.slipAt = performance.now();
        old.data = p;
      } else {
        const model = planeModel(p.type, p.call);
        this.planes.set(p.id, { id: p.id, data: p, model, scale: planeScale(p.type), tint: plain(model.tint), slip: [0, 0], slipAt: 0, lon: p.lon, lat: p.lat, alt: p.alt, x: 0, z: 0 });
      }
    }
    for (const id of this.planes.keys()) if (!seen.has(id)) this.planes.delete(id);
  }

  private along(v: Vehicle, t: number): number {
    const d = keyed(v.data.k, t);
    if (!v.slip) return d;
    const f = Math.exp(-Math.max(0, this.wall - v.slipAt) / 2500);
    if (f < 0.01) v.slip = 0;
    return d + v.slip * f;
  }

  /** Miles per hour, from the key frames around now. */
  speed(v: Vehicle): number {
    const t = clock.now();
    return Math.max(0, ((keyed(v.data.k, t + 3) - keyed(v.data.k, t - 3)) / 6) * 2.23694);
  }

  point(v: Vehicle, d: number): { lon: number; lat: number; y: number; i: number } {
    const dd = Math.min(v.cum[v.cum.length - 1], Math.max(0, d));
    const i = segmentAt(v.cum, dd);
    const f = Math.min(1, Math.max(0, (dd - v.cum[i]) / Math.max(0.01, v.cum[i + 1] - v.cum[i])));
    const a = v.line[i];
    const b = v.line[i + 1];
    return { lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f, y: v.h[i] + (v.h[i + 1] - v.h[i]) * f, i };
  }

  counts(): Record<Mode, number> {
    const out = Object.fromEntries(MODES.map((m) => [m, 0])) as Record<Mode, number>;
    for (const v of this.vehicles.values()) out[v.mode]++;
    out.plane = this.planes.size;
    return out;
  }

  private cell(text: string, color: string): number {
    const key = `${text}|${color}`;
    let i = this.cells.get(key);
    if (i !== undefined) return i;
    if (this.cells.size >= COLS * ROWS) this.cells.clear();
    i = this.cells.size;
    this.cells.set(key, i);
    const ctx = this.atlas.getContext('2d')!;
    const x = (i % COLS) * 128;
    const y = Math.floor(i / COLS) * 40;
    ctx.clearRect(x, y, 128, 40);
    ctx.font = '800 25px "Overpass Variable", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.min(122, Math.max(38, ctx.measureText(text).width + 20));
    ctx.beginPath();
    ctx.roundRect(x + 64 - w / 2, y + 3, w, 34, 8);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    const n = parseInt(color.slice(1), 16);
    ctx.fillStyle = ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) > 165 ? '#111111' : '#ffffff';
    ctx.fillText(text, x + 64, y + 21.5, 112);
    this.atlasTex.needsUpdate = true;
    return i;
  }

  update(frame: Frame, zoom: number, eye: THREE.Vector3, bearing: number, solid: Instances, ghost: Instances, light: number, project: THREE.Matrix4) {
    const t = this.t;
    this.uniforms.uSpin.value = (bearing * Math.PI) / 180;
    this.uniforms.uFade.value = 1 - Math.min(1, Math.max(0, (zoom - 14.4) / 0.8));
    this.uniforms.uRim.value.set(light > 0.5 ? '#ffffff' : '#0a1020');
    this.uniforms.uGlow.value = light > 0.5 ? 0 : 1;
    const near = zoom > 14.2;
    const base = 1.9 + Math.max(0, zoom - 5.5) * 0.52;
    const m = new THREE.Matrix4();
    let n = 0;
    const signs: Sign[] = [];
    this.ring.visible = false;
    this.signs.begin();
    this.trace(frame, zoom);
    const dot = (x: number, y: number, z: number, c: string, size: number, angle: number, kind: number) => {
      if (n >= MAX) return;
      const v = parseInt(c.slice(1), 16);
      this.pos.set([x, y, z], n * 3);
      this.col.set([(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255], n * 3);
      this.info.set([size, angle, kind], n * 3);
      n++;
    };
    const label = (x: number, y: number, z: number, text: string, color: string, chosen: boolean) => {
      const p = this.spot.set(x, y, z).applyMatrix4(project);
      if (p.z > 1 || p.z < -1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) return;
      signs.push({ x, y, z, text, color, px: p.x, py: p.y, rank: chosen ? -1 : Math.hypot(x - eye.x, y - eye.y, z - eye.z) });
    };

    for (const v of this.vehicles.values()) {
      v.d = this.along(v, t);
      const p = this.point(v, v.d);
      v.lon = p.lon;
      v.lat = p.lat;
      v.x = frame.x(p.lon);
      v.y = p.y;
      v.z = frame.z(p.lat);
      const chosen = v.id === this.selected;
      if (this.hidden.has(v.mode) && !chosen) continue;
      const far = Math.hypot(v.x - eye.x, v.z - eye.z);
      if (near && far < 5000) {
        this.train(v, frame, m, eye, solid, ghost);
        if (far < 2600 || chosen) label(v.x, Math.max(0, v.y) + (v.mode === 'bus' ? 4.6 : 6.4), v.z, short(v.route), v.route.color, chosen);
      }
      if (zoom < 15.2) dot(v.x, 1, v.z, MODE_COLOR[v.mode], (v.mode === 'bus' ? base : v.mode === 'amtrak' ? base * 1.9 + 1.5 : base * 1.35 + 0.6) * (chosen ? 1.5 : 1), 0, 0);
      if (chosen && zoom > 11 && !this.riding) this.halo(v.x, Math.max(0, v.y), v.z, zoom, Math.max(v.consist.length * 0.32, 9));
    }

    for (const a of this.planes.values()) {
      this.glide(a);
      a.x = frame.x(a.lon);
      a.z = frame.z(a.lat);
      const chosen = a.id === this.selected;
      if (this.hidden.has('plane') && !chosen) continue;
      const r = (a.data.track * Math.PI) / 180;
      if (this.inside?.id === a.id) {
        solid.add(this.inside.seat.room, this.attitude(a, frame, m, this.inside.scale ?? 1), a.tint);
        continue;
      }
      const far = Math.hypot(a.x - eye.x, a.alt - eye.y, a.z - eye.z);
      if (zoom > 11 && far < 14000) {
        // Seen from far off a real-size plane is a pixel, so distant ones are drawn larger.
        solid.add(a.model.model, this.attitude(a, frame, m, a.scale * Math.max(1, Math.min(9, far / 1300))), a.tint);
        if (far < 6000 || chosen) label(a.x, a.alt + 9 + far * 0.012, a.z, a.data.call, '#2b3440', chosen);
      } else dot(a.x, a.alt, a.z, '#ffffff', Math.max(3.1, zoom > 13 ? 4.2 : base * 1.15) * (chosen ? 1.5 : 1), r, 1);
    }

    this.signs.end();

    // The nearest sign wins its spot on screen. Ones it would cover wait until there is room.
    const w = (74 * this.uniforms.uPixel.value * 2) / this.uniforms.uView.value.x;
    const h = (23 * this.uniforms.uPixel.value * 2) / this.uniforms.uView.value.y;
    const shown: Sign[] = [];
    signs.sort((a, b) => a.rank - b.rank);
    for (const s of signs) {
      if (shown.length >= LABELS) break;
      if (this.riding && s.rank < 0) continue;
      const tight = s.text.length < 5 ? 0.62 : 1;
      if (shown.some((o) => Math.abs(o.px - s.px) < w * tight && Math.abs(o.py - s.py) < h)) continue;
      const c = this.cell(s.text, s.color);
      this.lPos.setXYZ(shown.length, s.x, s.y, s.z);
      this.lCell.setXY(shown.length, c % COLS, Math.floor(c / COLS));
      shown.push(s);
    }
    const q = shown.length;
    const g = this.dots.geometry;
    g.setDrawRange(0, n);
    for (const k of ['position', 'color', 'info']) g.getAttribute(k).needsUpdate = true;
    this.labelGeo.instanceCount = q;
    this.labels.visible = q > 0 && this.riding !== 'cab' && this.riding !== 'window';
    this.lPos.needsUpdate = this.lCell.needsUpdate = true;
  }

  /** Moves a plane to the current moment. */
  glide(a: Aircraft) {
    const [lon, lat, alt] = dead(a.data, this.t);
    const f = a.slip[0] || a.slip[1] ? Math.exp(-Math.max(0, this.wall - a.slipAt) / 2500) : 0;
    a.lon = lon + a.slip[0] * f;
    a.lat = lat + a.slip[1] * f;
    // Once per moment, because on a ride the camera asks before the drawing does.
    if (a.movedAt !== this.t) a.alt += (alt - a.alt) * 0.05;
    a.movedAt = this.t;
  }

  attitude(a: Aircraft, frame: Frame, m: THREE.Matrix4, scale: number): THREE.Matrix4 {
    const r = (a.data.track * Math.PI) / 180;
    const rise = Math.max(-0.14, Math.min(0.24, a.data.climb / Math.max(40, a.data.speed) + (a.data.climb > 2 ? 0.05 : 0)));
    return pose(m, frame.x(a.lon), a.alt, frame.z(a.lat), Math.sin(r), rise, -Math.cos(r), scale);
  }

  private trace(frame: Frame, zoom: number) {
    const v = this.selected ? this.vehicles.get(this.selected) : undefined;
    this.path.visible = !!v && zoom > 14.8 && !this.riding;
    if (!v || !this.path.visible) return;
    const [lon, lat] = v.line[0];
    if (this.path.line !== v.line) {
      this.path.line = v.line;
      this.path.geometry.dispose();
      const g = new THREE.BufferGeometry();
      const k = 40075016.686 * Math.cos((lat * Math.PI) / 180);
      const p = v.line.map((q, i) => [(mercX(q[0]) - mercX(lon)) * k, v.h[i] + 0.1, (mercY(q[1]) - mercY(lat)) * k]);
      const pos = new Float32Array(p.length * 6);
      const index: number[] = [];
      p.forEach((q, i) => {
        const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
        const nx = (-(b[2] - a[2]) / l) * 0.7, nz = ((b[0] - a[0]) / l) * 0.7;
        pos.set([q[0] + nx, q[1], q[2] + nz, q[0] - nx, q[1], q[2] - nz], i * 6);
        if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
      });
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(index);
      this.path.geometry = g;
      this.path.material.color.set(v.route.color);
    }
    this.path.position.set(frame.x(lon), 0, frame.z(lat));
    this.path.scale.setScalar(frame.scale / (40075016.686 * Math.cos((lat * Math.PI) / 180)));
  }

  private halo(x: number, y: number, z: number, zoom: number, size: number) {
    this.ring.visible = true;
    this.ring.position.set(x, y + 0.08, z);
    this.ring.scale.setScalar(Math.max(size, 9 * 2 ** (16 - zoom)));
  }

  /** Places every car by its two trucks or axles, so it bends through curves and leans into slopes. */
  private train(v: Vehicle, frame: Frame, m: THREE.Matrix4, eye: THREE.Vector3, solid: Instances, ghost: Instances) {
    const units = v.consist.units;
    for (let i = 0; i < units.length; i++) {
      const p = this.place(v, frame, i);
      if (i === 0) {
        v.dx = p.dx;
        v.dz = p.dz;
      }
      if (Math.hypot(p.x - eye.x, p.z - eye.z) > 5000) continue;
      const s = units[i].flip ? -1 : 1;
      pose(m, p.x, p.y, p.z, p.dx * s, p.dy * s, p.dz * s);
      const pool = p.y < -2 ? ghost : solid;
      if (this.inside?.id === v.id && this.inside.seat.unit === i) {
        this.room.makeTranslation(this.inside.seat.at, 0, 0).premultiply(m);
        solid.add(this.inside.seat.room, this.room, v.tint);
      } else {
        pool.add(units[i].model, m, v.tint);
        const panel = i === 0 && pool === solid && Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z) < 220 ? DESTINATION[units[0].model] : undefined;
        if (panel) this.signs.add(m, panel, short(v.route), v.data.head);
      }
    }
  }

  /** Middle and direction of one car, from its two trucks or axles. */
  place(v: Vehicle, frame: Frame, index: number): { x: number; y: number; z: number; dx: number; dy: number; dz: number } {
    // A bus stops with its front door at the pole. A train stops with its middle at the platform.
    let at = v.d + (v.mode === 'bus' ? 0 : v.consist.length / 2);
    const units: Unit[] = v.consist.units;
    for (let i = 0; i < index; i++) at -= units[i].length;
    const mid = at - units[index].length / 2;
    const reach = units[index].length * (v.mode === 'bus' ? 0.27 : 0.36);
    const a = this.onLine(v, frame, mid + reach);
    const b = this.onLine(v, frame, mid - reach);
    const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
    const len = Math.hypot(dx, dz) || 1;
    return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 + (v.mode === 'bus' ? 0 : 0.17), z: (a[2] + b[2]) / 2, dx: dx / len, dy: dy / len, dz: dz / len };
  }

  /** Moves one vehicle to the current moment, ahead of the drawing. */
  advance(v: Vehicle, frame: Frame) {
    v.d = this.along(v, this.t);
    const p = this.point(v, v.d);
    v.lon = p.lon;
    v.lat = p.lat;
    v.y = p.y;
    const q = this.place(v, frame, 0);
    v.dx = q.dx;
    v.dz = q.dz;
  }

  /** A point on the line in scene space. Before the first stop and past the last there is no line, so it runs on straight. */
  onLine(v: Vehicle, frame: Frame, d: number, total = v.cum[v.cum.length - 1]): [number, number, number] {
    const p = this.point(v, d);
    let x = frame.x(p.lon);
    let z = frame.z(p.lat);
    const over = d < 0 ? d : d > total ? d - total : 0;
    if (over) {
      const a = v.line[p.i], b = v.line[p.i + 1];
      const dx = frame.x(b[0]) - frame.x(a[0]), dz = frame.z(b[1]) - frame.z(a[1]);
      const len = Math.hypot(dx, dz) || 1;
      x += (dx / len) * over;
      z += (dz / len) * over;
    }
    return [x, p.y, z];
  }

  /** The vehicle under a screen point, given the matrix that projects the scene. */
  pick(px: number, py: number, w: number, h: number, project: THREE.Matrix4, zoom: number): Pick | null {
    const p = new THREE.Vector3();
    let best: Pick | null = null;
    let score = 22;
    const test = (kind: Pick['kind'], id: string, x: number, y: number, z: number, bonus: number) => {
      p.set(x, y, z).applyMatrix4(project);
      if (p.z > 1 || p.z < -1) return;
      const d = Math.hypot(((p.x + 1) / 2) * w - px, ((1 - p.y) / 2) * h - py) - bonus;
      if (d < score) {
        score = d;
        best = { kind, id };
      }
    };
    for (const v of this.vehicles.values()) {
      if (this.hidden.has(v.mode)) continue;
      const rail = v.mode === 'bus' ? 0 : 3;
      if (zoom > 14.2) {
        const n = Math.max(1, Math.round(v.consist.length / 12));
        for (let i = 0; i < n; i++) {
          const s = n === 1 ? 0 : (0.5 - i / (n - 1)) * v.consist.length;
          test('vehicle', v.id, v.x + v.dx * s, v.y + 1.8, v.z + v.dz * s, rail);
        }
        test('vehicle', v.id, v.x, v.y + 5.5, v.z, 0);
      } else test('vehicle', v.id, v.x, 1, v.z, rail);
    }
    if (!this.hidden.has('plane')) for (const a of this.planes.values()) test('plane', a.id, a.x, a.alt, a.z, 2);
    return best;
  }
}

/** Sign text: "Red" rather than "RED", "801", "Eagle". */
export function short(r: RouteInfo): string {
  if (r.mode === 'amtrak') return r.long.replace('Texas ', '').replace('Sunset Limited', 'Sunset').replace('Heartland Flyer', 'Flyer');
  if (r.mode === 'lightrail' && /^\d+$/.test(r.short)) return r.long.replace(/ Line$/i, '');
  if (/^550\b/.test(r.short)) return 'Red';
  if (/^425$/.test(r.short) && r.mode === 'streetcar') return 'M-Line';
  if (/^620$/.test(r.short) && r.mode === 'streetcar') return 'Streetcar';
  if (/^([A-Z]{4,}|RED)$/.test(r.short)) return r.short[0] + r.short.slice(1).toLowerCase();
  return r.short.length > 9 ? r.short.slice(0, 8) : r.short;
}

function keyed(k: number[], t: number): number {
  const n = k.length;
  if (t <= k[0]) return k[1];
  if (t >= k[n - 2]) return k[n - 1];
  for (let i = 0; i < n - 2; i += 2) {
    if (t < k[i + 2]) {
      const f = (t - k[i]) / (k[i + 2] - k[i]);
      const len = k[i + 3] - k[i + 1];
      // Ease away from stops and into them. The middle of a leg runs at an even speed.
      const T = k[i + 2] - k[i];
      const e = Math.min(0.3, 12 / Math.max(1, T));
      const v = 1 / (1 - e);
      const s = f < e ? (v * f * f) / (2 * e) : f > 1 - e ? 1 - (v * (1 - f) ** 2) / (2 * e) : v * (f - e / 2);
      return k[i + 1] + len * s;
    }
  }
  return k[n - 1];
}

function dead(p: Plane, t: number): [number, number, number] {
  const dt = Math.min(180, Math.max(0, t - p.t));
  const [lon, lat] = offset([p.lon, p.lat], p.track, p.speed * dt);
  return [lon, lat, p.alt <= 0 ? 0 : Math.max(0, p.alt + p.climb * dt)];
}

