import { LngLat, Map as MapLibre, setWorkerUrl, type CustomRenderMethodInput, type GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import * as THREE from 'three';
import texas from '../../../shared/texas.json';
import type { LngLat as Point } from '../../../shared/geo.ts';
import { City } from './city.ts';
import { clock } from './clock.ts';
import { Fleet, type Aircraft, type Pick, type Vehicle } from './fleet.ts';
import { Frame, latOf, lonOf, offset } from './frame.ts';
import { Instances, pose } from './instances.ts';
import { PLANE_CAB, PLANE_SEAT, type Seat } from './models.ts';
import { Landmarks, LANDMARKS } from './landmarks.ts';
import { CYCLE } from '../../../shared/roads.ts';
import { Lights, shared, skyPass, turfMaterial } from './light.ts';
import { buildStyle, dryness, paintGround, roadsOnMap } from './style.ts';
import { lightFor, type LightMode } from './sun.ts';
import { Traffic } from './traffic.ts';

setWorkerUrl(workerUrl);

export const HOME = { bounds: [[-106.9, 25.6], [-93.3, 36.7]] as [Point, Point] };
export type RideView = 'chase' | 'cab' | 'window' | 'above';

interface Shot {
  eye: Point;
  eyeAlt: number;
  aim: Point;
  aimAlt: number;
}

export interface Callbacks {
  onPick(p: Pick | null): void;
  onStop(ids: string[], name: string, agency: string, at: Point): void;
  onIncident(id: string): void;
  onMove(): void;
  onFrame(dt: number): void;
  onRideEnd(): void;
  onReady(): void;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const angle = (a: number, b: number) => ((b - a + 540) % 360) - 180;

export class World {
  readonly map: MapLibre;
  readonly fleet = new Fleet();
  readonly city = new City();
  readonly traffic = new Traffic();
  readonly landmarks = new Landmarks();
  light: LightMode = 'sun';
  sun = { altitude: 0, azimuth: 0 };
  showTraffic = true;
  private cb: Callbacks;
  private frame = new Frame();
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera();
  private renderer!: THREE.WebGLRenderer;
  private lights: Lights;
  private sky = skyPass();
  private solid = new Instances(420);
  private ghost = new Instances(16, true);
  private floor: THREE.Mesh;
  private turf: THREE.Mesh;
  /** Whether the map still paints its own flat roads. */
  private painting = true;
  private eye = new THREE.Vector3();
  private project = new THREE.Matrix4();
  private painted = NaN;
  private paintedDry = 0;
  private anchor: Point | null = null;
  private lastFrame = 0;
  private slow = 0;
  private fixedQuality: number | null = null;
  private ride: { pick: Pick; view: RideView; since: number; from: Shot | null; yaw: number; tilt: number; dist: number; heading: number; ready: boolean } | null = null;

  constructor(el: HTMLElement, cb: Callbacks, start?: { center: Point; zoom: number; bearing: number; pitch: number }) {
    this.cb = cb;
    const q = new URLSearchParams(location.search).get('quality');
    if (q) this.fixedQuality = this.city.quality = Number(q);
    this.map = new MapLibre({
      container: el,
      style: buildStyle(),
      ...(start ?? { bounds: HOME.bounds, fitBoundsOptions: { padding: framing() } }),
      minZoom: 3.8,
      maxZoom: 19.5,
      maxPitch: 85,
      attributionControl: false,
      canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' },
      fadeDuration: 150,
      maxBounds: [[-122, 8], [-78, 50]],
    });
    this.lights = new Lights(this.scene);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.4, depthWrite: false }));
    this.floor.receiveShadow = true;
    this.floor.renderOrder = -4;
    this.turf = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), turfMaterial());
    this.turf.renderOrder = -6;
    this.turf.frustumCulled = false;
    this.scene.add(this.sky, this.turf, this.floor, this.city.group, this.solid.group, this.ghost.group, this.fleet.group, this.landmarks.group);
    this.city.clear = LANDMARKS.map((l) => [l.at[0], l.at[1], l.clear]);
    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorldAutoUpdate = false;

    const map = this.map;
    map.on('style.load', () => {
      map.addLayer(
        {
          id: 'world',
          type: 'custom',
          renderingMode: '3d',
          onAdd: (_, gl) => this.setup(gl as WebGL2RenderingContext),
          render: (gl, args) => this.draw(gl as WebGL2RenderingContext, args),
        },
        // Buildings hide street names behind them. Station and city names stay on top.
        'station-name',
      );
      this.source('texas', [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: texas as Point[] } }]);
      const world: Point[] = [[-140, 5], [-60, 5], [-60, 60], [-140, 60], [-140, 5]];
      this.source('outside', [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, [...(texas as Point[])].reverse()] } }]);
      this.icons();
      cb.onReady();
    });
    map.on('click', (e) => this.click(e.point.x, e.point.y));
    map.on('mousemove', (e) => {
      if (this.ride) return;
      const hit = this.pickAt(e.point.x, e.point.y) || map.queryRenderedFeatures(e.point, { layers: ['stops', 'stations', 'incidents'] }).length;
      map.getCanvas().style.cursor = hit ? 'pointer' : '';
    });
    map.on('move', () => cb.onMove());
    this.steer(map.getCanvasContainer());
  }

  source(id: string, features: GeoJSON.Feature[]) {
    (this.map.getSource(id) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  }

  /** Warning signs in the shapes and colours drivers know. */
  private icons() {
    const sign = (name: string, fill: string, mark: (c: CanvasRenderingContext2D) => void) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d')!;
      x.translate(32, 32);
      x.rotate(Math.PI / 4);
      x.beginPath();
      x.roundRect(-20, -20, 40, 40, 5);
      x.fillStyle = fill;
      x.fill();
      x.lineWidth = 2.5;
      x.strokeStyle = '#16130a';
      x.stroke();
      x.rotate(-Math.PI / 4);
      x.fillStyle = '#16130a';
      mark(x);
      this.map.addImage(name, x.getImageData(0, 0, 64, 64), { pixelRatio: 2 });
    };
    const bang = (x: CanvasRenderingContext2D) => {
      x.fillRect(-2.6, -13, 5.2, 16);
      x.beginPath();
      x.arc(0, 9.5, 3.3, 0, 7);
      x.fill();
    };
    sign('warning', '#ffcd00', bang);
    sign('works', '#f58220', (x) => {
      x.beginPath();
      x.arc(3, -10, 3.4, 0, 7);
      x.fill();
      x.lineWidth = 3.4;
      x.lineCap = 'round';
      x.beginPath();
      x.moveTo(1, -5);
      x.lineTo(-3, 3);
      x.lineTo(2, 6);
      x.lineTo(1, 13);
      x.moveTo(-3, 3);
      x.lineTo(-8, 12);
      x.moveTo(0, -3);
      x.lineTo(7, 3);
      x.lineTo(11, 11);
      x.stroke();
    });
  }

  private setup(gl: WebGL2RenderingContext) {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
  }

  /** Splits MapLibre's matrix into a proper camera, so light, haze and depth work in metres. */
  private aim(M: ArrayLike<number>) {
    const { mx, my, scale: s } = this.frame;
    const row = (i: number) => {
      const a = M[i], b = M[i + 4], c = M[i + 8], d = M[i + 12];
      return [a / s, c / s, b / s, a * mx + b * my + d];
    };
    const r0 = row(0), r1 = row(1), r3 = row(3);
    // The eye is the one point that has no place on screen: x, y and w all vanish there.
    const det = (a: number[], b: number[], c: number[]) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const col = (r: number[], i: number) => [0, 1, 2].map((k) => (k === i ? -r[3] : r[k]));
    const D = det(r0, r1, r3);
    this.eye.set(...([0, 1, 2].map((i) => det(col(r0, i), col(r1, i), col(r3, i)) / D) as [number, number, number]));
    const f = new THREE.Vector3(r3[0], r3[1], r3[2]);
    const k = f.length();
    f.divideScalar(k);
    const x = new THREE.Vector3(r0[0], r0[1], r0[2]).divideScalar(k);
    const y = new THREE.Vector3(r1[0], r1[1], r1[2]).divideScalar(k);
    const ox = x.dot(f);
    const oy = y.dot(f);
    x.addScaledVector(f, -ox);
    y.addScaledVector(f, -oy);
    const fx = x.length();
    const fy = y.length();
    x.divideScalar(fx);
    y.divideScalar(fy);
    const cam = this.camera;
    // The map's matrices are too coarse for a dashboard at arm's length, least of all miles up. Inside, the eye comes from the seat itself.
    const sat = this.ride && this.fleet.inside;
    const who = sat && (this.fleet.vehicles.get(sat.id) ?? this.fleet.planes.get(sat.id));
    if (sat && who && this.ride) {
      const g = this.gaze(this.ride, who, sat.seat);
      this.eye.copy(g.eye);
      f.copy(g.look);
      x.set(-f.z, 0, f.x).normalize();
      y.crossVectors(x, f);
    }
    cam.matrixWorld.makeBasis(x, y, f.clone().negate()).setPosition(this.eye);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const near = this.fleet.inside ? 0.12 : this.ride?.ready ? 1 : Math.max(0.4, this.eye.y * 0.04);
    const far = Math.max(60_000, this.eye.y * 12);
    cam.projectionMatrix.set(fx, 0, -ox, 0, 0, fy, -oy, 0, 0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near), 0, 0, -1, 0);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.project.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  }

  private draw(gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const now = performance.now();
    const dt = Math.min(200, now - this.lastFrame);
    this.lastFrame = now;
    const c = this.map.getCenter();
    const zoom = this.map.getZoom();
    this.frame.set(c.lng, c.lat);
    if (!this.ride?.ready) {
      this.fleet.t = clock.now();
      this.fleet.wall = now;
    }
    this.aim(args.defaultProjectionData.mainMatrix as unknown as number[]);
    this.tune(dt, zoom);

    this.sun = lightFor(this.light, clock.now(), c.lng, c.lat);
    // Close up the ground belongs to the place. From far away the whole state has one colour.
    const dry = zoom > 9 ? dryness(c.lng) : 0;
    this.lights.set(this.sun, dry);
    const moved = Math.abs(dry - this.paintedDry) > 0.04;
    if (moved || !(Math.abs(this.sun.altitude - this.painted) < 0.006) && (this.sun.altitude > -0.25 || !(this.painted < -0.25))) {
      this.painted = this.sun.altitude;
      this.paintedDry = dry;
      queueMicrotask(() => paintGround(this.map, this.sun.altitude, dry));
    }

    const canvas = this.map.getCanvas();
    const dpr = canvas.width / canvas.clientWidth;
    shared.uTime.value = (now / 1000) % 3600;
    shared.uClock.value = clock.now() % CYCLE;
    this.city.halo.uniforms.uSize.value = this.camera.projectionMatrix.elements[5] * canvas.height * 0.5;
    shared.uHaze.value = 1 / Math.max(9000, this.eye.y * 6);
    if (!this.anchor || Math.hypot(this.frame.x(this.anchor[0]), this.frame.z(this.anchor[1])) > 40_000) this.anchor = [c.lng, c.lat];
    shared.uShift.value.set(-this.frame.x(this.anchor[0]), -this.frame.z(this.anchor[1]));

    const seat = this.ride && (this.ride.view === 'chase' || this.ride.view === 'above') ? this.locate(this.ride.pick) : null;
    if (seat) shared.uRider.value.set(this.frame.x(seat.lon), seat.alt + 2, this.frame.z(seat.lat), Math.min(55, Math.max(16, seat.size * 0.6)));
    else shared.uRider.value.w = 0;

    // Load the city around the point the camera looks at, leaning towards the horizon.
    const look = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2).negate();
    const flat = Math.hypot(look.x, look.z) || 1;
    const lean = this.eye.y < 1500 ? 900 * flat : 0;
    const from = this.eye.y < 1500 && flat > 0.8 ? { x: this.eye.x, z: this.eye.z } : { x: 0, z: 0 };
    const focus = { x: from.x + (look.x / flat) * lean, z: from.z + (look.z / flat) * lean };
    this.city.update(this.frame, focus, zoom);

    this.turf.visible = zoom > 14.4;
    this.turf.position.set(this.eye.x, 0, this.eye.z);
    const painting = !(zoom > 14.8 && this.city.ready(this.frame));
    if (painting !== this.painting) {
      this.painting = painting;
      queueMicrotask(() => roadsOnMap(this.map, painting));
    }

    this.solid.begin();
    this.ghost.begin();
    this.fleet.uniforms.uPixel.value = dpr;
    this.fleet.uniforms.uView.value.set(canvas.width, canvas.height);
    this.fleet.riding = this.ride?.view ?? null;
    this.fleet.update(this.frame, zoom, this.eye, this.map.getBearing(), this.solid, this.ghost, this.sun.altitude > 0.06 ? 1 : 0, this.project);
    if (this.showTraffic && clock.live) this.traffic.draw(this.frame, [c.lng, c.lat], this.eye, zoom, this.solid, this.city.quality);
    this.solid.end();
    this.ghost.end();
    this.landmarks.update(this.frame, zoom, dpr, this.sun.altitude);

    this.shadows(look, zoom, seat && { x: this.frame.x(seat.lon), z: this.frame.z(seat.lat) });
    this.sky.visible = zoom > 9;
    const u = (this.sky.material as THREE.ShaderMaterial).uniforms;
    u.uInverse.value.copy(this.project).invert();
    u.uEye.value.copy(this.eye);
    u.uLand.value.copy(this.lights.land);
    // Only a tilted view reaches that edge. Seen from above there is none to hide.
    u.uGap.value = 0.15 * Math.tan(((90 - Math.min(89, Math.max(60, this.map.getPitch()))) * Math.PI) / 180);

    const r = this.renderer;
    r.resetState();
    r.setViewport(0, 0, canvas.width, canvas.height);
    gl.clearDepth(1);
    // MapLibre squeezes depth for its own layers. Left like that, everything would stand in its own shadow.
    gl.depthRange(0, 1);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    r.render(this.scene, this.camera);
    r.resetState();

    this.cb.onFrame(dt);
    if (this.ride) {
      const t = clock.now();
      queueMicrotask(() => this.follow(t));
    }
    this.map.triggerRepaint();
  }

  private shadows(look: THREE.Vector3, zoom: number, seat: { x: number; z: number } | null) {
    const on = zoom > 14.4 && this.city.quality > 0.5;
    this.lights.sun.castShadow = on;
    this.floor.visible = on;
    if (!on) return;
    const span = this.ride?.ready ? (seat ? 130 : 180) : Math.min(1100, Math.max(170, 300 * 2 ** (16.4 - zoom)));
    // Around the vehicle on a ride. Otherwise around the middle of the view, but never so far off that the foreground has none.
    const flat = Math.hypot(look.x, look.z) || 1;
    const ahead = Math.min(span * 0.85, Math.hypot(this.eye.x, this.eye.z));
    const focus = seat ?? { x: this.eye.x + (look.x / flat) * ahead, z: this.eye.z + (look.z / flat) * ahead };
    const sh = this.lights.sun.shadow;
    // Move in whole steps of real ground, otherwise shadow edges crawl as the camera glides.
    const step = (span * 2) / 32;
    const ax = shared.uShift.value.x;
    const az = shared.uShift.value.y;
    const x = Math.round((focus.x + ax) / step) * step - ax;
    const z = Math.round((focus.z + az) / step) * step - az;
    this.lights.sun.target.position.set(x, 0, z);
    this.lights.sun.position.set(x, 0, z).addScaledVector(this.lights.dir, 1600);
    this.lights.sun.target.updateMatrixWorld();
    const cam = sh.camera;
    if (cam.right !== span) {
      cam.left = cam.bottom = -span;
      cam.right = cam.top = span;
      cam.near = 100;
      cam.far = 3400;
      cam.updateProjectionMatrix();
    }
    this.floor.position.set(x, 0.03, z);
    this.floor.scale.set(span * 2, 1, span * 2);
    (this.floor.material as THREE.ShadowMaterial).opacity = 0.42 - 0.2 * shared.uNight.value;
  }

  /** Trades detail for smoothness when the machine cannot keep up. */
  private tune(dt: number, zoom: number) {
    if (this.fixedQuality !== null || zoom < 14 || document.hidden) return;
    this.slow = this.slow * 0.98 + dt * 0.02;
    if (this.slow > 34 && this.city.quality > 0.4 && this.city.pending === 0) {
      this.city.quality -= 0.2;
      this.slow = 20;
    }
  }

  private pickAt(x: number, y: number): Pick | null {
    const c = this.map.getCanvas();
    return this.fleet.pick(x, y, c.clientWidth, c.clientHeight, this.project, this.map.getZoom());
  }

  private click(x: number, y: number) {
    if (this.dragged) return;
    const hit = this.pickAt(x, y);
    if (hit) return this.cb.onPick(hit);
    const near = this.map.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]], { layers: ['incidents', 'stations', 'stops'] })[0];
    if (near?.layer.id === 'incidents') return this.cb.onIncident(near.properties.id as string);
    if (near) return this.cb.onStop(String(near.properties.ids).split(','), near.properties.name as string, near.properties.agency as string, (near.geometry as GeoJSON.Point).coordinates as Point);
    if (!this.ride) this.cb.onPick(null);
  }

  /** Where a vehicle or plane is right now. */
  locate(p: Pick): { lon: number; lat: number; alt: number; heading: number; size: number; v?: Vehicle; a?: Aircraft } | null {
    if (p.kind === 'vehicle') {
      const v = this.fleet.vehicles.get(p.id);
      if (!v || (!v.lon && !v.lat)) return null;
      const heading = ((Math.atan2(v.dx, -v.dz) * 180) / Math.PI + 360) % 360;
      const mid = v.mode === 'bus' ? this.fleet.point(v, v.d - v.consist.length / 2) : { lon: v.lon, lat: v.lat, y: v.y };
      return { lon: mid.lon, lat: mid.lat, alt: mid.y, heading, size: v.consist.length, v };
    }
    const a = this.fleet.planes.get(p.id);
    return a ? { lon: a.lon, lat: a.lat, alt: a.alt, heading: a.data.track, size: a.model.span * a.scale, a } : null;
  }

  startRide(pick: Pick, view: RideView) {
    const at = this.locate(pick);
    if (!at) return;
    const again = this.ride?.pick.id === pick.id;
    this.ride = { pick, view, since: performance.now(), from: null, yaw: view === 'chase' ? 28 : 0, tilt: 0, dist: 1, heading: this.ride?.heading ?? this.trackHeading(pick) ?? at.heading, ready: false };
    this.dress();
    const c = this.map.getCenter();
    const away = Math.hypot((c.lng - at.lon) * 96, (c.lat - at.lat) * 111);
    this.map.setCenterClampedToGround(false);
    // Cab height is far below what the map allows for browsing.
    this.map.setMaxZoom(24);
    for (const h of ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'keyboard'] as const) this.map[h].disable();
    if (again || (away < 4 && this.map.getZoom() > 13)) {
      this.ride.from = this.shotNow();
      this.ride.ready = true;
      return;
    }
    const ride = this.ride;
    // Aim where it will be when the flight ends.
    this.fly({ center: [at.lon, at.lat], zoom: at.alt > 200 ? 13.6 : 16, pitch: 64, bearing: ride.heading + ride.yaw });
    this.map.once('moveend', () => {
      if (this.ride !== ride) return;
      ride.from = this.shotNow();
      ride.since = performance.now();
      ride.ready = true;
    });
  }

  /** Clears the road of map lettering during a ride, and in the cab also the line drawn along the track. */
  private dress() {
    const v = this.ride?.view;
    const show = (id: string, on: boolean) => this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    show('road-name', !v);
    for (const id of ['line', 'line-case', 'focus-stops', 'station-name', 'suburb-name', 'water-name', 'incidents']) show(id, v !== 'cab' && v !== 'window');
  }

  /** Flies somewhere in a time that suits the distance. MapLibre's own limit on duration skips the flight instead of hurrying it. */
  fly(to: { center: Point; zoom: number; pitch: number; bearing?: number }) {
    const c = this.map.getCenter();
    const km = Math.hypot((c.lng - to.center[0]) * 96, (c.lat - to.center[1]) * 111);
    const duration = Math.min(5200, 1100 + 520 * Math.log2(1 + km) + 160 * Math.abs(this.map.getZoom() - to.zoom));
    this.map.flyTo({ ...to, curve: 1.5, duration, ...(this.ride && { padding: aside() }) });
  }

  /** Direction of the line at the vehicle, for when it is too far away to have been drawn. */
  private trackHeading(p: Pick): number | null {
    const v = p.kind === 'vehicle' ? this.fleet.vehicles.get(p.id) : undefined;
    if (!v) return null;
    const a = this.fleet.point(v, v.d - 15);
    const b = this.fleet.point(v, v.d + 15);
    const dx = (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180);
    return ((Math.atan2(dx, b.lat - a.lat) * 180) / Math.PI + 360) % 360;
  }

  get riding(): Pick | null {
    return this.ride?.pick ?? null;
  }

  stopRide() {
    if (!this.ride) return;
    this.ride = null;
    this.fleet.inside = null;
    this.map.setVerticalFieldOfView(36.87);
    this.dress();
    const c = this.map.getCenter();
    this.map.setCenterClampedToGround(true);
    for (const h of ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'keyboard'] as const) this.map[h].enable();
    this.map.jumpTo({ center: c, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
    this.map.setMaxZoom(19.5);
    this.map.easeTo({ pitch: Math.min(62, this.map.getPitch()), zoom: Math.min(16.6, this.map.getZoom()), duration: 700 });
    this.cb.onRideEnd();
  }

  private shotNow(): Shot {
    const f = this.frame;
    const at = (x: number, z: number): Point => [lonOf(f.mx + x / f.scale), latOf(f.my + z / f.scale)];
    const look = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2).negate();
    const d = Math.min(3000, this.eye.y / Math.max(0.05, -look.y));
    return { eye: at(this.eye.x, this.eye.z), eyeAlt: this.eye.y, aim: at(this.eye.x + look.x * d, this.eye.z + look.z * d), aimAlt: this.eye.y + look.y * d };
  }

  private follow(t0: number) {
    const r = this.ride;
    if (!r?.ready || !this.map.style) return;
    // This moment is what the next frame draws, for the camera and for everything that moves.
    this.fleet.t = t0;
    this.fleet.wall = performance.now();
    const v = r.pick.kind === 'vehicle' ? this.fleet.vehicles.get(r.pick.id) : undefined;
    if (v) this.fleet.advance(v, this.frame);
    const plane = r.pick.kind === 'plane' ? this.fleet.planes.get(r.pick.id) : undefined;
    if (plane) this.fleet.glide(plane);
    const at = this.locate(r.pick);
    if (!at) return this.stopRide();
    r.heading += angle(r.heading, at.heading) * 0.045;
    const shot = this.shot(r, at);
    const t = Math.min(1, (performance.now() - r.since) / 1500);
    if (t < 1 && r.from) {
      const e = ease(t);
      const mix = (a: number, b: number) => a + (b - a) * e;
      const mp = (a: Point, b: Point): Point => [mix(a[0], b[0]), mix(a[1], b[1])];
      Object.assign(shot, { eye: mp(r.from.eye, shot.eye), aim: mp(r.from.aim, shot.aim), eyeAlt: mix(r.from.eyeAlt, shot.eyeAlt), aimAlt: mix(r.from.aimAlt, shot.aimAlt) });
    }
    // Step inside once the camera has arrived there.
    const indoors = r.view === 'cab' || r.view === 'window';
    const jet = plane && cabinScale(plane) > 0 ? plane : undefined;
    const seat = !indoors ? null : v ? (r.view === 'cab' ? v.consist.cab : v.consist.seat) : jet ? (r.view === 'cab' ? PLANE_CAB : PLANE_SEAT) : null;
    this.fleet.inside = seat && t > 0.93 ? { id: r.pick.id, seat, scale: jet && cabinScale(jet) } : null;
    this.lens(seat ? 58 : r.view === 'chase' ? 44 : 37);
    const o = this.map.calculateCameraOptionsFromTo(new LngLat(...shot.eye), shot.eyeAlt, new LngLat(...shot.aim), shot.aimAlt);
    this.map.jumpTo({ ...o, pitch: Math.min(85, o.pitch ?? 60), padding: this.fleet.inside ? { top: 0, bottom: 0, left: 0, right: 0 } : aside() });
  }

  /** The wider view people have from inside than through a map. */
  private lens(degrees: number) {
    const now = this.map.getVerticalFieldOfView();
    if (Math.abs(now - degrees) > 0.05) this.map.setVerticalFieldOfView(Math.abs(now - degrees) < 0.6 ? degrees : now + (degrees - now) * 0.12);
  }

  /** From a seat inside: the eye is fixed to the car, and looks along it unless the rider turns their head. */
  private gaze(r: NonNullable<World['ride']>, v: Vehicle | Aircraft, seat: Seat): { eye: THREE.Vector3; look: THREE.Vector3 } {
    const m = new THREE.Matrix4();
    if ('alt' in v) this.fleet.attitude(v, this.frame, m, cabinScale(v));
    else {
      const p = this.fleet.place(v, this.frame, seat.unit);
      pose(m, p.x, p.y, p.z, p.dx, p.dy, p.dz);
    }
    const eye = new THREE.Vector3(seat.at + seat.eye[0], seat.eye[1], seat.eye[2]).applyMatrix4(m);
    const cab = r.view === 'cab';
    const yaw = ((cab ? r.yaw : r.yaw + ('alt' in v ? 82 : 58)) * Math.PI) / 180;
    const drop = Math.tan(((cab ? 8.5 : 7) - r.tilt * 0.6) * (Math.PI / 180));
    // The map cannot look up, so neither does the rider: five degrees below level is the limit.
    const look = new THREE.Vector3(Math.cos(yaw), -Math.max(0.088, drop), Math.sin(yaw)).transformDirection(m);
    look.y = Math.min(look.y, -0.088);
    return { eye, look: look.normalize() };
  }

  private inside(r: NonNullable<World['ride']>, v: Vehicle | Aircraft, seat: Seat): Shot {
    const { eye, look } = this.gaze(r, v, seat);
    const f = this.frame;
    const at = (x: number, z: number): Point => [lonOf(f.mx + x / f.scale), latOf(f.my + z / f.scale)];
    return { eye: at(eye.x, eye.z), eyeAlt: eye.y, aim: at(eye.x + look.x * 20, eye.z + look.z * 20), aimAlt: eye.y + look.y * 20 };
  }

  private shot(r: NonNullable<World['ride']>, at: NonNullable<ReturnType<World['locate']>>): Shot {
    const p: Point = [at.lon, at.lat];
    const h = r.heading + r.yaw;
    const bus = at.v?.mode === 'bus';
    if (at.v && (r.view === 'cab' || r.view === 'window')) return this.inside(r, at.v, r.view === 'cab' ? at.v.consist.cab : at.v.consist.seat);
    if (at.a && cabinScale(at.a) > 0 && (r.view === 'cab' || r.view === 'window')) return this.inside(r, at.a, r.view === 'cab' ? PLANE_CAB : PLANE_SEAT);
    if (r.view === 'cab') {
      const nose = at.a ? at.size * 0.55 + 3 : at.size / 2 + 1.2;
      const y = at.alt + (at.a ? 4.5 : bus ? 2.3 : 3);
      const eye = offset(p, at.heading, nose);
      return { eye, eyeAlt: y, aim: offset(eye, h, 60), aimAlt: Math.max(0.2, y - 5 + r.tilt * 0.4) };
    }
    if (r.view === 'window') {
      const eye = offset(p, at.heading + 90, at.a ? at.size * 0.12 + 2 : 2.4);
      const y = at.alt + (at.a ? 4 : 2.7);
      return { eye, eyeAlt: y, aim: offset(eye, h + 62, 60), aimAlt: Math.max(0.2, y - (at.a ? 14 : 4) + r.tilt * 0.4) };
    }
    if (r.view === 'above') return { eye: offset(p, r.yaw + 180, 22 * r.dist), eyeAlt: at.alt + Math.max(150, at.size * 1.9) * r.dist, aim: p, aimAlt: at.alt };
    const back = (at.a ? at.size * 1.9 + 12 : bus ? 33 : 24 + at.size * 0.62) * r.dist;
    const pitch = ((at.a ? 11 : 19) + r.tilt) * (Math.PI / 180);
    return { eye: offset(p, h + 180, back * Math.cos(pitch)), eyeAlt: at.alt + 2 + back * Math.sin(pitch), aim: offset(p, h, bus ? 0 : 6), aimAlt: at.alt + (at.a ? 4 : 3) };
  }

  private dragged = false;

  /** While riding, dragging swings the camera around the vehicle and the wheel moves it closer. */
  private steer(el: HTMLElement) {
    const held = new Map<number, [number, number]>();
    let pinch = 0;
    el.addEventListener('pointerdown', (e) => {
      this.dragged = false;
      if (this.ride) held.set(e.pointerId, [e.clientX, e.clientY]);
    });
    window.addEventListener('pointermove', (e) => {
      const p = held.get(e.pointerId);
      const r = this.ride;
      if (!p || !r) return;
      const dx = e.clientX - p[0];
      const dy = e.clientY - p[1];
      if (Math.hypot(dx, dy) > 3) this.dragged = true;
      held.set(e.pointerId, [e.clientX, e.clientY]);
      if (held.size === 2) {
        const [a, b] = [...held.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) r.dist = Math.min(8, Math.max(0.45, (r.dist * pinch) / d));
        pinch = d;
        return;
      }
      r.yaw += dx * (r.view === 'chase' ? 0.32 : -0.2);
      r.tilt = Math.min(62, Math.max(r.view === 'chase' ? -15 : -50, r.tilt + dy * 0.22));
    });
    const up = (e: PointerEvent) => {
      held.delete(e.pointerId);
      pinch = 0;
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener(
      'wheel',
      (e) => {
        if (!this.ride) return;
        e.preventDefault();
        this.ride.dist = Math.min(8, Math.max(0.45, this.ride.dist * Math.exp(e.deltaY * 0.0012)));
      },
      { passive: false },
    );
  }

  home() {
    this.map.fitBounds(HOME.bounds, { padding: framing(), pitch: 0, bearing: 0, duration: 2600 });
  }
}

/** Size of the cabin compared with an airliner's. Zero for small propeller planes and helicopters, which have none. */
function cabinScale(a: Aircraft): number {
  return a.model.model === 'airliner' ? a.scale : a.model.model === 'smallJet' ? 0.5 : 0;
}

/** What the panel and the timeline cover during a ride. The vehicle sits in the middle of the rest. */
function aside() {
  return innerWidth < 760 ? { top: 100, bottom: 330, left: 0, right: 0 } : { top: 0, bottom: 100, left: 0, right: 340 };
}

/** Space the interface takes from each edge, so the state sits in what is left. */
function framing() {
  return innerWidth < 760 ? { top: 170, bottom: 130, left: 10, right: 10 } : { top: 24, bottom: 130, left: 300, right: 40 };
}
