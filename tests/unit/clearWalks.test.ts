import { describe, expect, it } from 'vitest';
import type { NavData } from '../../src/engine/nav/NavData';
import { clearWalks } from '../../src/engine/nav/clearWalks';

/** One straight walk along z = 0 from x = 0 to x = 100, a point every 10 m. */
function line(): NavData {
  const points: number[] = [];
  for (let x = 0; x <= 100; x += 10) points.push(x, 0, 0);
  return {
    originX: 0,
    originZ: 0,
    points: Float32Array.from(points),
    edges: [],
    walks: [{ pointStart: 0, pointCount: 11, density: 40, kind: 1 }],
  };
}

const square = (x0: number, x1: number): [number, number][] => [
  [x0, -5],
  [x1, -5],
  [x1, 5],
  [x0, 5],
];

describe('crowd walks cut out of clearCrowd areas', () => {
  it('splits a walk around a pool and keeps both banks', () => {
    const out = clearWalks(line(), [{ polygon: square(35, 65), margin: 0 }]);
    // Points 40, 50, 60 are in the water: 0..30 and 70..100 stay.
    expect(out.walks.map((w) => [w.pointStart, w.pointCount])).toEqual([
      [0, 4],
      [7, 4],
    ]);
    expect(out.walks[0]?.density).toBe(40);
  });

  it('cuts a segment whose ends are dry but whose middle crosses the water', () => {
    const out = clearWalks(line(), [{ polygon: square(43, 47), margin: 0 }]);
    expect(out.walks.map((w) => [w.pointStart, w.pointCount])).toEqual([
      [0, 5],
      [5, 6],
    ]);
  });

  it('drops pieces shorter than two points and leaves walks without clearings alone', () => {
    const nav = line();
    expect(clearWalks(nav, [])).toBe(nav);
    const out = clearWalks(nav, [{ polygon: square(5, 100), margin: 1 }]);
    expect(out.walks).toEqual([]);
  });
});
