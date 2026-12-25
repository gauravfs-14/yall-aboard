import * as THREE from 'three';
import type { Panel } from './models.ts';

const ROWS = 32;
const W = 512;
const H = 32;
const MAX = 48;

/** Lit destination signs on the front of nearby vehicles, with the route and where it goes. */
export class Signs {
  readonly mesh: THREE.InstancedMesh;
  private canvas = document.createElement('canvas');
  private texture: THREE.CanvasTexture;
  private rows = new Map<string, number>();
  private row = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1);
  private n = 0;
  private local = new THREE.Matrix4();

  constructor() {
    this.canvas.width = W;
    this.canvas.height = H * ROWS;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    // A panel in the plane across the vehicle, facing forward.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0, 0.5, -0.5], 3));
    // Read from the front, the text starts on the vehicle's right.
    g.setAttribute('uv', new THREE.Float32BufferAttribute([1, 1, 0, 1, 0, 0, 1, 0], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('row', this.row.setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { uText: { value: this.texture } },
      vertexShader: `attribute float row; varying vec2 vUv; varying float vRow; void main(){ vUv = uv; vRow = row; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; varying float vRow; uniform sampler2D uText;
        void main(){
          vec2 dots = vUv * vec2(160.0, 20.0);
          vec2 at = (floor(dots) + 0.5) / vec2(160.0, 20.0);
          float w = max(fwidth(dots.x), fwidth(dots.y));
          float near = 1.0 - smoothstep(0.25, 0.7, w);
          vec2 uv = mix(vUv, at, near);
          float lit = texture2D(uText, vec2(uv.x, (vRow + clamp(uv.y, 0.02, 0.98)) / ${ROWS}.0)).r;
          float bulb = mix(1.0, smoothstep(0.52, 0.3, length(fract(dots) - 0.5)) * 1.25, near);
          gl_FragColor = vec4(mix(vec3(0.02), vec3(1.0, 0.62, 0.12), smoothstep(0.3, 0.6, lit) * bulb), 1.0);
        }`,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(g, m, MAX);
    this.mesh.frustumCulled = false;
  }

  begin() {
    this.n = 0;
  }

  add(car: THREE.Matrix4, [x, y, w, h, lean]: Panel, route: string, to: string) {
    if (this.n >= MAX) return;
    this.local.set(1, -lean * h, 0, x, 0, h, 0, y, 0, 0, w, 0, 0, 0, 0, 1).premultiply(car);
    this.mesh.setMatrixAt(this.n, this.local);
    this.row.setX(this.n++, this.rowOf(route, to));
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = this.row.needsUpdate = true;
  }

  private rowOf(route: string, to: string): number {
    const key = `${route}|${to}`;
    let i = this.rows.get(key);
    if (i !== undefined) return i;
    // Full: start over. Signs still in view are drawn again within the same frame or the next.
    if (this.rows.size >= ROWS) this.rows.clear();
    i = this.rows.size;
    this.rows.set(key, i);
    const c = this.canvas.getContext('2d')!;
    c.fillStyle = '#000';
    c.fillRect(0, i * H, W, H);
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.font = '800 27px "Overpass Variable", sans-serif';
    const wide = Math.min(150, c.measureText(route).width);
    c.font = '700 25px "Overpass Variable", sans-serif';
    const left = Math.max(8, (W - wide - 18 - c.measureText(to).width) / 2);
    c.font = '800 27px "Overpass Variable", sans-serif';
    c.fillText(route, left, i * H + H / 2 + 2, 150);
    const x = left + wide + 18;
    c.font = '700 25px "Overpass Variable", sans-serif';
    c.fillText(to, x, i * H + H / 2 + 2, W - x - 6);
    this.texture.needsUpdate = true;
    return i;
  }
}
