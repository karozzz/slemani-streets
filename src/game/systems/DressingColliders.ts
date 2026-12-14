import type { Collider } from '@dimforge/rapier3d';
import type { Physics } from '../../engine/physics/Physics';
import type { PropCollidersConfig } from '../../content/propColliders';
import { poleCollider, type ColliderBox } from '../world/dressingPlacement';

/** Kind of collider a baked prop type gets (by index into the prop library), or null for none (roof tanks). */
export type PoleKind = 'lamp' | 'tree' | null;

/** Colliders for a chunk's lamp and tree instances (`poles` as decoded: x, y, z, scale, type; stride 5). Pure. */
export function poleColliders(
  poles: Float32Array,
  kindOf: (type: number) => PoleKind,
  cfg: Pick<PropCollidersConfig, 'lamp' | 'tree'>,
): ColliderBox[] {
  const out: ColliderBox[] = [];
  for (let i = 0; i + 4 < poles.length; i += 5) {
    const kind = kindOf(poles[i + 4] as number);
    if (!kind) continue;
    const s = poles[i + 3] as number;
    const box = poleCollider(
      poles[i] as number,
      poles[i + 1] as number,
      poles[i + 2] as number,
      cfg[kind].radius * s,
      cfg[kind].height * s,
    );
    out.push(kind === 'lamp' ? { ...box, metal: true } : box);
  }
  return out;
}

interface Built {
  readonly made: Collider[];
  /** Index of the next box to create (a chunk is built over several updates). */
  next: number;
}

/**
 * Streams Rapier cuboid colliders for street dressing (median fences, railings, compound walls, bollards) and
 * cylinders for poles and trunks around the
 * focus point, like BuildingColliders does for building walls: at most one chunk is built per tick, far chunks are
 * dropped. Boxes are static and yaw-rotated about +Y.
 */
export class DressingColliders {
  private readonly boxes = new Map<string, readonly ColliderBox[]>();
  private readonly built = new Map<string, Built>();
  /** Boxes switched off by index (knocked-over props) until the chunk's boxes are set again. */
  private readonly disabled = new Map<string, Set<number>>();
  private current: string | null = null;
  private timer = 0;
  private maxStepMs = 0;

  constructor(
    private readonly physics: Physics,
    private readonly chunkSize: number,
    private readonly addRadius: number,
    private readonly removeRadius: number,
    /** Boxes created per update call, so a chunk's few hundred colliders spread over several frames. */
    private readonly batch: number,
    /** Rapier interaction groups of every box (default: collide with everything). */
    private readonly groups = 0xffffffff,
  ) {}

  /** Registers (or replaces) the boxes of a chunk; they are built when the focus comes close. */
  set(key: string, boxes: readonly ColliderBox[]): void {
    this.dropBuilt(key);
    this.boxes.set(key, boxes);
    this.disabled.delete(key);
  }

  remove(key: string): void {
    this.dropBuilt(key);
    this.boxes.delete(key);
    this.disabled.delete(key);
    if (this.current === key) this.current = null;
  }

  /** Switches one box of a chunk off (now if built, else when it gets built). */
  disable(key: string, index: number): void {
    let set = this.disabled.get(key);
    if (!set) this.disabled.set(key, (set = new Set()));
    set.add(index);
    this.built.get(key)?.made[index]?.setEnabled(false);
  }

  isBuilt(key: string): boolean {
    const b = this.built.get(key);
    return b !== undefined && b.next >= (this.boxes.get(key)?.length ?? 0);
  }

  get colliderCount(): number {
    let n = 0;
    for (const b of this.built.values()) n += b.made.length;
    return n;
  }

  /** Slowest single update step so far (ms). */
  get slowestStepMs(): number {
    return this.maxStepMs;
  }

  /** Builds every registered chunk within `radius` at once (behind the fast-travel fade). */
  prime(x: number, z: number, radius = this.addRadius): void {
    for (const key of this.boxes.keys()) {
      if (!this.isBuilt(key) && this.distance(key, x, z) < radius) this.build(key, Infinity);
    }
  }

  update(dt: number, x: number, z: number): void {
    const t0 = performance.now();
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.15;
      this.dropFar(x, z);
    }
    if (this.current && this.isBuilt(this.current)) this.current = null;
    this.current ??= this.nearestUnbuilt(x, z);
    if (this.current) this.build(this.current, this.batch);
    this.maxStepMs = Math.max(this.maxStepMs, performance.now() - t0);
  }

  private dropFar(x: number, z: number): void {
    for (const key of this.boxes.keys()) {
      if (this.distance(key, x, z) > this.removeRadius) {
        this.dropBuilt(key);
        if (this.current === key) this.current = null;
      }
    }
  }

  private nearestUnbuilt(x: number, z: number): string | null {
    let best: string | null = null;
    let bestD = this.addRadius;
    for (const key of this.boxes.keys()) {
      if (this.isBuilt(key)) continue;
      const d = this.distance(key, x, z);
      if (d < bestD) {
        best = key;
        bestD = d;
      }
    }
    return best;
  }

  private distance(key: string, x: number, z: number): number {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    return Math.hypot((cx + 0.5) * this.chunkSize - x, (cz + 0.5) * this.chunkSize - z);
  }

  private build(key: string, count: number): void {
    const boxes = this.boxes.get(key);
    if (!boxes) return;
    const R = this.physics.rapier;
    let entry = this.built.get(key);
    if (!entry) {
      entry = { made: [], next: 0 };
      this.built.set(key, entry);
    }
    const end = Math.min(boxes.length, entry.next + count);
    for (; entry.next < end; entry.next++) {
      const b = boxes[entry.next] as ColliderBox;
      const yaw = Math.atan2(-b.dz, b.dx);
      const halfH = (b.y1 - b.y0) / 2;
      const desc = (
        b.round ? R.ColliderDesc.cylinder(halfH, b.halfWid) : R.ColliderDesc.cuboid(b.halfLen, halfH, b.halfWid)
      )
        .setTranslation(b.x, (b.y0 + b.y1) / 2, b.z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
        .setFriction(0.4)
        .setCollisionGroups(this.groups);
      const collider = this.physics.world.createCollider(desc);
      if (b.metal) this.physics.metal.add(collider.handle);
      if (this.disabled.get(key)?.has(entry.next)) collider.setEnabled(false);
      entry.made.push(collider);
    }
  }

  private dropBuilt(key: string): void {
    const entry = this.built.get(key);
    if (!entry) return;
    for (const c of entry.made) {
      this.physics.metal.delete(c.handle);
      this.physics.world.removeCollider(c, false);
    }
    this.built.delete(key);
  }
}
