import * as THREE from 'three';
import { cumulative, decodeLine, segmentAt, type LngLat } from '../../../shared/geo.ts';
import type { RoadSpeed } from '../../../shared/types.ts';
import { clock } from './clock.ts';
import type { Frame } from './frame.ts';
import { plain, pose, type Instances } from './instances.ts';
import type { ModelName } from './models.ts';

const PAINTS = ['#e9eaea', '#f5f5f3', '#1b1d20', '#3b3f45', '#8c9196', '#a81f24', '#27467a', '#b8b2a4', '#4b2e25', '#5d6b57'].map(plain);

export function speedColor(mph: number): string {
  if (mph >= 55) return '#2fa36b';
  if (mph >= 40) return '#e3b11d';
  if (mph >= 25) return '#ea7623';
  return '#c81e3a';
}

interface Road {
  line: LngLat[];
  h: Float32Array;
  lanes: number[] | null;
  cum: number[];
  length: number;
  mph: number;
  box: [number, number, number, number];
  seed: number;
}

/**
 * Cars on the highways TxDOT measures. The speed is real. The cars are not: they are spaced the way
 * drivers space themselves at that speed, so a jam looks like a jam.
 */
export class Traffic {
  private roads: Road[] = [];

  set(list: RoadSpeed[]) {
    this.roads = list.map((r, i) => {
      const line = decodeLine(r.line, 6);
      const cum = cumulative(line);
      const lons = line.map((p) => p[0]);
      const lats = line.map((p) => p[1]);
      const h = new Float32Array(line.length);
      if (r.h && r.h.length === line.length) for (let k = 0; k < h.length; k++) h[k] = r.h[k] / 10;
      return { line, h, lanes: r.lanes?.length === line.length ? r.lanes : null, cum, length: cum[cum.length - 1], mph: r.mph, seed: i * 977, box: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] };
    });
  }

  draw(frame: Frame, center: LngLat, eye: THREE.Vector3, zoom: number, out: Instances, quality: number) {
    if (zoom < 14) return;
    const reach = 1500 * quality;
    const deg = reach / 95000;
    const m = new THREE.Matrix4();
    const t = clock.now();
    // Fewer people drive at 3 am than at 5 pm.
    const hour = (((t / 3600 - 6) % 24) + 24) % 24;
    const busy = 0.25 + 0.75 * Math.min(1, Math.max(0, Math.min(hour - 4.5, 23.5 - hour) / 2.5));
    let left = 700 * quality;
    for (const r of this.roads) {
      if (r.box[0] > center[0] + deg || r.box[2] < center[0] - deg || r.box[1] > center[1] + deg || r.box[3] < center[1] - deg) continue;
      const v = r.mph * 0.44704;
      const gap = (9 + v * 1.7) / busy;
      const most = r.lanes ? Math.min(6, Math.max(...r.lanes)) : 3;
      for (let lane = 0; lane < most; lane++) {
        const speed = v * (1.06 - lane * 0.07);
        const shift = (t * speed + lane * 31 + r.seed) % gap;
        const first = Math.floor((t * speed + lane * 31 + r.seed) / gap);
        const n = Math.floor(r.length / gap);
        for (let i = 0; i < n && left > 0; i++) {
          const d0 = i * gap + shift;
          if (d0 > r.length) break;
          const j = segmentAt(r.cum, d0);
          const a = r.line[j];
          if (Math.abs(a[0] - center[0]) > deg * 1.6 || Math.abs(a[1] - center[1]) > deg * 1.6) {
            // Jump ahead instead of testing every car on a forty-mile road.
            const skip = Math.floor(Math.max(0, r.cum[j + 1] - d0) / gap);
            i += skip;
            continue;
          }
          const id = Math.abs(Math.imul(first - i, 2654435761) + lane * 7919 + r.seed);
          const d = Math.min(r.length, d0 + ((id % 97) / 97 - 0.5) * gap * 0.45);
          const k = segmentAt(r.cum, d);
          const p = r.line[k];
          const q = r.line[k + 1];
          const f = Math.min(1, Math.max(0, (d - r.cum[k]) / Math.max(0.01, r.cum[k + 1] - r.cum[k])));
          const x0 = frame.x(p[0]), z0 = frame.z(p[1]), x1 = frame.x(q[0]), z1 = frame.z(q[1]);
          let dx = x1 - x0;
          let dz = z1 - z0;
          const len = Math.hypot(dx, dz) || 1;
          dx /= len;
          dz /= len;
          // Lane 0 is the fast one on the left. Where the road narrows, cars drift over with it.
          const wide = r.lanes ? r.lanes[k] + (r.lanes[k + 1] - r.lanes[k]) * f : 3;
          if (lane > wide - 0.6) continue;
          const side = (lane - (wide - 1) / 2) * 3.7;
          const y0 = r.h[k], y1 = r.h[k + 1];
          const y = y0 + (y1 - y0) * f;
          if (y < -1) continue;
          const x = x0 + (x1 - x0) * f - dz * side;
          const z = z0 + (z1 - z0) * f + dx * side;
          if (Math.hypot(x - eye.x, z - eye.z) > reach * 1.5) continue;
          const kind: ModelName = id % 13 === 0 && lane > 0 ? 'semi' : id % 5 < 2 ? 'pickup' : 'car';
          out.add(kind, pose(m, x, y + 0.03, z, dx, (y1 - y0) / len, dz), PAINTS[id % PAINTS.length]);
          left--;
        }
      }
    }
  }
}
