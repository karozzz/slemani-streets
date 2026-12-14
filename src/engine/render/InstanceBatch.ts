import {
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  type BufferGeometry,
  type Material,
} from 'three/webgpu';
import { disposeObject } from './disposeObject';

/** Packs an sRGB-ish colour (0–1 per channel) into one float (24-bit integer, exact in float32). */
export function packColor(r: number, g: number, b: number): number {
  const c = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));
  return c(r) * 65536 + c(g) * 256 + c(b);
}

/** A slot that moves further than this in one simulation step was respawned or teleported: it snaps, never slides. */
const SNAP_DISTANCE_M = 4;
/** Per-instance attributes the batch owns (everything else on its geometry is the shared model). */
const INSTANCED = new Set(['iTransform', 'iParams', 'iColA', 'iColB']);

/** Batches whose poses are written once per simulation step and drawn interpolated (see `interpolate`). */
const interpolated = new Set<InstanceBatch>();

/**
 * A pool of instances of one mesh drawn in a single call. Per-instance data (consumed by the crowd material):
 *  - `iTransform` (x, y, z, yaw)
 *  - `iParams` (scale, gait phase, gait amplitude, pitch)
 *  - `iColA`, `iColB` — 8 packed colours (see `packColor`) indexed by the vertex `part` attribute.
 * Instances are compacted: `swapRemove` moves the last instance into the freed slot.
 *
 * With `interpolate`, `set` writes the pose of the current simulation step and the drawn `iTransform` is blended
 * between the previous and the current step by the render alpha (ADR-008): smooth motion at any refresh rate. The
 * game calls `InstanceBatch.beginStep()` before each step and `InstanceBatch.interpolateAll(alpha)` before drawing.
 */
export class InstanceBatch {
  readonly mesh: Mesh;
  readonly geometry: InstancedBufferGeometry;
  readonly transform: InstancedBufferAttribute;
  readonly params: InstancedBufferAttribute;
  readonly colA: InstancedBufferAttribute;
  readonly colB: InstancedBufferAttribute;
  private used = 0;
  /** Interpolated batches only: (x, y, z, yaw) per slot at the previous and the current step. */
  private readonly prev: Float32Array | null;
  private readonly cur: Float32Array | null;
  /** Slots added or moved since their last `set`: their first pose is also their previous one. */
  private readonly fresh: Uint8Array | null;

