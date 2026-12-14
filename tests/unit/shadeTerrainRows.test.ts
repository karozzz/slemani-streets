import { describe, expect, it } from 'vitest';
import type { BufferAttribute } from 'three/webgpu';
import {
  buildTerrainGeometry,
  GROUND_ATTRIBUTE,
  shadeTerrain,
  type TerrainShader,
} from '../../src/engine/render/TerrainMesh';
import type { TerrainTile } from '../../src/engine/streaming/ChunkFormat';

const n = 17;
const tile: TerrainTile = {
  n,
  cell: 4,
  heights: Float32Array.from({ length: n * n }, (_, k) => (k % 7) * 0.5),
  ground: Uint8Array.from({ length: n * n }, (_, k) => k % 7),
};
const flat: TerrainShader = (_x, _z, _h, _cls, out) => {
  out.r = out.g = out.b = 0.1;
};
const varied: TerrainShader = (x, z, h, cls, out) => {
  out.r = (x % 13) / 13;
  out.g = (z % 11) / 11;
  out.b = h / 4;
  out.veg = cls / 7;
  out.water = 1 - cls / 7;
};

describe('shadeTerrain row slices', () => {
  it('slices in any order give the same result as one full pass, and upload only their bands', () => {
    const full = buildTerrainGeometry(tile, 10, 20, flat);
    shadeTerrain(full, tile, 10, 20, varied);
    const sliced = buildTerrainGeometry(tile, 10, 20, flat);
    const color = sliced.getAttribute('color') as BufferAttribute;
    color.clearUpdateRanges();
    for (const [from, to] of [
      [8, 16],
      [0, 8],
      [16, 40],
    ] as const) {
      shadeTerrain(sliced, tile, 10, 20, varied, undefined, { from, to });
    }
    expect(Array.from(color.array)).toEqual(Array.from((full.getAttribute('color') as BufferAttribute).array));
    expect(Array.from((sliced.getAttribute(GROUND_ATTRIBUTE) as BufferAttribute).array)).toEqual(
      Array.from((full.getAttribute(GROUND_ATTRIBUTE) as BufferAttribute).array),
    );
    expect(color.updateRanges).toEqual([
      { start: 8 * n * 4, count: 8 * n * 4 },
      { start: 0, count: 8 * n * 4 },
      { start: 16 * n * 4, count: 1 * n * 4 },
    ]);
  });

  it('writes the weed share into the colour alpha, 1 unless the shader clears it', () => {
    const noWeedsWest: TerrainShader = (x, _z, _h, _cls, out) => {
      if (x < 30) out.weeds = 0;
    };
    const g = buildTerrainGeometry(tile, 10, 20, noWeedsWest);
    const col = (g.getAttribute('color') as BufferAttribute).array;
    expect(col[3]).toBe(0); // x 10
    expect(col[(n - 1) * 4 + 3]).toBe(1); // x 74
  });

  it('an empty row range touches nothing', () => {
    const g = buildTerrainGeometry(tile, 0, 0, flat);
    const before = Array.from((g.getAttribute('color') as BufferAttribute).array);
    shadeTerrain(g, tile, 0, 0, varied, undefined, { from: 5, to: 5 });
    expect(Array.from((g.getAttribute('color') as BufferAttribute).array)).toEqual(before);
  });
});
