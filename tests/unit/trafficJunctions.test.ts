import { BoxGeometry, MeshBasicMaterial } from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import { TRAFFIC } from '../../src/content/traffic';
import { PointList } from '../../src/engine/core/PointGrid';
import { EdgeFlag } from '../../src/engine/nav/NavData';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { Physics } from '../../src/engine/physics/Physics';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { TrafficSystem, type TrafficModel } from '../../src/game/systems/TrafficSystem';
import { obbOverlap } from '../../src/game/systems/trafficMath';

interface CarView {
  x: number;
  z: number;
  dx: number;
  dz: number;
  s: number;
  dir: 1 | -1;
  lane: number;
  speed: number;
  cruise: number;
  edge: number;
  holds: number;
  uturn: object | null;
}

const DT = 1 / 60;
const NONE = new PointList(4);

function model(capacity: number): TrafficModel {
  return {
    batch: new InstanceBatch(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), capacity),
    length: 4.55,
    width: 1.8,
    height: 1.5,
    colors: () => [0, 0, 0, 0, 0, 0, 0, 0],
    weight: 1,
    carjackable: true,
    model: 'sedan',
    taxi: false,
  };
}

const edge = (a: number, b: number, pointStart: number, pointCount = 2, flags = 0) => ({
  a,
  b,
  pointStart,
  pointCount,
  flags,
  cls: 3,
  lanes: 1,
  width: 7,
  speedKmh: 40,
});

/** n × n crossroads `step` m apart. */
function grid(n: number, step: number, signals: number[] = []): NavWorld {
  const points: number[] = [];
  const edges: ReturnType<typeof edge>[] = [];
  const node = (i: number, j: number): number => i * n + j + 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i < n - 1) {
        edges.push(edge(node(i, j), node(i + 1, j), points.length / 3));
        points.push(i * step, 0, j * step, (i + 1) * step, 0, j * step);
      }
      if (j < n - 1) {
        edges.push(edge(node(i, j), node(i, j + 1), points.length / 3));
        points.push(i * step, 0, j * step, i * step, 0, (j + 1) * step);
      }
    }
  }
  const world = new NavWorld();
  world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [], signals });
  return world;
}

/** Ring of radius 30 in eight arcs (one-way, counter-clockwise on the map) with a 170 m two-way spoke at every other node. */
function roundabout(): NavWorld {
  const points: number[] = [];
  const edges: ReturnType<typeof edge>[] = [];
  const at = (deg: number, r: number): [number, number] => [
    r * Math.cos((deg * Math.PI) / 180),
    r * Math.sin((deg * Math.PI) / 180),
  ];
  for (let k = 0; k < 8; k++) {
    const start = points.length / 3;
    for (let d = 0; d <= 45; d += 5) {
      const [x, z] = at(k * 45 + d, 30);
      points.push(x, 0, z);
    }
    edges.push(edge(k, (k + 1) % 8, start, 10, EdgeFlag.roundabout | EdgeFlag.backwardOnly));
    if (k % 2 === 0) {
      const s0 = points.length / 3;
      const [x0, z0] = at(k * 45, 30);
      const [x1, z1] = at(k * 45, 200);
      points.push(x0, 0, z0, x1, 0, z1);
      edges.push(edge(k, 10 + k, s0));
    }
  }
  const world = new NavWorld();
  world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [] });
  return world;
}

interface Soak {
  overlaps: number;
  longest: number;
  count: number;
}

/** Runs `seconds` of traffic around (fx, fz), counting overlapping car bodies and the longest standstill. */
function soak(
  traffic: TrafficSystem,
  m: TrafficModel,
  seconds: number,
  fx: number,
  fz: number,
  each: (cars: CarView[]) => void,
): Soak {
  const cars = (traffic as unknown as { cars: CarView[] }).cars;
  const box = (c: CarView) => ({
    x: c.x,
    z: c.z,
    fx: c.dx,
    fz: c.dz,
    halfLength: m.length / 2,
    halfWidth: m.width / 2,
  });
  const still = new Map<CarView, number>();
  let overlaps = 0;
  let longest = 0;
  for (let f = 0; f < seconds / DT; f++) {
    traffic.update(DT, fx, fz, null, NONE);
    each(cars);
    for (const c of cars) {
      const t = c.speed < 0.1 ? (still.get(c) ?? 0) + DT : 0;
      still.set(c, t);
      longest = Math.max(longest, t);
    }
    if (f < 5 / DT) continue;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        if (obbOverlap(box(cars[i] as CarView), box(cars[j] as CarView))) overlaps++;
      }
    }
  }
  return { overlaps, longest, count: cars.length };
}

