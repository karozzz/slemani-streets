/**
 * Pure footprint maths for runtime landmark models (ADR-028): which baked triangles belong to a landmark
 * (so they can be dropped when a chunk or LOD tile loads) and the oriented frame its model is built in.
 * No three.js imports — unit-tested in tests/unit/landmarkFootprint.test.ts.
 */

export { distanceToPolygonEdge, insideFootprint, pointInPolygon, type XZ } from '../../engine/geo/polygon';
import { insideFootprint, type XZ } from '../../engine/geo/polygon';

export interface FootprintFilter {
  readonly polygon: readonly XZ[];
  /** Extra metres around the outline (baked walls sit exactly on it; crowns may overhang slightly). */
  readonly margin: number;
  /** World-height range of vertices that may be hidden. */
  readonly minY: number;
  readonly maxY: number;
  /** Baked facade style ids that may be hidden (null = any); see `content/facades.ts`. */
  readonly styles: readonly number[] | null;
}

/**
 * Per-vertex mask (1 = belongs to the landmark) from world positions (xyz triplets) and, when the mesh has a
 * `_facade` attribute, each vertex's facade style id.
 */
export function landmarkVertexMask(
  world: ArrayLike<number>,
  styles: ArrayLike<number> | null,
  filter: FootprintFilter,
): Uint8Array {
  const n = Math.floor(world.length / 3);
  const mask = new Uint8Array(n);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of filter.polygon) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const m = filter.margin;
  for (let i = 0; i < n; i++) {
    const x = world[i * 3] as number;
    const y = world[i * 3 + 1] as number;
    const z = world[i * 3 + 2] as number;
    if (x < minX - m || x > maxX + m || z < minZ - m || z > maxZ + m) continue;
    if (y < filter.minY || y > filter.maxY) continue;
    if (filter.styles && styles && !filter.styles.includes(Math.round(styles[i] as number))) continue;
    if (insideFootprint(x, z, filter.polygon, m)) mask[i] = 1;
  }
  return mask;
}

/**
 * Index buffer without the triangles whose three vertices are all masked. Triangles that only touch the
 * footprint (a neighbour's wall on a shared edge, a road vertex) are kept. Returns null when nothing changes.
 */
export function dropMaskedTriangles(index: ArrayLike<number>, mask: Uint8Array): Uint32Array | null {
  const out = new Uint32Array(index.length);
  let w = 0;
  for (let t = 0; t + 2 < index.length; t += 3) {
    const a = index[t] as number;
    const b = index[t + 1] as number;
    const c = index[t + 2] as number;
    if (mask[a] === 1 && mask[b] === 1 && mask[c] === 1) continue;
    out[w++] = a;
    out[w++] = b;
    out[w++] = c;
  }
  return w === index.length ? null : out.slice(0, w);
}

export interface OrientedRect {
  readonly cx: number;
  readonly cz: number;
  /** Half extents along the long axis (`halfLong`) and the short axis (`halfShort`). */
  readonly halfLong: number;
  readonly halfShort: number;
  /** Angle of the long axis in the x–z plane: long axis = (cos, sin). */
  readonly angle: number;
}

/** Minimum-area bounding rectangle over the polygon's edge directions, long axis first. */
export function orientedFrame(poly: readonly XZ[]): OrientedRect {
  let best = { cx: 0, cz: 0, w: 0, d: 0, angle: 0, area: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as XZ;
    const b = poly[(i + 1) % poly.length] as XZ;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, z] of poly) {
      const u = x * c + z * s;
      const v = -x * s + z * c;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < best.area - 1e-9) {
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = { cx: mu * c - mv * s, cz: mu * s + mv * c, w: maxU - minU, d: maxV - minV, angle: ang, area };
    }
  }
  const longIsU = best.w >= best.d;
  return {
    cx: best.cx,
    cz: best.cz,
    halfLong: (longIsU ? best.w : best.d) / 2,
    halfShort: (longIsU ? best.d : best.w) / 2,
    angle: longIsU ? best.angle : best.angle + Math.PI / 2,
  };
}

/**
 * Yaw (radians, about +y) that turns a model whose front looks along +z to a compass heading (x east, z south).
 */
export function headingYaw(heading: number): number {
  return Math.PI - (heading * Math.PI) / 180;
}

/** Chunk / tile grid keys (`cx_cz`) whose cells overlap the polygon's bounds grown by `margin`. */
export function cellKeys(poly: readonly XZ[], margin: number, cellSize: number): string[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const keys: string[] = [];
  for (let cz = Math.floor((minZ - margin) / cellSize); cz <= Math.floor((maxZ + margin) / cellSize); cz++) {
    for (let cx = Math.floor((minX - margin) / cellSize); cx <= Math.floor((maxX + margin) / cellSize); cx++) {
      keys.push(`${cx}_${cz}`);
    }
  }
  return keys;
}

/** Share of `lodDistance` the camera must come back inside before a landmark returns to its full model. */
export const LOD_HYSTERESIS = 0.9;

/**
 * Metres from the full model's bounds within which it is always drawn: `lodDistance` counts from the footprint's
 * centre, so at the rim of a model wider than that (the Citadel's houses, Sami Park's gates) the LOD stood in up close.
 */
export const LOD_EDGE_GUARD = 60;

/**
 * Whether a landmark draws its full model (true) or its distance LOD: full within `lodDistance` of the centre or
 * {@link LOD_EDGE_GUARD} of the model's bounds (`edgeDistance`), and once full it stays so until the camera is past
 * both, so hovering at either boundary never flickers between the two.
 */
export function lodNear(wasNear: boolean, distance: number, lodDistance: number, edgeDistance = Infinity): boolean {
  const k = wasNear ? 1 : LOD_HYSTERESIS;
  return distance <= lodDistance * k || edgeDistance <= LOD_EDGE_GUARD * k;
}
