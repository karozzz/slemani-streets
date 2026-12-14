import { describe, expect, it } from 'vitest';
import type { CityMap, MapRoad } from '../../src/engine/streaming/MapFormat';
import { ROUTE } from '../../src/content/map';
import { buildRouteGraph, findRoute, nearestEdge, routeGraphBuffers } from '../../src/ui/map/RouteGraph';
import { RoutePlanner } from '../../src/ui/map/RoutePlanner';

type Line = { cls: number; pts: number[]; oneway?: -1 | 0 | 1 };

function mapOf(lines: Line[]): CityMap {
  const points: number[] = [];
  const roads: MapRoad[] = lines.map((l) => {
    const pointStart = points.length / 2;
    points.push(...l.pts);
    return { pointStart, pointCount: l.pts.length / 2, cls: l.cls, width: 6, oneway: l.oneway ?? 0 };
  });
  return {
    minX: 0,
    minZ: 0,
    cell: 8,
    width: 1,
    height: 1,
    raster: new Uint8Array(1),
    roads,
    points: Float32Array.from(points),
  };
}

/** Cheapest-route search (no heuristic weighting) with the shipped snap limits. */
const EXACT = { ...ROUTE, heuristicWeight: 1 };
const build = (m: CityMap) => buildRouteGraph(m, ROUTE.classCost, ROUTE.snapM);
const route = (m: CityMap, a: [number, number], b: [number, number]) =>
  findRoute(build(m), a[0], a[1], b[0], b[1], EXACT);

describe('route graph', () => {
  it('merges a T junction: the stem endpoint joins the through road vertex', () => {
    const g = build(
      mapOf([
        { cls: 4, pts: [0, 0, 100, 0, 200, 0] },
        { cls: 4, pts: [100, 0.8, 100, 100] },
      ]),
    );
    expect(g.nodeCount).toBe(4);
    const r = findRoute(g, 200, 0, 100, 100, EXACT);
    expect(r?.length).toBeCloseTo(200, 0);
  });

  it('merges roads sharing an interior vertex (crossing at a vertex)', () => {
    const m = mapOf([
      { cls: 4, pts: [0, 0, 50, 50, 100, 100] },
      { cls: 4, pts: [100, 0, 50, 50, 0, 100] },
    ]);
    expect(build(m).nodeCount).toBe(5);
    const r = route(m, [0, 0], [0, 100]);
    expect(r?.length).toBeCloseTo(Math.hypot(50, 50) * 2, 0);
  });

  it('keeps vertices farther than the snap tolerance apart', () => {
    const m = mapOf([
      { cls: 4, pts: [0, 0, 100, 0] },
      { cls: 4, pts: [100, 5, 200, 5] },
    ]);
    expect(route(m, [0, 0], [200, 5])).toBeNull();
  });

  it('finds the shortest path on a grid with a blocked street', () => {
    // Streets share a vertex at every crossing (as the baked map does); the x = 200 street is missing.
    const lines: Line[] = [];
    for (let i = 0; i <= 4; i++) {
      const row: number[] = [];
      const col: number[] = [];
      for (let k = 0; k <= 4; k++) row.push(k * 100, i * 100);
      for (let k = 0; k <= 4; k++) col.push(i * 100, k * 100);
      lines.push({ cls: 4, pts: row });
      if (i !== 2) lines.push({ cls: 4, pts: col });
    }
    const m = mapOf(lines);
    expect(route(m, [0, 0], [400, 400])?.length).toBeCloseTo(800, 0);
    expect(route(m, [200, 0], [200, 400])?.length).toBeCloseTo(600, 0);
  });

  it('returns null when unreachable or far from any road', () => {
    const m = mapOf([
      { cls: 4, pts: [0, 0, 100, 0] },
      { cls: 4, pts: [500, 0, 600, 0] },
    ]);
    expect(route(m, [0, 0], [600, 0])).toBeNull();
    expect(route(m, [0, 0], [50, 400])).toBeNull();
  });

  it('prefers the main road over a slightly shorter minor one', () => {
    const m = mapOf([
      { cls: 0, pts: [0, 0, 0, 60, 200, 60, 200, 0] },
      { cls: 7, pts: [0, 0, 100, -5, 200, 0] },
    ]);
    const r = route(m, [0, 0], [200, 0]);
    expect(r).not.toBeNull();
    expect(Array.from(r!.points)).toContain(60);
    expect(Math.min(...Array.from(r!.points).filter((_, i) => i % 2 === 1))).toBe(0);
  });

  it('builds a city-sized grid quickly', () => {
    const lines: Line[] = [];
    for (let i = 0; i < 150; i++) {
      const pts: number[] = [];
      const pts2: number[] = [];
      for (let k = 0; k <= 100; k++) {
        pts.push(k * 30, i * 30);
        pts2.push(i * 30, k * 30);
      }
      lines.push({ cls: 4, pts }, { cls: 4, pts: pts2 });
    }
    const m = mapOf(lines);
    const t0 = performance.now();
    const g = build(m);
    const buildMs = performance.now() - t0;
    const t1 = performance.now();
    const r = findRoute(g, 0, 0, 3000, 3000, ROUTE);
    const routeMs = performance.now() - t1;
    expect(r).not.toBeNull();
    expect(buildMs).toBeLessThan(500);
    expect(routeMs).toBeLessThan(200);
  });
});

