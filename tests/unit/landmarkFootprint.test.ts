import { describe, expect, it } from 'vitest';
import {
  cellKeys,
  distanceToPolygonEdge,
  dropMaskedTriangles,
  insideFootprint,
  landmarkVertexMask,
  lodNear,
  LOD_EDGE_GUARD,
  orientedFrame,
  pointInPolygon,
  type FootprintFilter,
  type XZ,
} from '../../src/game/world/LandmarkFootprint';
import { SLEMANI_LANDMARK_OVERRIDES } from '../../src/content/landmarkModels';

const square: XZ[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

/** Two unit-box "buildings" side by side as world-space triangles: A inside the footprint, B next door. */
function twoBuildings(): { world: Float32Array; index: Uint32Array; styles: Float32Array } {
  const verts: number[] = [];
  const styles: number[] = [];
  const index: number[] = [];
  const wall = (x0: number, x1: number, z: number, style: number): void => {
    const b = verts.length / 3;
    verts.push(x0, 0, z, x1, 0, z, x1, 5, z, x0, 5, z);
    styles.push(style, style, style, style);
    index.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  wall(2, 8, 2, 3); // landmark wall (glass tower style)
  wall(2, 8, 8, 3);
  wall(10, 16, 4, 1); // neighbour sharing the x = 10 edge, starts on the outline
  wall(10, 10, 0, 1); // degenerate neighbour sliver lying exactly on the shared edge, other style
  return { world: Float32Array.from(verts), index: Uint32Array.from(index), styles: Float32Array.from(styles) };
}

describe('landmark footprint maths', () => {
  it('point in polygon and distance to the outline', () => {
    expect(pointInPolygon(5, 5, square)).toBe(true);
    expect(pointInPolygon(11, 5, square)).toBe(false);
    expect(distanceToPolygonEdge(12, 5, square)).toBeCloseTo(2, 6);
    expect(distanceToPolygonEdge(5, 5, square)).toBeCloseTo(5, 6);
    expect(insideFootprint(11.5, 5, square, 2)).toBe(true);
    expect(insideFootprint(12.5, 5, square, 2)).toBe(false);
  });

  it('drops only triangles whose three vertices are inside, in range and of the landmark style', () => {
    const { world, index, styles } = twoBuildings();
    const filter: FootprintFilter = { polygon: square, margin: 0.5, minY: -10, maxY: 100, styles: [3] };
    const mask = landmarkVertexMask(world, styles, filter);
    expect(Array.from(mask)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    const kept = dropMaskedTriangles(index, mask);
    expect(kept).not.toBeNull();
    // The two landmark walls (4 triangles) go; both neighbour walls stay, with their original indices.
    expect(Array.from(kept ?? [])).toEqual(Array.from(index.slice(12)));
  });

  it('without style data, neighbours that only touch the outline keep the triangles that leave it', () => {
    const { world, index } = twoBuildings();
    const filter: FootprintFilter = { polygon: square, margin: 0.5, minY: -10, maxY: 100, styles: null };
    const mask = landmarkVertexMask(world, null, filter);
    const kept = dropMaskedTriangles(index, mask);
    // Neighbour wall x 10..16 has vertices outside → kept; the sliver on the edge is inside → dropped.
    expect(Array.from(kept ?? [])).toEqual(Array.from(index.slice(12, 18)));
  });

  it('respects the height range and returns null when nothing is hidden', () => {
    const { world, index, styles } = twoBuildings();
    const high: FootprintFilter = { polygon: square, margin: 0.5, minY: 50, maxY: 100, styles: [3] };
    expect(dropMaskedTriangles(index, landmarkVertexMask(world, styles, high))).toBeNull();
  });

  it('oriented frame finds the long axis of a rotated rectangle', () => {
    const a = 0.6;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const rect: XZ[] = [
      [-20, -8],
      [20, -8],
      [20, 8],
      [-20, 8],
    ].map(([u, v]) => [100 + (u as number) * c - (v as number) * s, 50 + (u as number) * s + (v as number) * c]);
    const f = orientedFrame(rect);
    expect(f.cx).toBeCloseTo(100, 6);
    expect(f.cz).toBeCloseTo(50, 6);
    expect(f.halfLong).toBeCloseTo(20, 6);
    expect(f.halfShort).toBeCloseTo(8, 6);
    // Long axis parallel to (cos a, sin a) — either direction.
    expect(Math.abs(Math.cos(f.angle) * c + Math.sin(f.angle) * s)).toBeCloseTo(1, 6);
  });

  it('cell keys cover every chunk the footprint touches', () => {
    expect(cellKeys(square, 1, 250)).toEqual(['-1_-1', '0_-1', '-1_0', '0_0']);
    expect(
      cellKeys(
        [
          [300, 300],
          [310, 300],
          [310, 310],
        ],
        0,
        250,
      ),
    ).toEqual(['1_1']);
  });

  it('content footprints are sane (Grand Millennium ≈ 41 × 32 m, NW–SE long axis)', () => {
    const gm = SLEMANI_LANDMARK_OVERRIDES.find((o) => o.id === 'grand_millennium');
    expect(gm).toBeDefined();
    const f = orientedFrame(gm?.footprint ?? []);
    expect(f.halfLong * 2).toBeGreaterThan(38);
    expect(f.halfLong * 2).toBeLessThan(44);
    expect(f.halfShort * 2).toBeGreaterThan(29);
    expect(f.halfShort * 2).toBeLessThan(35);
    for (const o of SLEMANI_LANDMARK_OVERRIDES) expect(o.hideMaxY).toBeGreaterThan(o.hideMinY);
  });
});

describe('lodNear', () => {
  it('switches to the full model inside 90 % of lodDistance and back to the LOD only past lodDistance', () => {
    expect(lodNear(false, 330, 350)).toBe(false);
    expect(lodNear(false, 310, 350)).toBe(true);
    expect(lodNear(true, 340, 350)).toBe(true);
    expect(lodNear(true, 360, 350)).toBe(false);
  });

  it('keeps the full model within LOD_EDGE_GUARD of its bounds however far the centre is', () => {
    expect(lodNear(false, 400, 235, 20)).toBe(true);
    expect(lodNear(false, 400, 235, LOD_EDGE_GUARD * 0.95)).toBe(false);
    expect(lodNear(true, 400, 235, LOD_EDGE_GUARD * 0.95)).toBe(true);
    expect(lodNear(true, 400, 235, LOD_EDGE_GUARD + 1)).toBe(false);
  });
});

describe('insideFootprint one-pass form', () => {
  it('agrees with point-in-polygon plus edge distance on random points', () => {
    const poly: XZ[] = [
      [0, 0],
      [30, 4],
      [22, 20],
      [10, 12],
      [4, 28],
      [-8, 14],
    ];
    let seed = 7;
    const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const margin of [0, 0.5, 3]) {
      for (let k = 0; k < 2000; k++) {
        const x = rnd() * 60 - 15;
        const z = rnd() * 50 - 10;
        const want = pointInPolygon(x, z, poly) || distanceToPolygonEdge(x, z, poly) <= margin;
        expect(insideFootprint(x, z, poly, margin)).toBe(want);
      }
    }
  });
});