function straight(): NavWorld {
  const world = new NavWorld();
  world.add('k', {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([0, 0, 0, 600, 0, 0]),
    edges: [edge(1, 2, 0)],
    walks: [],
  });
  return world;
}

describe('traffic at junctions and when stuck', () => {
  let physics: Physics;
  beforeAll(async () => {
    physics = await Physics.create();
  });

  it('takes turns at busy crossroads: no car drives through another and nobody waits for good', () => {
    const m = model(64);
    const traffic = new TrafficSystem(grid(5, 60), physics, [m], { spawnMin: 0, spawnMax: 1000, despawn: 5000 });
    traffic.target = 40;
    const cars = (traffic as unknown as { cars: CarView[] }).cars;
    const box = (c: CarView) => ({
      x: c.x,
      z: c.z,
      fx: c.dx,
      fz: c.dz,
      halfLength: m.length / 2,
      halfWidth: m.width / 2,
    });
    const still = new Map<CarView, number>();
    let overlaps = 0;
    let longest = 0;
    for (let f = 0; f < 150 / DT; f++) {
      traffic.update(DT, 120, 120, null, NONE);
      for (const c of cars) {
        const t = c.speed < 0.1 ? (still.get(c) ?? 0) + DT : 0;
        still.set(c, t);
        longest = Math.max(longest, t);
      }
      // The first seconds settle cars spawned inside junctions at speed.
      if (f < 5 / DT) continue;
      for (let i = 0; i < cars.length; i++) {
        for (let j = i + 1; j < cars.length; j++) {
          if (obbOverlap(box(cars[i] as CarView), box(cars[j] as CarView))) overlaps++;
        }
      }
    }
    expect(cars.length).toBe(40);
    expect(overlaps).toBe(0);
    expect(longest).toBeLessThan(TRAFFIC.stuck.seconds);
    traffic.dispose();
  }, 60_000);

  it('obeys fixed-time signals: crossings start only in their phase, and queues clear', () => {
    const m = model(64);
    const SIGNAL = 5; // centre of the 3 × 3 grid
    const traffic = new TrafficSystem(grid(3, 90, [SIGNAL]), physics, [m], {
      spawnMin: 0,
      spawnMax: 1000,
      despawn: 5000,
    });
    traffic.target = 14;
    const priv = traffic as unknown as { locks: Map<number, { key: number }>; clock: number };
    const cars = (traffic as unknown as { cars: CarView[] }).cars;
    const S = TRAFFIC.signals;
    const phase = S.green + S.amber + S.allRed;
    let crossings = 0;
    let offPhase = 0;
    let redWaits = 0;
    let held: number | null = null;
    const r = soak(traffic, m, 150, 90, 90, () => {
      const lock = priv.locks.get(SIGNAL);
      const holder = cars.find((c) => c.holds === SIGNAL);
      if (lock && holder && held !== lock.key) {
        crossings++;
        // Every road here is the same class, so phase 0 is the one along x (the smaller angle).
        const group = Math.abs(holder.dx) >= Math.SQRT1_2 ? 0 : 1;
        const local = ((priv.clock + ((SIGNAL * 37) % 101) * 0.1) % (2 * phase)) - group * phase;
        // A crossing opens in its green, or in amber for a car that could no longer stop.
        if (local < 0 || local > S.green + S.amber) offPhase++;
      }
      held = lock ? lock.key : null;
      for (const c of cars) if (c.speed < 0.1 && Math.hypot(c.x - 90, c.z - 90) < 20) redWaits++;
    });
    expect(r.count).toBe(14);
    expect(r.overlaps).toBe(0);
    expect(offPhase).toBe(0);
    expect(crossings).toBeGreaterThan(10);
    expect(redWaits).toBeGreaterThan(0);
    expect(r.longest).toBeLessThan(TRAFFIC.stuck.seconds);
    traffic.dispose();
  }, 60_000);

  it('circulates a roundabout one way, entries giving way, without collisions or gridlock', () => {
    const m = model(64);
    const world = roundabout();
    const traffic = new TrafficSystem(world, physics, [m], { spawnMin: 0, spawnMax: 1000, despawn: 5000 });
    traffic.target = 16;
    let wrongWay = 0;
    let onRing = 0;
    const r = soak(traffic, m, 150, 0, 0, (cars) => {
      for (const c of cars) {
        const e = world.edges.get(c.edge);
        if (!e?.roundabout || c.uturn) continue;
        onRing++;
        if (c.dir !== e.oneway) wrongWay++;
      }
    });
    expect(r.count).toBe(16);
    expect(r.overlaps).toBe(0);
    expect(wrongWay).toBe(0);
    expect(onRing).toBeGreaterThan(1000);
    expect(r.longest).toBeLessThan(TRAFFIC.stuck.seconds);
    traffic.dispose();
  }, 60_000);

  it('lights the brake lamps when a three-point turn starts, whatever they showed before', () => {
    const m = model(4);
    const traffic = new TrafficSystem(straight(), physics, [m], { spawnMin: 0, spawnMax: 1000, despawn: 5000 });
    traffic.target = 1;
    traffic.update(DT, 300, 0, null, NONE);
    traffic.target = 0;
    const car = (traffic as unknown as { cars: Array<CarView & { brakeLit: boolean }> }).cars[0];
    expect(car).toBeDefined();
    if (!car) return;
    const end = car.edge;
    Object.assign(car, { dir: 1, lane: 0, s: 50, speed: 0, brakeLit: false });
    const start = (traffic as unknown as { startUTurn(c: object, e: object, m: object): boolean }).startUTurn;
    const nav = (traffic as unknown as { nav: { edges: Map<number, object> } }).nav;
    start.call(traffic, car, nav.edges.get(end) as object, m);
    expect(car.uturn).not.toBeNull();
    expect(car.brakeLit).toBe(true);
    traffic.dispose();
  });

  it('hands only cars near the player to the prop knock check, with their ground velocity', () => {
    const traffic = new TrafficSystem(straight(), physics, [model(4)], { spawnMin: 0, spawnMax: 1000, despawn: 5000 });
    traffic.target = 1;
    traffic.update(DT, 300, 0, null, NONE);
    const car = (traffic as unknown as { cars: CarView[] }).cars[0];
    expect(car).toBeDefined();
    if (!car) return;
    Object.assign(car, { x: 100, z: 0, dx: 1, dz: 0, speed: 10 });
    const seen: number[] = [];
    traffic.footprintsNear(130, 0, 40, (f) => seen.push(f.vx, f.halfLength));
    expect(seen).toEqual([10, 4.55 / 2]);
    seen.length = 0;
    traffic.footprintsNear(300, 0, 40, (f) => seen.push(f.vx));
    expect(seen).toEqual([]);
    traffic.dispose();
  });

  it('never spawns a car close in front of the player', () => {
    const traffic = new TrafficSystem(straight(), physics, [model(16)], { spawnMin: 0, spawnMax: 1000, despawn: 5000 });
    traffic.target = 12;
    const cars = (traffic as unknown as { cars: CarView[] }).cars;
    // Player at x = 300 driving +x: the road ahead (300..460) is in view, behind them is not.
    traffic.update(DT, 300, 0, { x: 300, z: 0, vx: 10, vz: 0 }, NONE);
    for (let i = 0; i < 20; i++) traffic.update(DT, 300, 0, { x: 300, z: 0, vx: 10, vz: 0 }, NONE);
    expect(cars.length).toBe(12);
    for (const c of cars) expect(c.x < 300 || c.x - 300 > TRAFFIC.spawnView.distance).toBe(true);
    traffic.dispose();
  });

  it('replaces a car stuck for good only where the player cannot see it', () => {
    const run = (focusX: number): number => {
      const traffic = new TrafficSystem(straight(), physics, [model(4)], {
        spawnMin: 0,
        spawnMax: 1000,
        despawn: 5000,
      });
      traffic.target = 1;
      traffic.update(DT, focusX, 0, null, NONE);
      const car = (traffic as unknown as { cars: CarView[] }).cars[0] as CarView;
      Object.assign(car, { dir: 1, lane: 0, s: 100, speed: 0, cruise: 10 });
      traffic.target = 0;
      for (let f = 0; f < (TRAFFIC.stuck.seconds + 8) / DT; f++) {
        traffic.clearObstacles();
        traffic.addObstacle(115, 1.75, -Math.PI / 2, 2.3, 0.9);
        traffic.update(DT, focusX, 0, null, NONE);
      }
      const left = traffic.count;
      traffic.dispose();
      return left;
    };
    expect(run(100 + TRAFFIC.stuck.hiddenDistance + 20)).toBe(0);
    expect(run(130)).toBe(1);
  });
});
