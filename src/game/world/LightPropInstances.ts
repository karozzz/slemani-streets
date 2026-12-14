import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3, type Material } from 'three/webgpu';
import { createStreetDressingGeometry } from '../factories/createStreetDressingGeometry';
import { LIGHT_KINDS, lightPropPlan, type LightKind, type LightProp } from './streetClutter';

interface Slot {
  readonly kind: LightKind;
  readonly index: number;
  /** The prop's index in the chunk's list (and in its collider list). */
  readonly i: number;
  readonly prop: LightProp;
  hidden: boolean;
}

/** A standing light prop: chunk key, its index in the chunk's list, the prop. */
export interface StandingProp {
  readonly key: string;
  readonly i: number;
  readonly prop: LightProp;
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * Light street props (bins, carts, chairs, potted trees) as one InstancedMesh per kind across every chunk: one draw
 * call per kind, and each prop keeps its own instance slot so a later system can move or knock it over. Chunks take
 * slots on build and give them back on unload; a full pool drops the extra props.
 */
export class LightPropInstances {
  readonly root = new Group();
  private readonly meshes = new Map<LightKind, InstancedMesh>();
  private readonly free = new Map<LightKind, number[]>();
  private readonly byChunk = new Map<string, Slot[]>();
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);
  private readonly c = new Color();

  constructor(material: Material, capacity: number) {
    this.root.name = 'dressing_light_props';
    for (const kind of LIGHT_KINDS) {
      const geometry = createStreetDressingGeometry(lightPropPlan(kind), 0, 0, 1).solid;
      if (!geometry) throw new Error(`light prop "${kind}" has no geometry`);
      const mesh = new InstancedMesh(geometry, material, capacity);
      mesh.name = `light_${kind}`;
      // Instances span the whole streamed area; per-instance culling would cost more than it saves.
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      for (let i = 0; i < capacity; i++) {
        mesh.setMatrixAt(i, HIDDEN);
        mesh.setColorAt(i, this.c.setRGB(1, 1, 1));
      }
      mesh.count = 0;
      this.meshes.set(kind, mesh);
      this.free.set(
        kind,
        Array.from({ length: capacity }, (_, i) => capacity - 1 - i),
      );
      this.root.add(mesh);
    }
  }

  get count(): number {
    let n = 0;
    for (const slots of this.byChunk.values()) n += slots.length;
    return n;
  }

  /** Returns the indices of the props a full pool dropped (they must not keep a collider). */
  add(key: string, props: readonly LightProp[]): number[] {
    this.remove(key);
    const slots: Slot[] = [];
    const dropped: number[] = [];
    for (const [i, prop] of props.entries()) {
      const mesh = this.meshes.get(prop.kind);
      const index = this.free.get(prop.kind)?.pop();
      if (!mesh || index === undefined) {
        dropped.push(i);
        continue;
      }
      this.q.setFromAxisAngle(this.up, prop.yaw);
      this.m.compose(this.p.set(prop.x, prop.y, prop.z), this.q, this.s);
      mesh.setMatrixAt(index, this.m);
      mesh.setColorAt(index, this.c.setRGB(prop.tint[0], prop.tint[1], prop.tint[2]));
      mesh.count = Math.max(mesh.count, index + 1);
      slots.push({ kind: prop.kind, index, i, prop, hidden: false });
    }
    this.byChunk.set(key, slots);
    this.touch();
    return dropped;
  }

  *standing(): Generator<StandingProp> {
    for (const [key, slots] of this.byChunk) {
      for (const s of slots) if (!s.hidden) yield { key, i: s.i, prop: s.prop };
    }
  }

  /** Fills `out` with the standing props within `r` of (x, z); allocates only for those (called per car per step). */
  standingNear(x: number, z: number, r: number, out: StandingProp[]): StandingProp[] {
    out.length = 0;
    for (const [key, slots] of this.byChunk) {
      for (const s of slots) {
        if (!s.hidden && (s.prop.x - x) ** 2 + (s.prop.z - z) ** 2 <= r * r) out.push({ key, i: s.i, prop: s.prop });
      }
    }
    return out;
  }

  /** Hides one prop (knocked over) until its chunk is added again. */
  hide(key: string, i: number): void {
    const slot = this.byChunk.get(key)?.find((s) => s.i === i);
    const mesh = slot && this.meshes.get(slot.kind);
    if (!slot || !mesh) return;
    slot.hidden = true;
    mesh.setMatrixAt(slot.index, HIDDEN);
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** The shared model of a kind (for the tumbling copies; owned here). */
  geometry(kind: LightKind): InstancedMesh['geometry'] {
    const mesh = this.meshes.get(kind);
    if (!mesh) throw new Error(`no light prop mesh for "${kind}"`);
    return mesh.geometry;
  }

  remove(key: string): void {
    const slots = this.byChunk.get(key);
    if (!slots) return;
    for (const { kind, index } of slots) {
      this.meshes.get(kind)?.setMatrixAt(index, HIDDEN);
      this.free.get(kind)?.push(index);
    }
    this.byChunk.delete(key);
    this.touch();
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }

  private touch(): void {
    for (const mesh of this.meshes.values()) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
