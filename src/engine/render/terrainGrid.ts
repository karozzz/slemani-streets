import type { TerrainTile } from '../streaming/ChunkFormat';

/** Vertex and index arrays of a terrain heightfield mesh (no three.js types, so workers can build them). */
export interface TerrainGridArrays {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly index: Uint16Array | Uint32Array;
}

/**
 * Positions (world metres, first vertex at (x0, z0); `adjust` may move heights), smooth normals and triangle indices
 * of the grid. Normals are area-weighted face normals summed per vertex, exactly what three's `computeVertexNormals`
 * gives for the same indexed grid.
 */
export function terrainGridArrays(
  tile: TerrainTile,
  x0: number,
  z0: number,
  adjust?: (x: number, z: number, h: number) => number,
): TerrainGridArrays {
  const { n, cell, heights } = tile;
  const pos = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      const h0 = heights[k] ?? 0;
      pos[k * 3] = x;
      pos[k * 3 + 1] = adjust ? adjust(x, z, h0) : h0;
      pos[k * 3 + 2] = z;
    }
  }
  const index = new (n * n > 65535 ? Uint32Array : Uint16Array)((n - 1) * (n - 1) * 6);
  let p = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      index[p++] = a;
      index[p++] = d;
      index[p++] = b;
      index[p++] = b;
      index[p++] = d;
      index[p++] = e;
    }
  }
  return { position: pos, normal: gridNormals(pos, index), index };
}

function gridNormals(pos: Float32Array, index: ArrayLike<number>): Float32Array {
  const normal = new Float32Array(pos.length);
  const corners = [0, 0, 0];
  for (let t = 0; t < index.length; t += 3) {
    const a = (index[t] ?? 0) * 3;
    const b = (index[t + 1] ?? 0) * 3;
    const c = (index[t + 2] ?? 0) * 3;
    const cbx = (pos[c] ?? 0) - (pos[b] ?? 0);
    const cby = (pos[c + 1] ?? 0) - (pos[b + 1] ?? 0);
    const cbz = (pos[c + 2] ?? 0) - (pos[b + 2] ?? 0);
    const abx = (pos[a] ?? 0) - (pos[b] ?? 0);
    const aby = (pos[a + 1] ?? 0) - (pos[b + 1] ?? 0);
    const abz = (pos[a + 2] ?? 0) - (pos[b + 2] ?? 0);
    const nx = cby * abz - cbz * aby;
    const ny = cbz * abx - cbx * abz;
    const nz = cbx * aby - cby * abx;
    corners[0] = a;
    corners[1] = b;
    corners[2] = c;
    for (const v of corners) {
      normal[v] = (normal[v] ?? 0) + nx;
      normal[v + 1] = (normal[v + 1] ?? 0) + ny;
      normal[v + 2] = (normal[v + 2] ?? 0) + nz;
    }
  }
  for (let v = 0; v < normal.length; v += 3) {
    const x = normal[v] ?? 0;
    const y = normal[v + 1] ?? 0;
    const z = normal[v + 2] ?? 0;
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    normal[v] = x / len;
    normal[v + 1] = y / len;
    normal[v + 2] = z / len;
  }
  return normal;
}
