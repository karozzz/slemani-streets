import { Group, type BufferGeometry, type Material, type Mesh } from 'three/webgpu';
import { InstanceBatch } from '../../engine/render/InstanceBatch';

/** What a crowd needs from a pool of instances; `InstanceBatch` and `LodBatch` both provide it. */
export interface CrowdBatch {
  readonly count: number;
  readonly full: boolean;
  add(colors: readonly number[]): number;
  swapRemove(i: number): number;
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
  ): void;
  commit(): void;
  dispose(): void;
}

/** Distance rule for the near (detailed) and far (cheap) meshes. */
export interface LodRules {
  /** Inside this distance (m) an instance is drawn with the detailed mesh; 0 means never. */
  readonly near: number;
  /** Extra metres beyond `near` before an instance drops back to the cheap mesh. */
  readonly hysteresis: number;
  readonly castShadowNear: boolean;
}

const FAR = 0;
const NEAR = 1;

/**
 * A crowd batch that draws each instance with a detailed or a cheap mesh by distance to the viewer. Outward slots are
 * compact and stable (`swapRemove` behaves exactly like `InstanceBatch`'s) while the instances move between the two
 * internal batches; nothing allocates after construction.
 */
export class LodBatch implements CrowdBatch {
  readonly object = new Group();
  readonly nearBatch: InstanceBatch;
  readonly farBatch: InstanceBatch;
  private rules: LodRules;
  private viewerX = 0;
  private viewerZ = 0;
  private used = 0;
  /** Per outward slot: which internal batch holds it, and the index there. */
  private readonly side: Uint8Array;
  private readonly index: Int32Array;
  /** Per internal batch index: the outward slot that owns it. */
  private readonly nearOwner: Int32Array;
  private readonly farOwner: Int32Array;
  /** Copy of each slot's eight colour words so they can move with the instance. */
  private readonly colors: Float32Array;
  private readonly scratch: number[] = [0, 0, 0, 0, 0, 0, 0, 0];

  constructor(
    nearGeometry: BufferGeometry,
    farGeometry: BufferGeometry,
    material: Material,
    readonly capacity: number,
    rules: LodRules,
  ) {
    // Poses are written once per simulation step; drawn interpolated between steps.
    this.nearBatch = new InstanceBatch(nearGeometry, material, capacity, true);
    this.farBatch = new InstanceBatch(farGeometry, material, capacity, true);
    this.side = new Uint8Array(capacity);
    this.index = new Int32Array(capacity);
    this.nearOwner = new Int32Array(capacity);
    this.farOwner = new Int32Array(capacity);
    this.colors = new Float32Array(capacity * 8);
    this.object.add(this.nearBatch.mesh, this.farBatch.mesh);
    this.farBatch.mesh.castShadow = false;
    this.rules = rules;
    this.nearBatch.mesh.castShadow = rules.castShadowNear;
  }

  get meshes(): readonly Mesh[] {
    return [this.nearBatch.mesh, this.farBatch.mesh];
  }

  get count(): number {
    return this.used;
  }

  get full(): boolean {
    return this.used >= this.capacity;
  }

  setRules(rules: LodRules): void {
    this.rules = rules;
    this.nearBatch.mesh.castShadow = rules.castShadowNear;
  }

  /** Where distances are measured from; call once per frame before the `set` calls. */
  setViewer(x: number, z: number): void {
    this.viewerX = x;
    this.viewerZ = z;
  }

  /** True if outward slot `i` is currently drawn with the detailed mesh. */
  isNear(i: number): boolean {
    return this.side[i] === NEAR;
  }

  /** Adds an instance (cheap mesh until its first `set` places it) and returns its slot, or -1 if full. */
  add(colors: readonly number[]): number {
    if (this.used >= this.capacity) return -1;
    const slot = this.used++;
    for (let k = 0; k < 8; k++) this.colors[slot * 8 + k] = colors[k] ?? 0;
    this.side[slot] = FAR;
    const at = this.farBatch.add(colors);
    this.index[slot] = at;
    this.farOwner[at] = slot;
    return slot;
  }

  /** Removes slot `i`; returns the old slot of the instance that moved into it (or -1), like `InstanceBatch`. */
  swapRemove(i: number): number {
    const last = this.used - 1;
    if (i < 0 || i > last) return -1;
    this.release(i);
    if (i !== last) {
      const s = this.side[last] as number;
      const at = this.index[last] as number;
      this.side[i] = s;
      this.index[i] = at;
      (s === NEAR ? this.nearOwner : this.farOwner)[at] = i;
      for (let k = 0; k < 8; k++) this.colors[i * 8 + k] = this.colors[last * 8 + k] as number;
    }
    this.used = last;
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
    const dx = x - this.viewerX;
    const dz = z - this.viewerZ;
    const wasNear = this.side[i] === NEAR;
    const limit = wasNear ? this.rules.near + this.rules.hysteresis : this.rules.near;
    const wantNear = this.rules.near > 0 && dx * dx + dz * dz < limit * limit;
    if (wantNear !== wasNear) this.move(i, wantNear);
    const batch = this.side[i] === NEAR ? this.nearBatch : this.farBatch;
    batch.set(this.index[i] as number, x, y, z, yaw, scale, phase, amp, pitch);
  }

  commit(): void {
    this.nearBatch.commit();
    this.farBatch.commit();
  }

  dispose(): void {
    this.nearBatch.dispose();
    this.farBatch.dispose();
  }

  /** Removes outward slot `i`'s instance from its internal batch, fixing the owner of whatever moves into the gap. */
  private release(i: number): void {
    const s = this.side[i] as number;
    const batch = s === NEAR ? this.nearBatch : this.farBatch;
    const owners = s === NEAR ? this.nearOwner : this.farOwner;
    const at = this.index[i] as number;
    const moved = batch.swapRemove(at);
    if (moved >= 0) {
      const owner = owners[moved] as number;
      owners[at] = owner;
      this.index[owner] = at;
    }
  }

  private move(i: number, toNear: boolean): void {
    const to = toNear ? this.nearBatch : this.farBatch;
    if (to.full) return;
    for (let k = 0; k < 8; k++) this.scratch[k] = this.colors[i * 8 + k] as number;
    const at = to.add(this.scratch);
    this.release(i);
    this.side[i] = toNear ? NEAR : FAR;
    this.index[i] = at;
    (toNear ? this.nearOwner : this.farOwner)[at] = i;
  }
}
