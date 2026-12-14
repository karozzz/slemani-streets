/** Read access to a vertex attribute (three's BufferAttribute, including normalised / interleaved ones). */
export interface AttributeView {
  readonly count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
}

/** One mesh feeding a static collider: its attributes, column-major world matrix and which triangles to keep. */
export interface ColliderPart {
  readonly position: AttributeView;
  readonly normal: AttributeView | null;
  readonly index: { readonly count: number; getX(i: number): number };
  /** Column-major 4×4 world matrix (three's `Matrix4.elements`). */
  readonly matrix: ArrayLike<number>;
  /** Keep every triangle (sidewalk tops and curbs), else walls only (the first vertex's normal is not vertical). */
  readonly keepAll: boolean;
  /**
   * Keep only triangles whose highest corner stands `min`..`max` metres over `groundAt` (road sheets draped on a
   * steep side slope, which the terrain collider under them lies below). `groundAt` returning null skips the corner.
   */
  readonly liftedOver?: {
    readonly groundAt: (x: number, z: number) => number | null;
    readonly min: number;
    readonly max: number;
  };
}

/**
 * Collider geometry for building walls and sidewalks: world-space vertices and triangles, with roofs and floors
 * dropped and vertices that no kept triangle uses left out (less to copy into Rapier and to build its tree over).
 * Pure; unit-tested.
 */
export function extractColliderMesh(parts: readonly ColliderPart[]): { vertices: Float32Array; indices: Uint32Array } {
  let maxVerts = 0;
  let maxIdx = 0;
  for (const p of parts) {
    maxVerts += p.position.count;
    maxIdx += p.index.count;
  }
  const vertices = new Float32Array(maxVerts * 3);
  const indices = new Uint32Array(maxIdx);
  let nv = 0;
  let ni = 0;
  for (const p of parts) {
    const remap = new Int32Array(p.position.count).fill(-1);
    const m = p.matrix;
    const e = (k: number): number => m[k] ?? 0;
    const [m0, m1, m2, m4, m5, m6, m8, m9, m10, m12, m13, m14] = [
      e(0),
      e(1),
      e(2),
      e(4),
      e(5),
      e(6),
      e(8),
      e(9),
      e(10),
      e(12),
      e(13),
      e(14),
    ];
    const vertex = (v: number): number => {
      const r = remap[v] ?? -1;
      if (r >= 0) return r;
      const x = p.position.getX(v);
      const y = p.position.getY(v);
      const z = p.position.getZ(v);
      const o = nv * 3;
      vertices[o] = m0 * x + m4 * y + m8 * z + m12;
      vertices[o + 1] = m1 * x + m5 * y + m9 * z + m13;
      vertices[o + 2] = m2 * x + m6 * y + m10 * z + m14;
      remap[v] = nv;
      return nv++;
    };
    for (let i = 0; i + 2 < p.index.count; i += 3) {
      const a = p.index.getX(i);
      if (!p.keepAll && p.normal && Math.abs(p.normal.getY(a)) > 0.5) continue;
      const b = p.index.getX(i + 1);
      const c = p.index.getX(i + 2);
      if (p.liftedOver && !isLifted(p, m, a, b, c, p.liftedOver)) continue;
      indices[ni++] = vertex(a);
      indices[ni++] = vertex(b);
      indices[ni++] = vertex(c);
    }
  }
  return { vertices: vertices.slice(0, nv * 3), indices: indices.slice(0, ni) };
}

/** Corners, edge midpoints and centre: a long road triangle can stand over the ground inside while its corners don't. */
const SAMPLES: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0.5, 0.5, 0],
  [0, 0.5, 0.5],
  [0.5, 0, 0.5],
  [1 / 3, 1 / 3, 1 / 3],
];

function isLifted(
  p: ColliderPart,
  m: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
  lift: NonNullable<ColliderPart['liftedOver']>,
): boolean {
  const e = (k: number): number => m[k] ?? 0;
  const world = (v: number): [number, number, number] => {
    const x = p.position.getX(v);
    const y = p.position.getY(v);
    const z = p.position.getZ(v);
    return [
      e(0) * x + e(4) * y + e(8) * z + e(12),
      e(1) * x + e(5) * y + e(9) * z + e(13),
      e(2) * x + e(6) * y + e(10) * z + e(14),
    ];
  };
  const [pa, pb, pc] = [world(a), world(b), world(c)];
  let top = -Infinity;
  for (const [u, v, w] of SAMPLES) {
    const wx = u * pa[0] + v * pb[0] + w * pc[0];
    const wy = u * pa[1] + v * pb[1] + w * pc[1];
    const wz = u * pa[2] + v * pb[2] + w * pc[2];
    const ground = lift.groundAt(wx, wz);
    if (ground !== null) top = Math.max(top, wy - ground);
  }
  return top >= lift.min && top <= lift.max;
}
