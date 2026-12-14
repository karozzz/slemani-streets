/** Pure polygon tests in the x–z plane (landmark footprints, prop clearings). Unit-tested via landmarkFootprint. */

export type XZ = readonly [number, number];

/** Even-odd point-in-polygon test (polygon given as an open ring, any winding). */
export function pointInPolygon(x: number, z: number, poly: readonly XZ[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i] as XZ;
    const [xj, zj] = poly[j] as XZ;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (x, z) to the polygon outline. */
export function distanceToPolygonEdge(x: number, z: number, poly: readonly XZ[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j] as XZ;
    const [bx, bz] = poly[i] as XZ;
    const ex = bx - ax;
    const ez = bz - az;
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
  }
  return best;
}

/**
 * Inside the polygon, or within `margin` metres of its outline. One pass with squared distances and an early exit:
 * this runs per terrain vertex / raster cell against big landmark outlines while chunks stream in.
 */
export function insideFootprint(x: number, z: number, poly: readonly XZ[], margin: number): boolean {
  const m2 = margin >= 0 ? margin * margin : -1;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j] as XZ;
    const [bx, bz] = poly[i] as XZ;
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    // Most edges of a big outline are far from the point: the box test skips their projection (m2 < 0 never matches).
    if (m2 >= 0 && x >= Math.min(ax, bx) - margin && x <= Math.max(ax, bx) + margin) {
      if (z >= Math.min(az, bz) - margin && z <= Math.max(az, bz) + margin) {
        const ex = bx - ax;
        const ez = bz - az;
        const len2 = ex * ex + ez * ez;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / len2)) : 0;
        const dx = x - (ax + ex * t);
        const dz = z - (az + ez * t);
        if (dx * dx + dz * dz <= m2) return true;
      }
    }
  }
  return inside;
}
