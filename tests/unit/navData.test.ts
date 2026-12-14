import { describe, expect, it } from 'vitest';
import { decodeNav, encodeNav, polylineLengths, samplePolyline, type PathPose } from '../../src/engine/nav/NavData';

describe('nav data', () => {
  it('round-trips points, nodes, edges and walks', () => {
    const points = Float32Array.from([0, 1, 0, 10, 1.5, 0, 10, 2, -20, -5, 0.3, 3]);
    const bytes = encodeNav({
      originX: 2000,
      originZ: -1500,
      points: points.map((v, i) => (i % 3 === 0 ? v + 2000 : i % 3 === 2 ? v - 1500 : v)),
      edges: [{ a: 0, b: 1, pointStart: 0, pointCount: 3, cls: 2, lanes: 2, width: 11.5, speedKmh: 50, flags: 5 }],
      walks: [{ pointStart: 3, pointCount: 1, density: 200, kind: 1 }],
      signals: [7, 70000],
    });
    const nav = decodeNav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const back = Array.from(nav.points).map((v, i) => (i % 3 === 0 ? v - 2000 : i % 3 === 2 ? v + 1500 : v));
    expect(back.map((v) => Math.round(v * 10) / 10)).toEqual(Array.from(points).map((v) => Math.round(v * 10) / 10));
    expect(nav.originX).toBe(2000);
    expect(nav.edges[0]).toEqual({
      a: 0,
      b: 1,
      pointStart: 0,
      pointCount: 3,
      cls: 2,
      lanes: 2,
      width: 11.5,
      speedKmh: 50,
      flags: 5,
    });
    expect(nav.signals).toEqual([7, 70000]);
    expect(nav.walks[0]).toEqual({ pointStart: 3, pointCount: 1, density: 200, kind: 1 });
  });

  it('samples along a polyline with direction', () => {
    const pts = Float32Array.from([0, 0, 0, 10, 0, 0, 10, 4, -10]);
    const lengths = polylineLengths(pts, 0, 3);
    expect(lengths[2]).toBeCloseTo(20, 5);
    const pose: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    samplePolyline(pts, 0, lengths, 5, pose);
    expect(pose.x).toBeCloseTo(5);
    expect(pose.dx).toBeCloseTo(1);
    samplePolyline(pts, 0, lengths, 15, pose);
    expect(pose.z).toBeCloseTo(-5);
    expect(pose.y).toBeCloseTo(2);
    expect(pose.dz).toBeCloseTo(-1);
    samplePolyline(pts, 0, lengths, 99, pose);
    expect(pose.z).toBeCloseTo(-10);
  });
});

describe('NavWorld', () => {
  it('stitches chunks into a graph and unlinks them on removal', async () => {
    const { NavWorld } = await import('../../src/engine/nav/NavWorld');
    const world = new NavWorld();
    const edge = (a: number, b: number, start: number) => ({
      a,
      b,
      pointStart: start,
      pointCount: 2,
      cls: 4,
      lanes: 1,
      width: 6.5,
      speedKmh: 30,
    });
    world.add('0_0', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 100, 0, 0, 5, 0.2, 5, 5, 0.2, 60]),
      edges: [edge(1, 2, 0)],
      walks: [{ pointStart: 2, pointCount: 2, density: 200, kind: 0 }],
    });
    world.add('1_0', {
      originX: 250,
      originZ: 0,
      points: Float32Array.from([100, 0, 0, 100, 0, 80, 8, 0.2, 63, 30, 0.2, 63]),
      edges: [edge(2, 3, 0)],
      walks: [{ pointStart: 2, pointCount: 2, density: 50, kind: 0 }],
    });
    expect(world.edgesAt(2)).toHaveLength(2);
    expect(world.nearestEdge(50, 3)?.distance).toBeCloseTo(3);
    const end = world.nearestWalkEnd(5, 60, 6, -1, 0);
    expect(end).not.toBeNull();
    world.remove('1_0');
    expect(world.edgesAt(2)).toHaveLength(1);
    expect(world.edgesAt(3)).toHaveLength(0);
    expect(world.walks.size).toBe(1);
  });
});

describe('roundabout bake', () => {
  it('flags a round face of the lane graph as a counter-clockwise ring, and leaves square blocks alone', async () => {
    const { markRoundabouts } = await import('../../tools/city/10-nav');
    const { EdgeFlag } = await import('../../src/engine/nav/NavData');
    type XZ = [number, number];
    const bucket = {
      points: [] as number[],
      edges: [] as import('../../src/engine/nav/NavData').NavEdge[],
      walks: [],
      signals: [],
    };
    const graph: Parameters<typeof markRoundabouts>[0][number][] = [];
    const add = (a: number, b: number, pts: XZ[]): void => {
      graph.push({ a, b, pts, bucket, index: bucket.edges.length });
      bucket.edges.push({ a, b, pointStart: 0, pointCount: pts.length, cls: 1, lanes: 1, width: 8, speedKmh: 40 });
    };
    // Ring of radius 30 in four arcs, drawn clockwise on the map (+z is south), with a spoke out of each node.
    const at = (deg: number, r = 30): XZ => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
    for (let k = 0; k < 4; k++) {
      const arc: XZ[] = [];
      for (let d = 0; d <= 90; d += 10) arc.push(at(k * 90 + d));
      add(k, (k + 1) % 4, arc);
      add(k, 10 + k, [at(k * 90), at(k * 90, 200)]);
    }
    // A 100 m square block next to it.
    add(20, 21, [
      [300, 0],
      [400, 0],
    ]);
    add(21, 22, [
      [400, 0],
      [400, 100],
    ]);
    add(22, 23, [
      [400, 100],
      [300, 100],
    ]);
    add(23, 20, [
      [300, 100],
      [300, 0],
    ]);
    expect(markRoundabouts(graph)).toBe(1);
    const ring = bucket.edges.filter((e) => (e.flags ?? 0) & EdgeFlag.roundabout);
    expect(ring.map((e) => e.a)).toEqual([0, 1, 2, 3]);
    // Arcs run with increasing angle, i.e. clockwise on the map, so traffic keeping right drives them backwards.
    for (const e of ring) expect(e.flags).toBe(EdgeFlag.roundabout | EdgeFlag.backwardOnly);
  });
});
