import * as THREE from 'three';
import type { CityRequest, CityTile } from './city.worker.ts';
import CityWorker from './city.worker.ts?worker';
import { latOf, lonOf, mercX, mercY, type Frame } from './frame.ts';
import { furniture } from './furniture.ts';
import { glowMaterial, groundMaterial, lampMaterial, material, shared, waterMaterial } from './light.ts';
import { streets } from '../source.ts';
import type { Surface } from './streets.ts';

const Z = 14;
const N = 2 ** Z;

interface Loaded {
  group: THREE.Group;
  trees: THREE.InstancedMesh[];
  /** Only drawn after dark. */
  lamps: THREE.Object3D[];
  /** Only drawn close by. */
  small: THREE.Object3D[];
  counts: number[];
  mx: number;
  my: number;
  scale: number;
  used: number;
}

type Species = 'oak' | 'pine' | 'palm' | 'scrub';

/** Low-poly trees. Texas has pines in the east, palms on the coast and mesquite in the west. */
function treeGeometry(kind: Species): THREE.BufferGeometry {
  const p: number[] = [], n: number[] = [], c: number[] = [];
  const add = (g: THREE.BufferGeometry, tint: (y: number, k: number) => [number, number, number], smooth: [number, number, number] | null) => {
    const q = g.index ? g.toNonIndexed() : g;
    const a = q.getAttribute('position');
    const b = q.getAttribute('normal');
    for (let i = 0; i < a.count; i++) {
      p.push(a.getX(i), a.getY(i), a.getZ(i));
      if (smooth) {
        const v = new THREE.Vector3(a.getX(i) - smooth[0], (a.getY(i) - smooth[1]) * 1.3, a.getZ(i) - smooth[2]).normalize();
        n.push(v.x, v.y, v.z);
      } else n.push(b.getX(i), b.getY(i), b.getZ(i));
      c.push(...tint(a.getY(i), Math.floor(i / 3)));
    }
  };
  const trunk = (h: number, r: number) => add(new THREE.CylinderGeometry(r * 0.7, r, h, 5, 1, true).translate(0, h / 2, 0), () => [0.36, 0.29, 0.23], null);
  const blob = (r: number, x: number, y: number, z: number, sy: number, base: [number, number, number]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const a = g.getAttribute('position');
    for (let i = 0; i < a.count; i++) {
      const s = 1 + 0.16 * Math.sin(a.getX(i) * 7.1 + a.getY(i) * 5.3 + a.getZ(i) * 9.7);
      a.setXYZ(i, a.getX(i) * s + x, a.getY(i) * s * sy + y, a.getZ(i) * s + z);
    }
    add(g, (yy, k) => {
      const t = 0.72 + 0.4 * Math.min(1, Math.max(0, (yy - y) / (r * sy) + 0.5)) + ((k * 37) % 11) * 0.012;
      return [base[0] * t, base[1] * t, base[2] * t];
    }, [x, y, z]);
  };
  if (kind === 'oak') {
    trunk(3, 0.35);
    blob(3.3, 0.3, 5.2, 0, 0.8, [0.36, 0.45, 0.22]);
    blob(2.3, -2, 4.4, 1, 0.75, [0.33, 0.42, 0.2]);
  } else if (kind === 'pine') {
    trunk(7, 0.3);
    blob(2.2, 0, 9.4, 0, 1.7, [0.24, 0.36, 0.2]);
  } else if (kind === 'scrub') {
    trunk(1.2, 0.2);
    blob(1.9, 0, 2.2, 0, 0.7, [0.45, 0.48, 0.3]);
  } else {
    trunk(8, 0.24);
    for (let i = 0; i < 9; i++) {
      const g = new THREE.PlaneGeometry(0.7, 3.2, 1, 3).rotateX(-Math.PI / 2);
      const a = g.getAttribute('position');
      for (let k = 0; k < a.count; k++) a.setXYZ(k, a.getX(k), 8.2 - ((a.getZ(k) + 1.6) / 3.2) ** 2 * 1.7, a.getZ(k) + 1.6);
      add(g.rotateY((i / 9) * Math.PI * 2), () => [0.35, 0.47, 0.22], [0, 5, 0]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return g;
}

function speciesAt(lon: number, lat: number): Species[] {
  if (lat < 27.6 || (lat < 29.45 && lon > -95.2)) return ['palm', 'oak'];
  if (lon > -95.6 && lat > 29.7) return ['pine', 'oak'];
  if (lon < -100) return ['scrub', 'oak'];
  return ['oak', 'scrub'];
}

/** Keeps the 3D city around the camera: requests tiles, turns answers into meshes, drops what is far away. */
export class City {
  readonly group = new THREE.Group();
  private tiles = new Map<string, Loaded>();
  private asked = new Set<string>();
  private failed = new Set<string>();
  private workers: Worker[];
  private next = 0;
  private url: string | null = null;
  private walls = material('facade');
  private plant = material('plant');
  readonly water = waterMaterial();
  private ground = [0, 1, 2].map((c) => groundMaterial(c, false));
  private raised = [0, 1, 2].map((c) => groundMaterial(c, true));
  private works = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private lampGlow = lampMaterial();
  readonly halo = glowMaterial();
  private lampQuad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private species = new Map<Species, THREE.BufferGeometry>();
  private tick = 0;
  /** 1 is full detail. The renderer lowers it when frames take too long. */
  quality = 1;
  /** Places where a landmark model replaces the mapped building: lon, lat, radius in metres. */
  clear: [number, number, number][] = [];
  /** Bus stops: lon, lat. The city waits for them, because their poles are built with the streets. */
  stops: [number, number][] | null = null;

  constructor() {
    this.workers = Array.from({ length: 2 }, () => {
      const w = new CityWorker();
      w.onmessage = (e: MessageEvent<CityTile | { key: string; error: string }>) => this.receive(e.data);
      return w;
    });
    // The planet file has a dated name that changes with every weekly build.
    fetch('https://tiles.openfreemap.org/planet')
      .then((r) => r.json())
      .then((j: { tiles: string[] }) => (this.url = j.tiles[0]))
      .catch(() => console.warn('3D buildings are unavailable: the tile index did not load.'));
  }

  update(frame: Frame, focus: { x: number; z: number }, zoom: number) {
    const on = zoom > 13.6 && this.url !== null;
    this.group.visible = on;
    if (!on) return;
    this.tick++;
    const fx = (frame.mx + focus.x / frame.scale) * N;
    const fy = (frame.my + focus.z / frame.scale) * N;
    const reach = this.quality > 0.6 ? 2 : 1;
    if (this.tick % 6 === 1) {
      const want: [number, number, number][] = [];
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const x = Math.floor(fx) + dx;
          const y = Math.floor(fy) + dy;
          const d = Math.hypot(x + 0.5 - fx, y + 0.5 - fy);
          if (d < reach + 0.35) want.push([x, y, d]);
        }
      }
      want.sort((a, b) => a[2] - b[2]);
      for (const [x, y] of want) this.request(x, y);
    }
    for (const [key, t] of this.tiles) {
      const d = Math.hypot(t.mx * N + 0.5 - fx, t.my * N + 0.5 - fy);
      if (d > reach + 2.5) {
        this.drop(key, t);
        continue;
      }
      t.group.visible = d < reach + 0.9;
      t.group.position.set((t.mx - frame.mx) * frame.scale, 0, (t.my - frame.my) * frame.scale);
      t.group.scale.setScalar(frame.scale / t.scale);
      for (const l of t.lamps) l.visible = shared.uNight.value > 0.2;
      for (const l of t.small) l.visible = d < 1.4;
      const share = Math.min(1, Math.max(0.12, 1.25 - d * 0.45)) * this.quality;
      t.trees.forEach((m, i) => (m.count = Math.ceil(t.counts[i] * share)));
    }
  }

  /** True once the streets around the camera are there, so the flat roads of the map can step back. */
  ready(frame: Frame): boolean {
    return this.group.visible && this.tiles.has(`${Math.floor(frame.mx * N)}/${Math.floor(frame.my * N)}`);
  }

  get pending(): number {
    return this.asked.size;
  }

  private request(x: number, y: number) {
    const key = `${x}/${y}`;
    if (this.tiles.has(key) || this.asked.has(key) || this.failed.has(key) || this.asked.size > 6 || !this.url || !this.stops) return;
    this.asked.add(key);
    const lon = lonOf((x + 0.5) / N);
    const lat = latOf((y + 0.5) / N);
    const scale = 40075016.686 * Math.cos((lat * Math.PI) / 180);
    const clear = this.clear
      .map(([a, b, r]): [number, number, number] => [(mercX(a) - x / N) * scale, (mercY(b) - y / N) * scale, r])
      .filter(([a, b]) => a > -400 && b > -400 && a < 3000 && b < 3000);
    const stops = this.stops
      .map(([a, b]): [number, number] => [(mercX(a) - x / N) * scale, (mercY(b) - y / N) * scale])
      .filter(([a, b]) => a >= 0 && b >= 0 && a < scale / N && b < scale / N);
    const req: CityRequest = { key, url: this.url.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)), size: scale / N, lon, lat, clear, streets: streets(key), stops };
    this.workers[this.next++ % this.workers.length].postMessage(req);
  }

  private receive(t: CityTile | { key: string; error: string }) {
    this.asked.delete(t.key);
    if ('error' in t) {
      // Leave it alone for a while, so a missing tile is not requested sixty times a second.
      this.failed.add(t.key);
      setTimeout(() => this.failed.delete(t.key), 8000);
      return;
    }
    const [x, y] = t.key.split('/').map(Number);
    const lat = latOf((y + 0.5) / N);
    const lon = lonOf((x + 0.5) / N);
    const group = new THREE.Group();
    if (t.index.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(t.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(t.normal, 4, true));
      g.setAttribute('color', new THREE.BufferAttribute(t.color, 4, true));
      g.setAttribute('facade', new THREE.BufferAttribute(t.facade, 4));
      g.setIndex(new THREE.BufferAttribute(t.index, 1));
      const m = new THREE.Mesh(g, this.walls);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    if (t.waterIndex.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(t.water, 3));
      g.setIndex(new THREE.BufferAttribute(t.waterIndex, 1));
      const m = new THREE.Mesh(g, this.water);
      m.renderOrder = -5;
      group.add(m);
    }
    const { flat, high, solid, lamps: posts, signals, signs, poles, parked } = t.streets;
    const layer = (p: Surface, mat: THREE.Material, order: number) => {
      if (!p.index.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
      g.setAttribute('data', new THREE.BufferAttribute(p.data, 4));
      g.setIndex(new THREE.BufferAttribute(p.index, 1));
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.renderOrder = order;
      group.add(m);
      return m;
    };
    flat.forEach((p, i) => layer(p, this.ground[i], -3.9 + i * 0.1));
    high.forEach((p, i) => {
      const m = layer(p, this.raised[i], i === 2 ? -3.4 : 0);
      if (m && i === 1) m.castShadow = true;
    });
    if (solid.index.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(solid.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(solid.normal, 4, true));
      g.setAttribute('color', new THREE.BufferAttribute(solid.color, 4, true));
      g.setIndex(new THREE.BufferAttribute(solid.index, 1));
      const m = new THREE.Mesh(g, this.works);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    const small = furniture(posts, signals, signs, poles, parked);
    if (small.length) group.add(...small);
    const lamps: THREE.Object3D[] = [];
    if (posts.length) {
      const n = posts.length / 5;
      const pools = new Float32Array(n * 3);
      const heads = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const [px, py, pz, h, arm] = posts.subarray(i * 5, i * 5 + 5);
        const hx = px + Math.sin(h) * (arm + 0.3), hz = pz - Math.cos(h) * (arm + 0.3);
        pools.set([hx, py, hz], i * 3);
        heads.set([hx, py + 8.66, hz], i * 3);
      }
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', this.lampQuad.getAttribute('position'));
      g.setIndex(this.lampQuad.getIndex());
      g.setAttribute('at', new THREE.InstancedBufferAttribute(pools, 3));
      g.instanceCount = n;
      const pool = new THREE.Mesh(g, this.lampGlow);
      pool.frustumCulled = false;
      pool.renderOrder = -3;
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.BufferAttribute(heads, 3));
      const halo = new THREE.Points(hg, this.halo);
      halo.renderOrder = 5;
      lamps.push(pool, halo);
      group.add(pool, halo);
    }
    const kinds = speciesAt(lon, lat);
    const split: number[][] = kinds.map(() => []);
    for (let i = 0; i < t.trees.length; i += 4) split[t.trees[i + 3] < 0.68 ? 0 : 1].push(i);
    const trees: THREE.InstancedMesh[] = [];
    const counts: number[] = [];
    const M = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    kinds.forEach((kind, k) => {
      if (!split[k].length) return;
      let g = this.species.get(kind);
      if (!g) this.species.set(kind, (g = treeGeometry(kind)));
      const mesh = new THREE.InstancedMesh(g, this.plant, split[k].length);
      split[k].forEach((i, j) => {
        const s = t.trees[i + 2];
        const seed = t.trees[i + 3];
        M.compose(new THREE.Vector3(t.trees[i], 0, t.trees[i + 1]), q.setFromAxisAngle(up, seed * 40), new THREE.Vector3(s, s * (0.85 + ((seed * 13) % 1) * 0.35), s));
        mesh.setMatrixAt(j, M);
        const v = 0.82 + ((seed * 29) % 1) * 0.36;
        mesh.setColorAt(j, color.setRGB(v * 1.02, v, v * 0.92));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      trees.push(mesh);
      counts.push(split[k].length);
      group.add(mesh);
    });
    this.group.add(group);
    this.tiles.set(t.key, { group, trees, lamps, small, counts, mx: x / N, my: y / N, scale: 40075016.686 * Math.cos((lat * Math.PI) / 180), used: this.tick });
  }

  private drop(key: string, t: Loaded) {
    this.group.remove(t.group);
    t.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      else if (o instanceof THREE.Mesh || o instanceof THREE.Points) o.geometry.dispose();
    });
    this.tiles.delete(key);
  }
}
