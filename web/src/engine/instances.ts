import * as THREE from 'three';
import { material } from './light.ts';
import { modelGeometry, type ModelName } from './models.ts';

/** One instanced mesh per vehicle model, refilled every frame. */
export class Instances {
  readonly group = new THREE.Group();
  private pools = new Map<ModelName, { mesh: THREE.InstancedMesh; tint: THREE.InstancedBufferAttribute; n: number }>();
  private mat: THREE.MeshLambertMaterial;
  private limit: number;
  private ghost: boolean;

  /** A ghost pool shows through the ground, for trains in tunnels. */
  constructor(limit = 400, ghost = false) {
    this.limit = limit;
    this.ghost = ghost;
    this.mat = material('model', ghost ? { transparent: true, opacity: 0.6, depthTest: false } : {});
  }

  begin() {
    for (const p of this.pools.values()) p.n = 0;
  }

  add(model: ModelName, m: THREE.Matrix4, tint: THREE.Color) {
    let p = this.pools.get(model);
    if (!p) {
      const g = modelGeometry(model).clone();
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(this.limit * 3), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('tint', attr);
      const mesh = new THREE.InstancedMesh(g, this.mat, this.limit);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = !this.ghost;
      if (this.ghost) mesh.renderOrder = 30;
      this.group.add(mesh);
      this.pools.set(model, (p = { mesh, tint: attr, n: 0 }));
    }
    if (p.n >= this.limit) return;
    p.mesh.setMatrixAt(p.n, m);
    p.tint.setXYZ(p.n, tint.r, tint.g, tint.b);
    p.n++;
  }

  end() {
    for (const p of this.pools.values()) {
      p.mesh.count = p.n;
      p.mesh.visible = p.n > 0;
      p.mesh.instanceMatrix.needsUpdate = true;
      p.tint.needsUpdate = true;
    }
  }
}

const fwd = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
const right = new THREE.Vector3();
const upp = new THREE.Vector3();

/** Matrix for a model whose nose points along (dx, dy, dz). */
export function pose(out: THREE.Matrix4, x: number, y: number, z: number, dx: number, dy: number, dz: number, scale = 1, roll = 0): THREE.Matrix4 {
  fwd.set(dx, dy, dz).normalize();
  right.crossVectors(fwd, up).normalize();
  upp.crossVectors(right, fwd);
  if (roll) {
    const c = Math.cos(roll);
    const s = Math.sin(roll);
    const rx = right.x * c + upp.x * s, ry = right.y * c + upp.y * s, rz = right.z * c + upp.z * s;
    upp.set(upp.x * c - right.x * s, upp.y * c - right.y * s, upp.z * c - right.z * s);
    right.set(rx, ry, rz);
  }
  out.makeBasis(fwd, upp, right);
  if (scale !== 1) out.scale(right.set(scale, scale, scale));
  out.setPosition(x, y, z);
  return out;
}

/** Colours in models are plain sRGB numbers. The shader converts them, so three must not. */
export function plain(hex: string): THREE.Color {
  const c = new THREE.Color();
  c.r = parseInt(hex.slice(1, 3), 16) / 255;
  c.g = parseInt(hex.slice(3, 5), 16) / 255;
  c.b = parseInt(hex.slice(5, 7), 16) / 255;
  return c;
}