describe('route endpoints on edges', () => {
  // One long street with junctions every 100 m and a side street at x = 200.
  const street = mapOf([
    { cls: 4, pts: [0, 0, 100, 0, 200, 0, 300, 0] },
    { cls: 4, pts: [200, 0, 200, 100] },
  ]);

  it('projects a point onto the nearest edge', () => {
    const g = build(street);
    const hit = { edge: -1, t: 0, dist: 0 };
    expect(nearestEdge(g, 140, 7, 50, hit)).toBe(true);
    const a = g.edgeA[hit.edge]!;
    const b = g.edgeB[hit.edge]!;
    expect([g.nodeX[a], g.nodeX[b]].sort()).toEqual([100, 200]);
    expect(hit.dist).toBeCloseTo(7, 3);
    expect(nearestEdge(g, 140, 70, 80, hit)).toBe(true);
    expect(hit.dist).toBeCloseTo(60, 3);
    expect(nearestEdge(g, 140, 400, 50, hit)).toBe(false);
  });

  it('starts mid-street without backtracking to the junction behind', () => {
    // From 140 heading to the side street: 60 m along the street + 50 m up it (snapping to the node at 100 would
    // have added a 40 m backtrack).
    const r = route(street, [140, 0], [200, 50]);
    expect(r?.length).toBeCloseTo(110, 0);
    expect(Math.min(...Array.from(r!.points).filter((_, i) => i % 2 === 0))).toBeGreaterThanOrEqual(140);
  });

  it('routes straight along one edge when both points are on it', () => {
    const r = route(street, [120, 3], [180, -3]);
    expect(r?.length).toBeCloseTo(3 + 60 + 3, 0);
    expect(r!.points.length / 2).toBe(4);
  });

  it('includes the off-road legs in the length', () => {
    const r = route(street, [50, 30], [250, 0]);
    expect(r?.length).toBeCloseTo(30 + 200, 0);
  });

  it('re-snaps one end onto a connected road nearby when the nearest road is isolated', () => {
    const m = mapOf([
      { cls: 4, pts: [0, 0, 100, 0, 200, 0] },
      // An isolated service lane 2 m beside the start (8 m nearer than the main road), and the goal street off the far end.
      { cls: 7, pts: [0, 12, 60, 12] },
      { cls: 4, pts: [200, 0, 200, 100] },
    ]);
    const r = route(m, [30, 10], [200, 80]);
    expect(r?.length).toBeCloseTo(10 + 170 + 80, 0);
    // Too far to rejoin: no route rather than a long off-road leg.
    expect(findRoute(build(m), 30, 10, 200, 80, { ...EXACT, rejoinM: 5 })).toBeNull();
  });

  it('exposes every typed array exactly once for transfer', () => {
    const bufs = routeGraphBuffers(build(street));
    expect(new Set(bufs).size).toBe(bufs.length);
  });
});

