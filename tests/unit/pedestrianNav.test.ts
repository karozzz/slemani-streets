import { describe, expect, it } from 'vitest';
import { WalkKind, type NavData } from '../../src/engine/nav/NavData';
import { PEDESTRIAN_LANE_DENSITY, pedestrianNav } from '../../src/engine/nav/pedestrianNav';

const square = (x0: number, x1: number): [number, number][] => [
  [x0, 5],
  [x1, 5],
  [x1, 95],
  [x0, 95],
];

/** Chunk 0_0 (100 m): lane A runs inside the square (x 20..40), lane B outside (x 70..90); one sidewalk and one baked ramp walk beside A. */
function chunk(): NavData {
  const points = Float32Array.from([20, 1, 50, 40, 1, 50, 70, 1, 50, 90, 1, 50, 20, 1.2, 54, 30, 1.2, 54, 40, 1.2, 54]);
  const lane = { lanes: 1, width: 4, speedKmh: 20, cls: 6 };
  return {
    originX: 0,
    originZ: 0,
    points,
    edges: [
      { a: 1, b: 2, pointStart: 0, pointCount: 2, ...lane },
      { a: 3, b: 4, pointStart: 2, pointCount: 2, ...lane },
    ],
    walks: [
      { pointStart: 4, pointCount: 3, density: 40, kind: WalkKind.sidewalk },
      { pointStart: 4, pointCount: 3, density: 40, kind: WalkKind.pedestrian },
    ],
  };
}

describe('pedestrian landmark areas on the nav data', () => {
  it('turns lanes inside into walks on their centreline, keeps lanes outside and drops the sidewalk and pedestrian walks inside', () => {
    const out = pedestrianNav(chunk(), [{ polygon: square(10, 50), margin: 0, links: [], laneWalks: true }], 100);
    expect(out.edges.map((e) => [e.a, e.b])).toEqual([[3, 4]]);
    expect(out.walks).toEqual([
      { pointStart: 0, pointCount: 2, density: PEDESTRIAN_LANE_DENSITY, kind: WalkKind.footway },
    ]);
  });

  it('drops lanes inside without a walk when the area says laneWalks: false', () => {
    const out = pedestrianNav(chunk(), [{ polygon: square(10, 50), margin: 0, links: [], laneWalks: false }], 100);
    expect(out.edges.map((e) => [e.a, e.b])).toEqual([[3, 4]]);
    expect(out.walks).toEqual([]);
  });

  it('adds a link walk only to the chunk holding its first point', () => {
    const link: [number, number, number][] = [
      [45, 2, 50],
      [60, 3, 50],
      [120, 4, 50],
    ];
    const area = { polygon: square(10, 50), margin: 0, links: [link], laneWalks: true };
    const own = pedestrianNav(chunk(), [area], 100);
    const walk = own.walks.at(-1);
    expect(walk).toMatchObject({ pointCount: 3, kind: WalkKind.footway });
    const start = (walk?.pointStart ?? 0) * 3;
    expect(Array.from(own.points.slice(start, start + 9))).toEqual(link.flat());
    const next = pedestrianNav({ ...chunk(), originX: 100 }, [area], 100);
    expect(next.walks.some((w) => w.pointCount === 3 && w.kind === WalkKind.footway)).toBe(false);
  });

  it('leaves the nav data alone without areas', () => {
    const nav = chunk();
    expect(pedestrianNav(nav, [], 100)).toBe(nav);
  });
});
