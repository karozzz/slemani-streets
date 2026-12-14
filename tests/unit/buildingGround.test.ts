import { describe, expect, it } from 'vitest';
import { tileHeightAt } from '../../src/engine/render/TerrainMesh';
import { latticeHeight, ringGroundRange, type XZ } from '../../tools/city/lib/geom';

const CELL = 250 / 64;

describe('building ground range on the terrain lattice', () => {
  it('uses the same triangles as the drawn terrain tile', () => {
    const n = 9;
    const heights = new Float32Array(n * n).map((_, k) => Math.sin(k * 1.7) * 3 + (k % 5));
    const tile = { n, cell: CELL, heights, ground: new Uint8Array(n * n) };
    const vertex = (i: number, j: number): number => heights[j * n + i] ?? Number.NaN;
    for (let s = 0; s < 200; s++) {
      const x = ((s * 0.37) % 1) * (n - 1) * CELL;
      const z = ((s * 0.61) % 1) * (n - 1) * CELL;
      expect(latticeHeight(x, z, vertex, CELL)).toBeCloseTo(tileHeightAt(tile, 0, 0, x, z), 5);
    }
  });

  it('finds a dip and a crest between the corners of a wall', () => {
    // A trench along lattice column 5 and a ridge along row 7; every footprint corner stands on flat 0 m ground.
    const vertex = (i: number, j: number): number => (i === 5 ? -2 : 0) + (j === 7 ? 3 : 0);
    const ring: XZ[] = [
      [1.5 * CELL, 1.5 * CELL],
      [9.5 * CELL, 1.5 * CELL],
      [9.5 * CELL, 9.5 * CELL],
      [1.5 * CELL, 9.5 * CELL],
    ];
    const corners = ring.map(([x, z]) => latticeHeight(x, z, vertex, CELL));
    expect(Math.min(...corners)).toBe(0);
    expect(Math.max(...corners)).toBe(0);
    const range = ringGroundRange([ring], vertex, CELL);
    expect(range.min).toBeCloseTo(-2, 5);
    expect(range.max).toBeCloseTo(3, 5);
  });

  it('is exact on a sloped plane', () => {
    const vertex = (i: number, j: number): number => (i * 0.5 - j * 0.25) * CELL;
    const ring: XZ[] = [
      [3, 4],
      [40, 7],
      [22, 31],
    ];
    const plane = ([x, z]: XZ): number => x * 0.5 - z * 0.25;
    const range = ringGroundRange([ring], vertex, CELL);
    expect(range.min).toBeCloseTo(Math.min(...ring.map(plane)), 5);
    expect(range.max).toBeCloseTo(Math.max(...ring.map(plane)), 5);
  });
});
