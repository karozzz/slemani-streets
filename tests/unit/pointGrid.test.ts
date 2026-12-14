import { describe, expect, it } from 'vitest';
import { PointGrid, PointList } from '../../src/engine/core/PointGrid';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('PointList', () => {
  it('grows past its capacity and clears without reallocating', () => {
    const l = new PointList(2);
    for (let i = 0; i < 9; i++) l.push(i, -i, i * 2, 0);
    expect(l.count).toBe(9);
    expect(l.x[8]).toBe(8);
    expect(l.z[8]).toBe(-8);
    expect(l.vx[4]).toBe(8);
    const buffer = l.x;
    l.clear();
    expect(l.count).toBe(0);
    l.push(1, 2, 3, 4);
    expect(l.x).toBe(buffer);
  });
});

describe('PointGrid', () => {
  it('returns exactly the points inside a box, each once (matches brute force)', () => {
    const r = rng(7);
    const list = new PointList();
    for (let i = 0; i < 600; i++) list.push((r() - 0.5) * 900, (r() - 0.5) * 900, 0, 0);
    // A small table forces many cells to share buckets.
    const grid = new PointGrid(16, 64);
    grid.build(list);
    for (let q = 0; q < 200; q++) {
      const x0 = (r() - 0.5) * 1000;
      const z0 = (r() - 0.5) * 1000;
      const x1 = x0 + r() * 120;
      const z1 = z0 + r() * 120;
      const n = grid.query(x0, z0, x1, z1);
      const got = Array.from(grid.result.subarray(0, n)).sort((a, b) => a - b);
      const want: number[] = [];
      for (let i = 0; i < list.count; i++) {
        const x = list.x[i] ?? 0;
        const z = list.z[i] ?? 0;
        if (x >= x0 && x <= x1 && z >= z0 && z <= z1) want.push(i);
      }
      expect(got).toEqual(want);
    }
  });

  it('handles negative coordinates, rebuilds and empty lists', () => {
    const list = new PointList();
    const grid = new PointGrid(10);
    grid.build(list);
    expect(grid.query(-100, -100, 100, 100)).toBe(0);
    list.push(-0.5, -0.5, 0, 0);
    list.push(-10.5, 3, 0, 0);
    grid.build(list);
    expect(grid.query(-1, -1, 0, 0)).toBe(1);
    expect(grid.result[0]).toBe(0);
    list.clear();
    list.push(50, 50, 0, 0);
    grid.build(list);
    expect(grid.query(-1, -1, 0, 0)).toBe(0);
    expect(grid.query(40, 40, 60, 60)).toBe(1);
  });
});
