import { describe, expect, it } from 'vitest';
import { terrainGridArrays } from '../../src/engine/render/terrainGrid';
import {
  clipPolyline,
  gridStep,
  nativeGrid,
  nativeHeight,
  tileHeight,
  toBlender,
  triangleOutline,
} from '../../tools/landmarks/site';

describe('landmark site sheet', () => {
  // A 3×3 tile whose two triangles per cell are not coplanar, so the wrong diagonal gives a different height.
  const tile = { n: 3, cell: 10, heights: new Float32Array([0, 4, 0, 2, 9, 1, 0, 3, 5]), ground: new Uint8Array(9) };

  it('samples terrain on the same triangles as the rendered grid', () => {
    const { position, index } = terrainGridArrays(tile, 100, 200);
    for (const [x, z] of [
      [102, 203],
      [108, 207],
      [113, 218],
      [119.5, 210.5],
    ] as const) {
      // Barycentric height from the grid triangle that contains (x, z).
      let found: number | null = null;
      for (let t = 0; t < index.length && found === null; t += 3) {
        const p = [0, 1, 2].map((k) => (index[t + k] ?? 0) * 3);
        const [a, b, c] = p.map((o) => [position[o] ?? 0, position[o + 1] ?? 0, position[o + 2] ?? 0]) as [
          number[],
          number[],
          number[],
        ];
        const det =
          ((b[2] ?? 0) - (c[2] ?? 0)) * ((a[0] ?? 0) - (c[0] ?? 0)) +
          ((c[0] ?? 0) - (b[0] ?? 0)) * ((a[2] ?? 0) - (c[2] ?? 0));
        const l1 =
          (((b[2] ?? 0) - (c[2] ?? 0)) * (x - (c[0] ?? 0)) + ((c[0] ?? 0) - (b[0] ?? 0)) * (z - (c[2] ?? 0))) / det;
        const l2 =
          (((c[2] ?? 0) - (a[2] ?? 0)) * (x - (c[0] ?? 0)) + ((a[0] ?? 0) - (c[0] ?? 0)) * (z - (c[2] ?? 0))) / det;
        const l3 = 1 - l1 - l2;
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) found = l1 * (a[1] ?? 0) + l2 * (b[1] ?? 0) + l3 * (c[1] ?? 0);
      }
      expect(tileHeight(tile, 100, 200, x, z)).toBeCloseTo(found ?? NaN, 6);
    }
  });

  it('keeps only the runs of a polyline inside the region', () => {
    const runs = clipPolyline(
      [
        [-10, 0],
        [30, 0],
      ],
      (x) => (x >= 0 && x <= 5) || x >= 20,
      1,
    );
    expect(runs.length).toBe(2);
    expect(runs[0]?.[0]).toEqual([0, 0]);
    expect(runs[0]?.at(-1)).toEqual([5, 0]);
    expect(runs[1]?.at(-1)).toEqual([30, 0]);
  });

  it('outlines roofs, frames and sizes the grid', () => {
    // Four roofs sharing edges (a 2×2 block): the outline runs round the block and skips the inner corner.
    const sq = (x: number, z: number): Array<readonly [[number, number], [number, number], [number, number]]> => [
      [
        [x, z],
        [x + 1, z],
        [x + 1, z + 1],
      ],
      [
        [x, z],
        [x + 1, z + 1],
        [x, z + 1],
      ],
    ];
    const outline = triangleOutline([...sq(0, 0), ...sq(1, 0), ...sq(0, 1), ...sq(1, 1)]);
    expect(outline).toHaveLength(8);
    expect(outline).not.toContainEqual([1, 1]);
    expect(toBlender({ cx: 10, cz: 20 }, [13, 15])).toEqual([3, 5]);
    expect(
      gridStep([
        [0, 0],
        [59, 0],
        [0, 30],
      ]),
    ).toBe(2.5);
    expect(
      gridStep([
        [0, 0],
        [61, 0],
        [0, 30],
      ]),
    ).toBe(5);
  });

  it('reproduces the visible terrain from its native vertices in Blender XY (ground sheet)', () => {
    const height = (x: number, z: number): number => tileHeight(tile, 100, 200, x, z);
    const frame = { cx: 112.3, cz: 211.7 };
    const g = nativeGrid(height, frame, 10, [-12, -8], [7, 11]);
    expect(g.cols).toBe(3);
    expect(g.rowCount).toBe(3);
    for (const [x, z] of [
      [102, 203],
      [108, 209],
      [113, 207],
      [117.5, 216],
      [104, 218.5],
    ] as const) {
      expect(nativeHeight(g, x - frame.cx, -(z - frame.cz))).toBeCloseTo(height(x, z), 6);
    }
  });
});
