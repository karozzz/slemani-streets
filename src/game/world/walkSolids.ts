import { Mesh, type BufferAttribute, type Object3D } from 'three/webgpu';
import { TriIndex } from '../../engine/nav/triIndex';
import type { WalkObstacle } from '../../engine/nav/dodgeProps';
import type { ColliderBox } from './dressingPlacement';

/** Metres a walker keeps off a landmark collider's bench or wall top (its capsule radius, roughly). */
const TOP_PAD = 0.25;

/** Roofs of a chunk's baked buildings (upward triangles, the same set StreetDressing's footprint grid rasterises). */
export function roofIndex(group: Object3D): TriIndex {
  const index = new TriIndex(8);
  group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!(o instanceof Mesh) || o.name !== 'buildings') return;
    const pos = o.geometry.getAttribute('position') as BufferAttribute;
    const nrm = o.geometry.getAttribute('normal') as BufferAttribute | undefined;
    const ix = o.geometry.getIndex();
    if (!ix || !nrm) return;
    // Inline matrix maths: this runs once per streamed chunk on the main thread, and a Vector3 round trip per vertex is slower.
    const m = o.matrixWorld.elements;
    const n = pos.count;
    const wx = new Float32Array(n);
    const wy = new Float32Array(n);
    const wz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      wx[i] = (m[0] as number) * x + (m[4] as number) * y + (m[8] as number) * z + (m[12] as number);
      wy[i] = (m[1] as number) * x + (m[5] as number) * y + (m[9] as number) * z + (m[13] as number);
      wz[i] = (m[2] as number) * x + (m[6] as number) * y + (m[10] as number) * z + (m[14] as number);
    }
    const idx = ix.array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i] as number;
      if (nrm.getY(a) < 0.5) continue;
      const b = idx[i + 1] as number;
      const c = idx[i + 2] as number;
      index.add(
        wx[a] as number,
        wz[a] as number,
        wx[b] as number,
        wz[b] as number,
        wx[c] as number,
        wz[c] as number,
        wy[a] as number,
        wy[b] as number,
        wy[c] as number,
      );
    }
  });
  return index;
}

/** Walker-blocking solids of a landmark collider: its faces seen from above (bench, wall and plinth tops, low ceilings), by height. */
export interface ColliderTops {
  readonly index: TriIndex;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export function colliderTops(vertices: Float32Array, indices: Uint32Array): ColliderTops {
  const index = new TriIndex(4, TOP_PAD);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = (indices[i] as number) * 3;
    const b = (indices[i + 1] as number) * 3;
    const c = (indices[i + 2] as number) * 3;
    const ux = (vertices[b] as number) - (vertices[a] as number);
    const uz = (vertices[b + 2] as number) - (vertices[a + 2] as number);
    const wx = (vertices[c] as number) - (vertices[a] as number);
    const wz = (vertices[c + 2] as number) - (vertices[a + 2] as number);
    // Walls are edge-on from above (no area in x/z); every other face, tops and ceilings alike, is a candidate.
    if (Math.abs(uz * wx - ux * wz) < 1e-6) continue;
    index.add(
      vertices[a] as number,
      vertices[a + 2] as number,
      vertices[b] as number,
      vertices[b + 2] as number,
      vertices[c] as number,
      vertices[c + 2] as number,
      vertices[a + 1] as number,
      vertices[b + 1] as number,
      vertices[c + 1] as number,
    );
    for (const k of [a, b, c]) {
      minX = Math.min(minX, vertices[k] as number);
      maxX = Math.max(maxX, vertices[k] as number);
      minZ = Math.min(minZ, vertices[k + 2] as number);
      maxZ = Math.max(maxZ, vertices[k + 2] as number);
    }
  }
  return { index, minX, maxX, minZ, maxZ };
}

/** Props up to this size (m, the longer half-side) are walked round; longer fences, railings and walls are cut out of walks. */
const POST_MAX_HALF_M = 0.8;
/** Metres a walker keeps off a street prop. */
export const PROP_CLEARANCE_M = 0.35;

/** A chunk's street-prop colliders split into posts (dodged) and bars (cut). Pure. */
export function splitProps(boxes: readonly ColliderBox[]): { posts: WalkObstacle[]; bars: ColliderBox[] } {
  const posts: WalkObstacle[] = [];
  const bars: ColliderBox[] = [];
  for (const b of boxes) {
    if (Math.max(b.halfLen, b.halfWid) <= POST_MAX_HALF_M) {
      posts.push({ x: b.x, z: b.z, r: b.round ? b.halfWid : Math.hypot(b.halfLen, b.halfWid), y0: b.y0, y1: b.y1 });
    } else bars.push(b);
  }
  return { posts, bars };
}

/** Whether a walker at (x, y, z) stands inside one of the bars, padded by the clearance. */
export function inBars(bars: readonly ColliderBox[], x: number, y: number, z: number): boolean {
  for (const b of bars) {
    if (y >= b.y1 || y + 1.8 <= b.y0) continue;
    const dx = x - b.x;
    const dz = z - b.z;
    if (
      Math.abs(dx * b.dx + dz * b.dz) <= b.halfLen + PROP_CLEARANCE_M &&
      Math.abs(-dx * b.dz + dz * b.dx) <= b.halfWid + PROP_CLEARANCE_M
    )
      return true;
  }
  return false;
}
