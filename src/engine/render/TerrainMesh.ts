import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import type { TerrainTile } from '../streaming/ChunkFormat';
import { terrainGridArrays, type TerrainGridArrays } from './terrainGrid';

export { terrainGridArrays, type TerrainGridArrays };

/**
 * Per-vertex ground look written by a {@link TerrainShader}: base albedo (linear RGB) and the weights the terrain
 * shader uses to pick its procedural detail (vegetation, paving, fields, water; the rest is bare earth / rock).
 */
export interface TerrainShade {
  r: number;
  g: number;
  b: number;
  /**
   * Share (0..1) of the bare earth's weed patches drawn here; 1 unless the ground must stay plain earth.
   * {@link LANDMARK_GROUND} (negative) marks a landmark's `groundColor` ground: plain earth that takes the
   * world-projected earth photo (ADR-044) on tiers with surface textures.
   */
  weeds: number;
  veg: number;
  paved: number;
  farm: number;
  water: number;
}

/** Fills `out` for the vertex at world (x, z) with height `h` and ground class `cls`; supplied by the game layer. */
export type TerrainShader = (x: number, z: number, h: number, cls: number, out: TerrainShade) => void;

/** `weeds` value of landmark ground (see {@link TerrainShade.weeds}); rides in the colour alpha, a float. */
export const LANDMARK_GROUND = -1;

/** Name of the uint8×4 (normalised) attribute holding (veg, paved, farm, water). */
export const GROUND_ATTRIBUTE = '_ground';

const unit = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 255);

/**
 * (Re)writes the colour and ground-weight attributes of a terrain geometry built from `tile` at (x0, z0).
 * `only` limits the update to vertices it accepts (used to recolour part of the far terrain later); `rows` limits it
 * to grid rows [from, to) and uploads only that band, so a big tile can be recoloured a slice per frame.
 */
export function shadeTerrain(
  geometry: BufferGeometry,
  tile: TerrainTile,
  x0: number,
  z0: number,
  shade: TerrainShader,
  only?: (x: number, z: number) => boolean,
  rows?: { readonly from: number; readonly to: number },
): void {
  const { n, cell, heights, ground } = tile;
  const j0 = rows ? Math.max(0, rows.from) : 0;
  const j1 = rows ? Math.min(n, rows.to) : n;
  if (j1 <= j0) return;
  const colorAttr = geometry.getAttribute('color') as BufferAttribute;
  const groundAttr = geometry.getAttribute(GROUND_ATTRIBUTE) as BufferAttribute;
  const col = colorAttr.array as Float32Array;
  const w = groundAttr.array as Uint8Array;
  const s: TerrainShade = { r: 0, g: 0, b: 0, weeds: 1, veg: 0, paved: 0, farm: 0, water: 0 };
  for (let j = j0; j < j1; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      if (only && !only(x, z)) continue;
      s.veg = s.paved = s.farm = s.water = 0;
      s.weeds = 1;
      shade(x, z, heights[k] ?? 0, ground[k] ?? 0, s);
      col[k * 4] = s.r;
      col[k * 4 + 1] = s.g;
      col[k * 4 + 2] = s.b;
      col[k * 4 + 3] = s.weeds;
      w[k * 4] = unit(s.veg);
      w[k * 4 + 1] = unit(s.paved);
      w[k * 4 + 2] = unit(s.farm);
      w[k * 4 + 3] = unit(s.water);
    }
  }
  if (rows) {
    colorAttr.addUpdateRange(j0 * n * 4, (j1 - j0) * n * 4);
    groundAttr.addUpdateRange(j0 * n * 4, (j1 - j0) * n * 4);
  }
  colorAttr.needsUpdate = true;
  groundAttr.needsUpdate = true;
}

/** Terrain geometry with empty colour / ground attributes, ready for {@link shadeTerrain}. */
export function terrainGeometryFromArrays(n: number, arrays: TerrainGridArrays): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(arrays.position, 3));
  g.setAttribute('normal', new BufferAttribute(arrays.normal, 3));
  // Alpha carries `weeds`.
  g.setAttribute('color', new BufferAttribute(new Float32Array(n * n * 4), 4));
  g.setAttribute(GROUND_ATTRIBUTE, new BufferAttribute(new Uint8Array(n * n * 4), 4, true));
  g.setIndex(new BufferAttribute(arrays.index, 1));
  return g;
}

/** Builds a heightfield mesh in world metres with its first vertex at (x0, z0); `adjust` may move heights. */
export function buildTerrainGeometry(
  tile: TerrainTile,
  x0: number,
  z0: number,
  shade: TerrainShader,
  adjust?: (x: number, z: number, h: number) => number,
): BufferGeometry {
  const g = terrainGeometryFromArrays(tile.n, terrainGridArrays(tile, x0, z0, adjust));
  shadeTerrain(g, tile, x0, z0, shade);
  g.computeBoundingSphere();
  return g;
}

/**
 * Height of the rendered heightfield at (x, z) — exact on the mesh triangles (cells split along the
 * (i+1, j)–(i, j+1) diagonal, matching {@link buildTerrainGeometry}). Returns NaN outside the tile.
 */
export function tileHeightAt(tile: TerrainTile, x0: number, z0: number, x: number, z: number): number {
  const { n, cell, heights } = tile;
  const fx = (x - x0) / cell;
  const fz = (z - z0) / cell;
  if (!(fx >= 0 && fz >= 0 && fx <= n - 1 && fz <= n - 1)) return Number.NaN;
  const i = Math.min(n - 2, Math.floor(fx));
  const j = Math.min(n - 2, Math.floor(fz));
  const u = fx - i;
  const v = fz - j;
  const k = j * n + i;
  const a = heights[k] ?? 0;
  const b = heights[k + 1] ?? 0;
  const d = heights[k + n] ?? 0;
  const e = heights[k + n + 1] ?? 0;
  if (u + v <= 1) return a + (b - a) * u + (d - a) * v;
  return e + (d - e) * (1 - u) + (b - e) * (1 - v);
}

/** Ground class of the vertex nearest to (x, z), or -1 outside the tile. */
export function tileClassAt(tile: TerrainTile, x0: number, z0: number, x: number, z: number): number {
  const i = Math.round((x - x0) / tile.cell);
  const j = Math.round((z - z0) / tile.cell);
  if (i < 0 || j < 0 || i >= tile.n || j >= tile.n) return -1;
  return tile.ground[j * tile.n + i] ?? 0;
}
