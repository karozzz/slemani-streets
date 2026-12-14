import {
  BufferGeometry,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { attribute, mix, texture, uv } from 'three/tsl';
import { WORLD_SIGNS, type WorldSignsConfig } from '../../content/worldSigns';
import { trafficPlateY } from '../factories/createTrafficVehicleGeometry';
import type { TrafficModel } from '../systems/TrafficSystem';
import { signAtlas } from './SignAtlas';
import { SIGN_LAYOUT, plateItem, uvRect } from './worldSigns';

const euler = new Euler(0, 0, 0, 'YXZ');
const quat = new Quaternion();
const lift = new Vector3();
const scaleV = new Vector3();
const posV = new Vector3();

/**
 * The plate batch's matrix for a car drawn at (x, y, z) with `yaw`, `pitch` and `scale` by the crowd shader (scale,
 * then pitch about X, then yaw about Y): the unit plate quads at z = ±0.5 land `span / 2` before and behind the car's
 * centre, `plateY` metres up in the car's frame.
 */
export function plateMatrix(
  out: Matrix4,
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
  scale: number,
  plateY: number,
  span: number,
): Matrix4 {
  quat.setFromEuler(euler.set(pitch, yaw, 0, 'YXZ'));
  lift.set(0, plateY * scale, 0).applyQuaternion(quat);
  return out.compose(posV.set(x + lift.x, y + lift.y, z + lift.z), quat, scaleV.set(scale, scale, scale * span));
}

/** A stable plate per car from its packed body colour (the colour moves with the car when slots are compacted). */
export const plateFor = (packedColour: number, count: number): number =>
  (Math.imul(Math.floor(packedColour), 0x9e3779b1) >>> 0) % count;

/** Front quad faces -Z (the cars' forward), rear quad +Z; both read left to right from outside the car. */
function plateGeometry(hw: number, hh: number): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  for (const side of [-1, 1]) {
    // Seen from outside, the viewer's right is -X at the front (side -1) and +X at the rear.
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      pos.push(-side * hw * (1 - 2 * u), hh * (2 * v - 1), side * 0.5);
      nrm.push(0, 0, side);
      uvs.push(u, v);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

/**
 * Licence plates for every traffic car in one instanced draw: each frame (after the batches are interpolated) it
 * copies the traffic instances' poses into plate matrices and picks each car's plate from the world-sign atlas.
 */
export class TrafficPlates {
  readonly mesh: InstancedMesh;
  private readonly rects: InstancedBufferAttribute;
  private readonly plateRects: ReadonlyArray<readonly [number, number, number, number]>;
  private readonly plateYs: readonly number[];
  private readonly matrix = new Matrix4();

  constructor(
    private readonly models: readonly TrafficModel[],
    private readonly cfg: WorldSignsConfig = WORLD_SIGNS,
  ) {
    const capacity = models.reduce((n, m) => n + m.batch.capacity, 0);
    const geometry = plateGeometry(...cfg.plates.halfSize);
    this.rects = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.rects.setUsage(DynamicDrawUsage);
    geometry.setAttribute('iPlateUv', this.rects);
    const material = new MeshStandardNodeMaterial({ name: 'traffic_plates', roughness: 0.6, metalness: 0 });
    const tex = signAtlas(cfg).texture;
    if (tex) {
      const r = attribute('iPlateUv', 'vec4');
      material.colorNode = texture(tex, mix(r.xy, r.zw, uv()));
    }
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.name = 'trafficPlates';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.plateRects = Array.from({ length: cfg.plates.count }, (_, i) => uvRect(SIGN_LAYOUT, plateItem(i)));
    this.plateYs = models.map((m) => trafficPlateY(m.model));
  }

  /** Off on the low tier: hidden and not updated. */
  set enabled(on: boolean) {
    this.mesh.visible = on;
  }

  /** Call after `InstanceBatch.interpolateAll`, so the plates sit on the drawn (interpolated) cars. */
  update(): void {
    if (!this.mesh.visible) return;
    const span = 2 * this.cfg.plates.standoff;
    const rects = this.rects.array as Float32Array;
    let n = 0;
    this.models.forEach((m, k) => {
      const t = m.batch.transform.array as Float32Array;
      const p = m.batch.params.array as Float32Array;
      const c = m.batch.colA.array as Float32Array;
      const plateY = this.plateYs[k] ?? 0;
      for (let i = 0; i < m.batch.count; i++, n++) {
        const j = i * 4;
        plateMatrix(
          this.matrix,
          t[j] ?? 0,
          t[j + 1] ?? 0,
          t[j + 2] ?? 0,
          t[j + 3] ?? 0,
          p[j + 3] ?? 0,
          p[j] ?? 1,
          plateY,
          m.length + span,
        );
        this.mesh.setMatrixAt(n, this.matrix);
        const r = this.plateRects[plateFor(c[j] ?? 0, this.plateRects.length)];
        if (r) rects.set(r, n * 4);
      }
    });
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.rects.needsUpdate = true;
  }
}
