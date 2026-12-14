/** Small 2D geometry helpers for the pipeline (local metres, [x, z]). */
export type XZ = [number, number];

export interface Rect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export function ringsBBox(rings: readonly (readonly XZ[])[]): Rect {
  const r: Rect = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const ring of rings) {
    for (const [x, z] of ring) {
      if (x < r.minX) r.minX = x;
      if (x > r.maxX) r.maxX = x;
      if (z < r.minZ) r.minZ = z;
      if (z > r.maxZ) r.maxZ = z;
    }
  }
  return r;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(a.minX > b.maxX || a.maxX < b.minX || a.minZ > b.maxZ || a.maxZ < b.minZ);
}

/** Even-odd point-in-polygon over all rings (outer + holes). */
export function pointInRings(x: number, z: number, rings: readonly (readonly XZ[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (!a || !b) continue;
      if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  }
  return inside;
}

/** Signed area (shoelace). Positive = counter-clockwise in the x/z plane as seen with +z down the screen. */
export function signedArea(ring: readonly XZ[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    s += (b[0] - a[0]) * (b[1] + a[1]);
  }
  return s / 2;
}

export function centroid(ring: readonly XZ[]): XZ {
  let sx = 0;
  let sz = 0;
  let n = 0;
  const closed =
    ring.length > 1 && ring[0]?.[0] === ring[ring.length - 1]?.[0] && ring[0]?.[1] === ring[ring.length - 1]?.[1];
  const count = closed ? ring.length - 1 : ring.length;
  for (let i = 0; i < count; i++) {
    const p = ring[i];
    if (!p) continue;
    sx += p[0];
    sz += p[1];
    n++;
  }
  return n > 0 ? [sx / n, sz / n] : [0, 0];
}

/** Deterministic 32-bit FNV-1a hash of a string (seeds per-feature variation). */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Densify a polyline so no segment is longer than `maxLen`. */
export function densify(points: readonly XZ[], maxLen: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / maxLen));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  const last = points[points.length - 1];
  if (last) out.push([last[0], last[1]]);
  return out;
}

/** Height of lattice vertex (i, j), i.e. of the terrain at (i·cell, j·cell). */
export type LatticeHeight = (i: number, j: number) => number;

/**
 * Height of the triangulated terrain lattice the game draws and collides with: square cells of `cell` metres split
 * along the (i+1, j)–(i, j+1) diagonal, the same triangles as `tileHeightAt` / `terrainGridArrays`.
 */
export function latticeHeight(x: number, z: number, vertex: LatticeHeight, cell: number): number {
  const fx = x / cell;
  const fz = z / cell;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const b = vertex(i + 1, j);
  const d = vertex(i, j + 1);
  if (u + v <= 1) {
    const a = vertex(i, j);
    return a + (b - a) * u + (d - a) * v;
  }
  const e = vertex(i + 1, j + 1);
  return e + (d - e) * (1 - u) + (b - e) * (1 - v);
}

/**
 * Lowest and highest lattice terrain along the edges of closed rings. The surface is linear inside each triangle,
 * so along an edge it can only turn where the edge crosses a lattice line or diagonal: sampling the ring's
 * vertices plus every such crossing gives the exact extremes (corner samples alone miss a dip or crest mid-wall).
 */
export function ringGroundRange(
  rings: readonly (readonly XZ[])[],
  vertex: LatticeHeight,
  cell: number,
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  const at = (x: number, z: number): void => {
    const h = latticeHeight(x, z, vertex, cell);
    if (h < min) min = h;
    if (h > max) max = h;
  };
  for (const ring of rings) {
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k] as XZ;
      const b = ring[(k + 1) % ring.length] as XZ;
      at(a[0], a[1]);
      // Lattice coordinates along the edge: x lines, z lines and the x + z diagonals, all at integer values.
      const ends: Array<[number, number]> = [
        [a[0] / cell, b[0] / cell],
        [a[1] / cell, b[1] / cell],
        [(a[0] + a[1]) / cell, (b[0] + b[1]) / cell],
      ];
      for (const [s0, s1] of ends) {
        if (s0 === s1) continue;
        for (let s = Math.ceil(Math.min(s0, s1)); s <= Math.max(s0, s1); s++) {
          const t = (s - s0) / (s1 - s0);
          if (t > 0 && t < 1) at(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
        }
      }
    }
  }
  return { min, max };
}
