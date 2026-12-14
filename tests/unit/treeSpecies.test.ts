import { describe, expect, it } from 'vitest';
import { RoadClassCode, type NavData } from '../../src/engine/nav/NavData';
import type { PropRecord } from '../../src/engine/streaming/ChunkFormat';
import {
  assignTreeSpecies,
  splitTreeRecords,
  treeCellIndex,
  treesNear,
  type PropTree,
} from '../../src/engine/streaming/treeSpecies';

/** One straight road along x at z = 0, 20 m wide. */
function nav(cls: number): NavData {
  return {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([-100, 0, 0, 100, 0, 0]),
    edges: [{ a: 0, b: 1, pointStart: 0, pointCount: 2, cls, lanes: 4, width: 20, speedKmh: 60 }],
    walks: [],
  };
}

const LIB: Array<{ tree?: PropTree } | null> = [
  null,
  { tree: { kind: 'generic', boulevardReach: 9, streetReach: 7 } },
  { tree: { kind: 'species', boulevard: 1, street: 0, park: 0.1 } }, // palm
  { tree: { kind: 'species', boulevard: 0, street: 1, park: 0.9 } }, // broadleaf
];

function trees(z: number): PropRecord[] {
  return Array.from({ length: 60 }, (_, i) => ({ type: 1, yaw: 0, scale: 1, x: i * 3 - 90, y: 0, z }));
}
const palmShare = (rs: readonly PropRecord[]): number => rs.filter((r) => r.type === 2).length / rs.length;

describe('assignTreeSpecies', () => {
  it('lines boulevards with palms and keeps parks and side streets broadleaf', () => {
    expect(palmShare(assignTreeSpecies(trees(14), [nav(RoadClassCode.primary)], LIB, 0, 0))).toBe(1);
    expect(palmShare(assignTreeSpecies(trees(14), [nav(RoadClassCode.residential)], LIB, 0, 0))).toBe(0);
    const park = palmShare(assignTreeSpecies(trees(60), [nav(RoadClassCode.primary)], LIB, 0, 0));
    expect(park).toBeGreaterThan(0);
    expect(park).toBeLessThan(0.3);
  });

  it('is deterministic and leaves non-tree props alone', () => {
    const lamp: PropRecord = { type: 0, yaw: 0, scale: 1, x: 1, y: 0, z: 2 };
    const a = assignTreeSpecies([lamp, ...trees(5)], [], LIB, 0, 0);
    expect(a).toEqual(assignTreeSpecies([lamp, ...trees(5)], [], LIB, 0, 0));
    expect(a[0]).toBe(lamp);
    expect(a.slice(1).every((r) => r.type === 2 || r.type === 3)).toBe(true);
  });

  it('reads a boulevard in the neighbour chunk across the border', () => {
    // Chunk at z0 = 0 with only a side street far away; the primary road runs in the next chunk, 14 m from the trees.
    const own: NavData = { ...nav(RoadClassCode.residential), points: Float32Array.from([-100, 0, 200, 100, 0, 200]) };
    const nextDoor: NavData = { ...nav(RoadClassCode.primary), points: Float32Array.from([-100, 0, -14, 100, 0, -14]) };
    const local = trees(0).map((r) => ({ ...r, z: 0 }));
    expect(palmShare(assignTreeSpecies(local, [own], LIB, 0, 0))).toBeLessThan(0.3);
    expect(palmShare(assignTreeSpecies(local, [own, nextDoor], LIB, 0, 0))).toBe(1);
  });
});

describe('tree LOD', () => {
  it('splits trees from other props and maps species to their far mesh', () => {
    const lib: Array<{ tree?: PropTree } | null> = [
      null,
      { tree: { kind: 'species', boulevard: 1, street: 1, park: 1, far: 2 } },
      null,
    ];
    const lamp: PropRecord = { type: 0, yaw: 0, scale: 1, x: 0, y: 0, z: 0 };
    const tree: PropRecord = { ...lamp, type: 1, x: 5 };
    const s = splitTreeRecords([lamp, tree], lib);
    expect(s.props).toEqual([lamp]);
    expect(s.trees).toEqual([tree]);
    expect(s.treesFar).toEqual([{ ...tree, type: 2 }]);
    expect(splitTreeRecords([lamp], lib).treesFar).toBeNull();
  });

  it('switches by distance from the focus to the chunk square', () => {
    // Chunk (1, 0) spans x 250..500, z 0..250.
    expect(treesNear(1, 0, 250, 300, 100, 140)).toBe(true); // inside
    expect(treesNear(1, 0, 250, 130, 100, 140)).toBe(true); // 120 m west of the edge
    expect(treesNear(1, 0, 250, 100, 100, 140)).toBe(false); // 150 m west
    expect(treesNear(1, 0, 250, 150, 350, 140)).toBe(false); // corner, 141 m
  });
});

describe('per-cell tree LOD', () => {
  it('bins trees into 4 × 4 cells of a chunk and switches each cell by its own distance', () => {
    const cell = 62.5;
    expect(treeCellIndex(10, 10, cell, 4)).toBe(0);
    expect(treeCellIndex(70, 10, cell, 4)).toBe(1);
    expect(treeCellIndex(10, 70, cell, 4)).toBe(4);
    expect(treeCellIndex(250, 250, cell, 4)).toBe(15); // far edge clamps in
    expect(treeCellIndex(-0.01, 0, cell, 4)).toBe(0);
    // Chunk (0, 0), player 100 m west of it at z = 30: the whole chunk counts as near, but only its west cells are.
    const x = -100;
    const z = 30;
    expect(treesNear(0, 0, 250, x, z, 140)).toBe(true);
    const near = (k: number): boolean => treesNear(k % 4, Math.floor(k / 4), cell, x, z, 140);
    expect(near(treeCellIndex(10, 30, cell, 4))).toBe(true); // 100 m
    expect(near(treeCellIndex(70, 30, cell, 4))).toBe(false); // 162.5 m
    expect(near(treeCellIndex(10, 240, cell, 4))).toBe(false); // corner, ~172 m
  });
});