describe('one-way streets', () => {
  // A 100 m square block: the bottom street (0,0)→(100,0) is one-way eastbound, the rest two-way.
  const block = mapOf([
    { cls: 4, pts: [0, 0, 100, 0], oneway: 1 },
    { cls: 4, pts: [100, 0, 100, 100, 0, 100, 0, 0] },
  ]);
  const g = build(block);
  const go = (a: [number, number], b: [number, number], car: boolean) =>
    findRoute(g, a[0], a[1], b[0], b[1], EXACT, car);

  it('drives with the one-way but goes round the block instead of against it', () => {
    expect(go([0, 0], [100, 0], true)?.length).toBeCloseTo(100, 0);
    expect(go([100, 0], [0, 0], true)?.length).toBeCloseTo(300, 0);
    expect(go([100, 0], [0, 0], false)?.length).toBeCloseTo(100, 0);
  });

  it('honours direction for a start and goal on the same one-way edge', () => {
    expect(go([20, 0], [80, 0], true)?.length).toBeCloseTo(60, 0);
    // Westward along an eastbound street: out to the east end, round the block, back in from the west.
    expect(go([80, 0], [20, 0], true)?.length).toBeCloseTo(20 + 300 + 20, 0);
  });

  it('respects a backward one-way (points drawn against the driving direction)', () => {
    const back = build(
      mapOf([
        { cls: 4, pts: [0, 0, 100, 0], oneway: -1 },
        { cls: 4, pts: [100, 0, 100, 100, 0, 100, 0, 0] },
      ]),
    );
    expect(findRoute(back, 100, 0, 0, 0, EXACT, true)?.length).toBeCloseTo(100, 0);
    expect(findRoute(back, 0, 0, 100, 0, EXACT, true)?.length).toBeCloseTo(300, 0);
  });

  it('falls back to ignoring one-ways when only the wrong way leads there', () => {
    const dead = build(mapOf([{ cls: 4, pts: [0, 0, 100, 0], oneway: 1 }]));
    expect(findRoute(dead, 100, 0, 0, 0, EXACT, true)?.length).toBeCloseTo(100, 0);
  });

  it('re-plans when the player gets in or out of a car', () => {
    const p = new RoutePlanner(g);
    const walk = p.update(0, 100, 0, { x: 0, z: 0 }, false);
    expect(walk?.remaining).toBeCloseTo(100, 0);
    const drive = p.update(1, 100, 0, { x: 0, z: 0 }, true);
    expect(drive).not.toBe(walk);
    expect(drive?.remaining).toBeCloseTo(300, 0);
    expect(p.update(2, 100, 0, { x: 0, z: 0 }, true)).toBe(drive);
  });
});

describe('route planner', () => {
  const line = mapOf([
    { cls: 4, pts: [0, 0, 100, 0, 200, 0, 300, 0] },
    { cls: 4, pts: [0, 0, 0, 100] },
  ]);

  it('plans on goal change, trims what was passed and reports the remaining length', () => {
    const p = new RoutePlanner(build(line));
    const r = p.update(0, 0, 0, { x: 300, z: 0 });
    expect(r?.remaining).toBeCloseTo(300, 0);
    const again = p.update(100, 150, 0, { x: 300, z: 0 });
    expect(again).toBe(r);
    expect(again?.remaining).toBeCloseTo(150, 0);
    expect(again?.first).toBeGreaterThan(1);
  });

  it('re-plans after drifting away, but not faster than the interval', () => {
    const p = new RoutePlanner(build(line));
    const r = p.update(0, 0, 0, { x: 300, z: 0 });
    expect(p.update(100, 0, 90, { x: 300, z: 0 })).toBe(r);
    const next = p.update(ROUTE.minIntervalMs + 1, 0, 90, { x: 300, z: 0 });
    expect(next).not.toBe(r);
    expect(next?.remaining).toBeCloseTo(390, 0);
  });

  it('re-plans immediately when the goal moves, and clears without a goal', () => {
    const p = new RoutePlanner(build(line));
    const r = p.update(0, 0, 0, { x: 300, z: 0 });
    const moved = p.update(1, 0, 0, { x: 0, z: 100 });
    expect(moved).not.toBe(r);
    expect(moved?.remaining).toBeCloseTo(100, 0);
    expect(p.update(2, 0, 0, null)).toBeNull();
  });

  it('has no route until a pending graph arrives, then plans', async () => {
    let resolve: (g: ReturnType<typeof build>) => void = () => undefined;
    const p = new RoutePlanner(new Promise((r) => (resolve = r)));
    expect(p.ready).toBe(false);
    expect(p.update(0, 0, 0, { x: 300, z: 0 })).toBeNull();
    resolve(build(line));
    await Promise.resolve();
    expect(p.ready).toBe(true);
    expect(p.update(1, 0, 0, { x: 300, z: 0 })?.remaining).toBeCloseTo(300, 0);
  });

  it('gives null for an unreachable goal and retries only after the player moves', () => {
    const p = new RoutePlanner(build(line));
    expect(p.update(0, 0, 0, { x: 900, z: 900 })).toBeNull();
    expect(p.update(2000, 5, 0, { x: 900, z: 900 })).toBeNull();
  });
});