  constructor(
    base: BufferGeometry,
    material: Material,
    readonly capacity: number,
    interpolate = false,
  ) {
    this.geometry = new InstancedBufferGeometry().copy(base as InstancedBufferGeometry);
    this.transform = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.params = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.colA = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.colB = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    for (const a of [this.transform, this.params, this.colA, this.colB]) a.setUsage(35048); // DynamicDrawUsage
    this.geometry.setAttribute('iTransform', this.transform);
    this.geometry.setAttribute('iParams', this.params);
    this.geometry.setAttribute('iColA', this.colA);
    this.geometry.setAttribute('iColB', this.colB);
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material);
    // An empty batch draws nothing but still costs three.js its per-object setup, so it stays hidden until it has one.
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.prev = interpolate ? new Float32Array(capacity * 4) : null;
    this.cur = interpolate ? new Float32Array(capacity * 4) : null;
    this.fresh = interpolate ? new Uint8Array(capacity) : null;
    if (interpolate) interpolated.add(this);
  }

  /**
   * Replaces the shared per-vertex geometry (a model that loaded after the batch was built) and keeps every
   * instance. The renderer drops its buffers for the geometry and re-uploads them on the next draw.
   */
  setBase(base: BufferGeometry): void {
    for (const name of Object.keys(this.geometry.attributes)) {
      if (!INSTANCED.has(name)) this.geometry.deleteAttribute(name);
    }
    for (const [name, attr] of Object.entries(base.attributes)) this.geometry.setAttribute(name, attr);
    this.geometry.setIndex(base.getIndex());
    this.geometry.boundingSphere = null;
    this.geometry.boundingBox = null;
    this.geometry.dispose();
  }

  /** Start of a simulation step: every interpolated batch's current poses become its previous ones. */
  static beginStep(): void {
    // Whole arrays (a few hundred slots): no per-step view allocations.
    for (const b of interpolated) if (b.prev && b.cur) b.prev.set(b.cur);
  }

  /** Before drawing: blends every interpolated batch between its previous and current step by `alpha` (0..1). */
  static interpolateAll(alpha: number): void {
    for (const b of interpolated) b.interpolate(alpha);
  }

  /** Writes the drawn transforms blended `alpha` of the way from the previous to the current step. */
  interpolate(alpha: number): void {
    const prev = this.prev;
    const cur = this.cur;
    if (!prev || !cur || this.used === 0) return;
    const out = this.transform.array as Float32Array;
    const a = Math.max(0, Math.min(1, alpha));
    const snap2 = SNAP_DISTANCE_M * SNAP_DISTANCE_M;
    for (let k = 0; k < this.used * 4; k += 4) {
      const x1 = cur[k] as number;
      const y1 = cur[k + 1] as number;
      const z1 = cur[k + 2] as number;
      const w1 = cur[k + 3] as number;
      const dx = x1 - (prev[k] as number);
      const dy = y1 - (prev[k + 1] as number);
      const dz = z1 - (prev[k + 2] as number);
      if (dx * dx + dy * dy + dz * dz > snap2) {
        out[k] = x1;
        out[k + 1] = y1;
        out[k + 2] = z1;
        out[k + 3] = w1;
        continue;
      }
      // Shortest way round for the yaw.
      let dw = w1 - (prev[k + 3] as number);
      dw -= Math.round(dw / (Math.PI * 2)) * Math.PI * 2;
      const t = a - 1;
      out[k] = x1 + dx * t;
      out[k + 1] = y1 + dy * t;
      out[k + 2] = z1 + dz * t;
      out[k + 3] = w1 + dw * t;
    }
    this.transform.needsUpdate = true;
  }

  get count(): number {
    return this.used;
  }

  get full(): boolean {
    return this.used >= this.capacity;
  }

  /** Adds an instance and returns its slot, or -1 if the pool is full. */
  add(colors: readonly number[]): number {
    if (this.used >= this.capacity) return -1;
    const i = this.used++;
    if (this.fresh) this.fresh[i] = 1;
    this.colA.setXYZW(i, colors[0] ?? 0, colors[1] ?? 0, colors[2] ?? 0, colors[3] ?? 0);
    this.colB.setXYZW(i, colors[4] ?? 0, colors[5] ?? 0, colors[6] ?? 0, colors[7] ?? 0);
    this.colA.needsUpdate = true;
    this.colB.needsUpdate = true;
    this.geometry.instanceCount = this.used;
    this.mesh.visible = true;
    return i;
  }

  /** Overwrites the last colour channel (`colors[7]`) of slot `i`, e.g. a car's brake-lamp flag. */
  setFlag(i: number, v: number): void {
    this.colB.setW(i, v);
    this.colB.needsUpdate = true;
  }

  /** Removes slot `i`; returns the old index of the instance that moved into it (or -1). */
  swapRemove(i: number): number {
    const last = this.used - 1;
    if (i < 0 || i > last) return -1;
    if (i !== last) {
      for (const a of [this.transform, this.params, this.colA, this.colB]) {
        a.setXYZW(i, a.getX(last), a.getY(last), a.getZ(last), a.getW(last));
        a.needsUpdate = true;
      }
      if (this.prev && this.cur && this.fresh) {
        this.prev.copyWithin(i * 4, last * 4, last * 4 + 4);
        this.cur.copyWithin(i * 4, last * 4, last * 4 + 4);
        this.fresh[i] = this.fresh[last] as number;
      }
    }
    this.used = last;
    this.geometry.instanceCount = this.used;
    this.mesh.visible = this.used > 0;
    return i !== last ? last : -1;
  }

  set(
    i: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    phase: number,
    amp: number,
    pitch: number,
  ): void {
    this.transform.setXYZW(i, x, y, z, yaw);
    this.params.setXYZW(i, scale, phase, amp, pitch);
    const cur = this.cur;
    if (!cur || !this.prev || !this.fresh) return;
    const k = i * 4;
    cur[k] = x;
    cur[k + 1] = y;
    cur[k + 2] = z;
    cur[k + 3] = yaw;
    if (this.fresh[i]) {
      this.fresh[i] = 0;
      const prev = this.prev;
      prev[k] = x;
      prev[k + 1] = y;
      prev[k + 2] = z;
      prev[k + 3] = yaw;
    }
  }

  /** Call once per frame after `set` calls. */
  commit(): void {
    this.transform.needsUpdate = true;
    this.params.needsUpdate = true;
  }

  /** Frees the mesh's GPU objects; the material is shared and stays alive. */
  dispose(): void {
    interpolated.delete(this);
    disposeObject(this.mesh, { materials: false });
  }
}
