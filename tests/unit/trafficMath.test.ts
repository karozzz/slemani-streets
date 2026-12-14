import { BoxGeometry, MeshBasicMaterial } from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import { TRAFFIC, TrafficTuningSchema } from '../../src/content/traffic';
import { PointList } from '../../src/engine/core/PointGrid';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { Physics } from '../../src/engine/physics/Physics';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { TrafficSystem, type PlayerThreat, type TrafficModel } from '../../src/game/systems/TrafficSystem';
import type { Threat } from '../../src/game/systems/WalkerCrowd';
import {
  bezierLength,
  bezierMinRadius,
  bezierPoint,
  bezierTangent,
  cornerControl,
  obbAheadInLane,
  obbOverlap,
  predictAhead,
  threePointTurn,
  threePointTurnRadius,
  turnSpeedCap,
  type LocalPose,
  type Obb,
  type Vec2,
} from '../../src/game/systems/trafficMath';

const CAR = { x: 0, z: 0, dx: 1, dz: 0 };
const LANE_HALF = 1.35;

/** A sedan-sized box whose forward axis is (fx, fz). */
function sedan(x: number, z: number, fx: number, fz: number): Obb {
  return { x, z, fx, fz, halfLength: 2.28, halfWidth: 0.9 };
}

describe('obbAheadInLane', () => {
  it('finds a car lying across the lane even when its centre is 2.6 m off the lane line', () => {
    const across = sedan(28, 2.6, 0, 1);
    const gap = obbAheadInLane(CAR, LANE_HALF, 60, across);
    expect(gap).toBeGreaterThan(25);
    expect(gap).toBeLessThan(28);
  });

  it('ignores the same box parked parallel in the adjacent lane', () => {
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(28, 3.4, 1, 0))).toBe(Infinity);
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(28, -3.4, -1, 0))).toBe(Infinity);
  });

  it('measures the near end of a box that points along the lane', () => {
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(20, 0.4, 1, 0))).toBeCloseTo(20 - 2.28, 5);
  });

  it('returns Infinity for boxes behind the car or beyond the look-ahead', () => {
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(-10, 0, 1, 0))).toBe(Infinity);
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(90, 0, 1, 0))).toBe(Infinity);
  });

  it('reports zero when the car is already inside the box', () => {
    expect(obbAheadInLane(CAR, LANE_HALF, 60, sedan(1, 0, 1, 0))).toBe(0);
  });

  it('works when the car drives in another direction', () => {
    const north = { x: 10, z: 10, dx: 0, dz: -1 };
    const gap = obbAheadInLane(north, LANE_HALF, 60, sedan(10 + 0.5, -20, 0, 1));
    expect(gap).toBeCloseTo(30 - 2.28, 5);
  });

  it('catches a rotated box whose edge crosses the lane with no corner inside it', () => {
    const diamond: Obb = { x: 20, z: 0, fx: Math.SQRT1_2, fz: Math.SQRT1_2, halfLength: 0.3, halfWidth: 6 };
    const gap = obbAheadInLane(CAR, 0.4, 60, diamond);
    expect(Number.isFinite(gap)).toBe(true);
    expect(gap).toBeGreaterThan(15);
    expect(gap).toBeLessThan(21);
  });
});

describe('obbOverlap', () => {
  it('detects overlap, near misses and margins', () => {
    const a = sedan(0, 0, 1, 0);
    expect(obbOverlap(a, sedan(4, 0, 1, 0))).toBe(true);
    expect(obbOverlap(a, sedan(5, 0, 1, 0))).toBe(false);
    expect(obbOverlap(a, sedan(5, 0, 1, 0), 0.5)).toBe(true);
    expect(obbOverlap(a, sedan(0, 1.9, 1, 0))).toBe(false);
    expect(obbOverlap(a, sedan(0, 2.5, 0, 1))).toBe(true);
  });
});

describe('predictAhead', () => {
  it('extrapolates linearly and handles zero velocity', () => {
    const p = predictAhead(3, -4, 2, 1, 1.5);
    expect(p.x).toBeCloseTo(6);
    expect(p.z).toBeCloseTo(-2.5);
    const still = predictAhead(3, -4, 0, 0, 1.5);
    expect(still).toEqual({ x: 3, z: -4 });
  });

  it('writes into the given output object', () => {
    const out: Vec2 = { x: 0, z: 0 };
    expect(predictAhead(1, 1, 1, 1, 2, out)).toBe(out);
    expect(out).toEqual({ x: 3, z: 3 });
  });
});

describe('junction Bezier', () => {
  const p0: Vec2 = { x: -6, z: 1.6 };
  const p1: Vec2 = { x: 1.6, z: 1.6 };
  const p2: Vec2 = { x: 1.6, z: 8 };

  it('starts and ends on the lane points', () => {
    expect(bezierPoint(p0, p1, p2, 0)).toEqual(p0);
    const end = bezierPoint(p0, p1, p2, 1);
    expect(end.x).toBeCloseTo(p2.x);
    expect(end.z).toBeCloseTo(p2.z);
  });

  it('is at least as long as the chord and no longer than the control polygon', () => {
    const len = bezierLength(p0, p1, p2);
    expect(len).toBeGreaterThan(Math.hypot(p2.x - p0.x, p2.z - p0.z));
    expect(len).toBeLessThan(Math.hypot(p1.x - p0.x, p1.z - p0.z) + Math.hypot(p2.x - p1.x, p2.z - p1.z));
  });

  it('matches the old and new lane directions at its ends', () => {
    const start = bezierTangent(p0, p1, p2, 0);
    const end = bezierTangent(p0, p1, p2, 1);
    expect(start.x).toBeCloseTo(1);
    expect(start.z).toBeCloseTo(0);
    expect(end.x).toBeCloseTo(0);
    expect(end.z).toBeCloseTo(1);
  });

  it('turns smoothly: no heading step above 10 degrees between samples 0.5 m apart', () => {
    const len = bezierLength(p0, p1, p2, 64);
    const steps = Math.ceil(len / 0.5);
    const tan: Vec2 = { x: 1, z: 0 };
    let prev = Math.atan2(bezierTangent(p0, p1, p2, 0, tan).x, bezierTangent(p0, p1, p2, 0, tan).z);
    let worst = 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      bezierTangent(p0, p1, p2, t, tan);
      const yaw = Math.atan2(tan.x, tan.z);
      let d = Math.abs(yaw - prev);
      if (d > Math.PI) d = 2 * Math.PI - d;
      worst = Math.max(worst, d);
      prev = yaw;
    }
    expect((worst * 180) / Math.PI).toBeLessThan(10);
  });

  it('places the control point where the lane tangents meet, so the curve leaves and arrives along them', () => {
    const corner = cornerControl(p0, { x: 1, z: 0 }, p2, { x: 0, z: 1 }, 40);
    expect(corner?.x).toBeCloseTo(1.6);
    expect(corner?.z).toBeCloseTo(1.6);
    expect(cornerControl(p0, { x: 1, z: 0 }, { x: 10, z: 1.6 }, { x: 1, z: 0 }, 40)).toBeNull();
    expect(cornerControl(p0, { x: 1, z: 0 }, p2, { x: 0, z: -1 }, 40)).toBeNull();
    expect(cornerControl(p0, { x: 1, z: 0 }, p2, { x: 0, z: 1 }, 5)).toBeNull();
  });

  it('keeps the previous tangent where the derivative vanishes', () => {
    const cusp = bezierTangent({ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, 0.5, { x: 0.6, z: 0.8 });
    expect(cusp).toEqual({ x: 0.6, z: 0.8 });
  });

  it('gives a finite radius for a corner and Infinity for a straight line', () => {
    const r = bezierMinRadius(p0, p1, p2);
    expect(r).toBeGreaterThan(2);
    expect(r).toBeLessThan(8);
    expect(bezierMinRadius({ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 10, z: 0 })).toBe(Infinity);
    expect(turnSpeedCap(r, 3.5)).toBeCloseTo(Math.sqrt(3.5 * r));
  });
});

describe('threePointTurn', () => {
  const swing = (TRAFFIC.deadEnd.swingDegrees * Math.PI) / 180;
  const lateral = 3.2;
  const radius = threePointTurnRadius(lateral, swing);
  const pose: LocalPose = { u: 0, w: 0, angle: 0 };

  it('starts at the origin and finishes facing the other way, one lane to the left', () => {
    threePointTurn(radius, swing, 0, pose);
    expect(pose).toEqual({ u: -0, w: -0, angle: 0 });
    threePointTurn(radius, swing, 2, pose);
    expect(pose.angle).toBeCloseTo(Math.PI);
    expect(pose.w).toBeCloseTo(lateral);
    expect(pose.u).toBeLessThan(0);
  });

  it('is continuous at the gear change and never jumps between small steps', () => {
    const a = { ...threePointTurn(radius, swing, 1 - 1e-6, { u: 0, w: 0, angle: 0 }) };
    const b = { ...threePointTurn(radius, swing, 1 + 1e-6, { u: 0, w: 0, angle: 0 }) };
    expect(b.u).toBeCloseTo(a.u, 4);
    expect(b.w).toBeCloseTo(a.w, 4);
    let prevU = 0;
    let prevW = 0;
    for (let i = 1; i <= 200; i++) {
      threePointTurn(radius, swing, i / 100, pose);
      expect(Math.hypot(pose.u - prevU, pose.w - prevW)).toBeLessThan(0.2);
      prevU = pose.u;
      prevW = pose.w;
    }
  });
});

describe('traffic tuning', () => {
  it('is validated by its schema', () => {
    expect(TrafficTuningSchema.safeParse(TRAFFIC).success).toBe(true);
    expect(TrafficTuningSchema.safeParse({ ...TRAFFIC, emergencyBrake: -1 }).success).toBe(false);
    expect(TRAFFIC.emergencyBrake).toBeGreaterThan(TRAFFIC.brake);
  });
});

interface CarView {
  x: number;
  z: number;
  dx: number;
  dz: number;
  s: number;
  dir: 1 | -1;
  speed: number;
  cruise: number;
  lane: number;
  edge: number;
  ox: number;
  oz: number;
  crashT: number;
}

interface Internals {
  cars: CarView[];
}

/** Walkers as the packed list traffic reads each step. */
function crowd(walkers: readonly Threat[]): PointList {
  const list = new PointList(8);
  for (const w of walkers) list.push(w.x, w.z, w.vx, w.vz);
  return list;
}

function makeModel(): TrafficModel {
  const batch = new InstanceBatch(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 8);
  return {
    batch,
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

function nav(layout: 'straight' | 'ell' | 'bent' | 'grid'): NavWorld {
  const world = new NavWorld();
  const edge = (a: number, b: number, pointStart: number) => ({
    a,
    b,
    pointStart,
    pointCount: 2,
    cls: 3,
    lanes: 1,
    width: 7,
    speedKmh: 36,
  });
  if (layout === 'grid') {
    // 4 x 4 nodes, 24 m between columns and 15 m between rows: short edges force back-to-back turns.
    const points: number[] = [];
    const edges: ReturnType<typeof edge>[] = [];
    const node = (i: number, j: number): number => i * 4 + j + 1;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (i < 3) {
          edges.push(edge(node(i, j), node(i + 1, j), points.length / 3));
          points.push(i * 24, 0, j * 15, (i + 1) * 24, 0, j * 15);
        }
        if (j < 3) {
          edges.push(edge(node(i, j), node(i, j + 1), points.length / 3));
          points.push(i * 24, 0, j * 15, i * 24, 0, (j + 1) * 15);
        }
      }
    }
    world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [] });
  } else if (layout === 'bent') {
    world.add('k', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 40, 0, 0, 80, 0, 40]),
      edges: [{ ...edge(1, 2, 0), pointCount: 3 }],
      walks: [],
    });
  } else if (layout === 'straight') {
    world.add('k', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 400, 0, 0]),
      edges: [edge(1, 2, 0)],
      walks: [],
    });
  } else {
    world.add('k', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 60, 0, 0, 60, 0, 0, 60, 0, 60]),
      edges: [edge(1, 2, 0), edge(2, 3, 2)],
      walks: [],
    });
  }
  return world;
}

describe('TrafficSystem', () => {
  let physics: Physics;
  beforeAll(async () => {
    physics = await Physics.create();
  });

  function setup(layout: 'straight' | 'ell' | 'bent' | 'grid'): { traffic: TrafficSystem; cars: CarView[] } {
    const traffic = new TrafficSystem(nav(layout), physics, [makeModel()], {
      spawnMin: 0,
      spawnMax: 1000,
      despawn: 5000,
    });
    traffic.target = 1;
    return { traffic, cars: (traffic as unknown as Internals).cars };
  }

  /** Spawns the single car, then pins it to the straight road heading +x at `x` with speed `speed`. */
  function pin(layout: 'straight', x: number, speed: number, cruise: number): { traffic: TrafficSystem; car: CarView } {
    const { traffic, cars } = setup(layout);
    traffic.update(1 / 60, 200, 0, null, crowd([]));
    const car = cars[0] as CarView;
    car.dir = 1;
    car.lane = 0;
    car.s = x;
    car.speed = speed;
    car.cruise = cruise;
    traffic.update(1 / 60, 200, 0, null, crowd([]));
    return { traffic, car };
  }

  function run(traffic: TrafficSystem, seconds: number, player: PlayerThreat | null, walkers: readonly Threat[]): void {
    const list = crowd(walkers);
    for (let i = 0; i < seconds * 60; i++) traffic.update(1 / 60, 200, 0, player, list);
  }

  it('stops for a car lying across its lane (2.6 m off-centre) but passes one parked in the next lane', () => {
    // Road along +x, driving lane centre at z = +1.75; yaw PI makes the player face +z (across the lane).
    const across: PlayerThreat = {
      x: 120,
      z: 1.75 + 2.6,
      vx: 0,
      vz: 0,
      yaw: Math.PI,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    const blocked = pin('straight', 20, 10, 12);
    run(blocked.traffic, 25, across, []);
    expect(blocked.car.x).toBeLessThan(120 - 2.28 - 4);
    expect(blocked.car.speed).toBeLessThan(0.5);
    blocked.traffic.dispose();

    const parallel: PlayerThreat = {
      x: 120,
      z: 1.75 + 3.4,
      vx: 0,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    const free = pin('straight', 20, 10, 12);
    run(free.traffic, 25, parallel, []);
    expect(free.car.x).toBeGreaterThan(130);
    free.traffic.dispose();
  });

  it('falls back to a circle of the configured radius until a heading is known', () => {
    const circle: PlayerThreat = { x: 120, z: 1.75, vx: 0, vz: 0 };
    const { traffic, car } = pin('straight', 20, 10, 12);
    run(traffic, 25, circle, []);
    expect(car.x).toBeLessThan(120 - TRAFFIC.playerFallbackRadius);
    expect(car.x).toBeGreaterThan(80);
    traffic.dispose();
  });

  it('brakes harder than normal for a person who steps into the lane', () => {
    const { traffic, car } = pin('straight', 20, 11, 13);
    const person: Threat = { x: 20 + 10.5, z: 1.75, vx: 0, vz: 0 };
    let lastSpeed = car.speed;
    let maxDecel = 0;
    for (let i = 0; i < 300; i++) {
      traffic.update(1 / 60, 200, 0, null, crowd([person]));
      maxDecel = Math.max(maxDecel, (lastSpeed - car.speed) * 60);
      lastSpeed = car.speed;
    }
    expect(maxDecel).toBeGreaterThan(TRAFFIC.brake + 0.5);
    expect(maxDecel).toBeLessThanOrEqual(TRAFFIC.emergencyBrake + 0.01);
    expect(car.x + 2.275).toBeLessThan(person.x);
    traffic.dispose();
  });

  it('brakes for a walker whose predicted path enters the lane', () => {
    const { traffic, car } = pin('straight', 20, 10, 10);
    // 16 m ahead, 4 m to the side of the lane centre and walking towards it at 2 m/s.
    for (let i = 0; i < 90; i++) {
      const w: Threat = { x: car.x + 16, z: 1.75 + 4, vx: 0, vz: -2 };
      traffic.update(1 / 60, 200, 0, null, crowd([w]));
    }
    expect(car.speed).toBeLessThan(8);
    traffic.dispose();
  });

  it('crashes and shoves a stopped car that is rear-ended, then honks once', () => {
    const { traffic, car } = pin('straight', 100, 0, 0);
    const honks: number[] = [];
    traffic.onHonk = (x) => honks.push(x);
    const x0 = car.x;
    const rammer: PlayerThreat = {
      x: x0 - 4,
      z: car.z,
      vx: 11,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    traffic.update(1 / 60, 200, 0, rammer, crowd([]));
    expect(car.crashT).toBeGreaterThanOrEqual(TRAFFIC.crash.holdMin);
    expect(car.crashT).toBeLessThanOrEqual(TRAFFIC.crash.holdMax);
    expect(honks).toHaveLength(1);
    const after: PlayerThreat = { ...rammer, x: x0 - 8, vx: 0 };
    run(traffic, 1.5, after, []);
    expect(car.x - x0).toBeGreaterThan(TRAFFIC.crash.maxShove - 0.1);
    expect(car.x - x0).toBeLessThanOrEqual(TRAFFIC.crash.maxShove + 1e-6);
    expect(car.speed).toBe(0);
    expect(honks).toHaveLength(1);
    run(traffic, 12, null, []);
    expect(car.crashT).toBe(0);
    expect(Math.abs(car.ox)).toBeLessThan(1e-6);
    traffic.dispose();
  });

  it('limits the crash shove to the configured distance even for a very fast hit', () => {
    const { traffic, car } = pin('straight', 100, 0, 0);
    const x0 = car.x;
    const rammer: PlayerThreat = {
      x: x0 - 4,
      z: car.z,
      vx: 25,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    traffic.update(1 / 60, 200, 0, rammer, crowd([]));
    const after: PlayerThreat = { ...rammer, x: x0 - 8, vx: 0 };
    let farthest = 0;
    for (let i = 0; i < 60 * 6; i++) {
      traffic.update(1 / 60, 200, 0, after, crowd([]));
      farthest = Math.max(farthest, Math.hypot(car.ox, car.oz));
    }
    expect(farthest).toBeGreaterThan(TRAFFIC.crash.maxShove - 0.1);
    expect(farthest).toBeLessThanOrEqual(TRAFFIC.crash.maxShove + 1e-6);
    traffic.dispose();
  });

  it('does not crash into an on-foot player', () => {
    const { traffic, car } = pin('straight', 100, 0, 0);
    const walker: PlayerThreat = {
      x: car.x - 1,
      z: car.z,
      vx: 5,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 0.35,
      halfWidth: 0.35,
    };
    traffic.update(1 / 60, 200, 0, walker, crowd([]));
    expect(car.crashT).toBe(0);
    traffic.dispose();
  });

  it('does not crash into a player who is only creeping against it', () => {
    const { traffic, car } = pin('straight', 100, 0, 0);
    const creeping: PlayerThreat = {
      x: car.x - 4,
      z: car.z,
      vx: 1,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    traffic.update(1 / 60, 200, 0, creeping, crowd([]));
    expect(car.crashT).toBe(0);
    traffic.dispose();
  });

  it('crashes when the car itself drives into a parked player', () => {
    const { traffic, car } = pin('straight', 36, 12, 12);
    const parked: PlayerThreat = {
      x: 40,
      z: car.z,
      vx: 0,
      vz: 0,
      yaw: Math.PI / 2,
      halfLength: 2.28,
      halfWidth: 0.9,
    };
    traffic.update(1 / 60, 200, 0, parked, crowd([]));
    expect(car.crashT).toBeGreaterThan(0);
    expect(car.speed).toBe(0);
    traffic.dispose();
  });

  it('takes junction turns and dead-end turns without position jumps or heading snaps', () => {
    const { traffic, cars } = setup('ell');
    const dt = 1 / 60;
    traffic.update(dt, 30, 30, null, crowd([]));
    expect(cars).toHaveLength(1);
    const car = cars[0] as CarView;
    let px = car.x;
    let pz = car.z;
    let pyaw = Math.atan2(-car.dx, -car.dz);
    let jumps = 0;
    let snaps = 0;
    let flips = 0;
    let edgeSwitches = 0;
    let lastDir = car.dir;
    let lastEdge = car.edge;
    let maxStep = 0;
    for (let i = 0; i < 60 * 150; i++) {
      traffic.update(dt, 30, 30, null, crowd([]));
      expect(cars).toHaveLength(1);
      const step = Math.hypot(car.x - px, car.z - pz);
      maxStep = Math.max(maxStep, step);
      if (step > car.speed * dt + 0.5) jumps++;
      const yaw = Math.atan2(-car.dx, -car.dz);
      let d = Math.abs(yaw - pyaw);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if ((d * 180) / Math.PI > 20) snaps++;
      if (car.edge !== lastEdge) edgeSwitches++;
      if (car.dir !== lastDir && car.edge === lastEdge) flips++;
      px = car.x;
      pz = car.z;
      pyaw = yaw;
      lastDir = car.dir;
      lastEdge = car.edge;
    }
    expect(jumps).toBe(0);
    expect(snaps).toBe(0);
    expect(edgeSwitches).toBeGreaterThan(1);
    expect(flips).toBeGreaterThan(0);
    expect(maxStep).toBeLessThan(1);
    traffic.dispose();
  });

  it('takes back-to-back turns on short edges without yaw snaps or jumps', () => {
    const { traffic, cars } = setup('grid');
    traffic.target = 3;
    const dt = 1 / 60;
    const last = new Map<CarView, { x: number; z: number; yaw: number }>();
    let worstJump = 0;
    let worstYaw = 0;
    let steps = 0;
    for (let i = 0; i < 60 * 240; i++) {
      traffic.update(dt, 36, 22, null, crowd([]));
      for (const c of cars) {
        const yaw = Math.atan2(-c.dx, -c.dz);
        const prev = last.get(c);
        if (prev) {
          worstJump = Math.max(worstJump, Math.hypot(c.x - prev.x, c.z - prev.z) - c.speed * dt);
          let d = Math.abs(yaw - prev.yaw);
          if (d > Math.PI) d = 2 * Math.PI - d;
          worstYaw = Math.max(worstYaw, (d * 180) / Math.PI);
          steps++;
        }
        last.set(c, { x: c.x, z: c.z, yaw });
      }
    }
    expect(steps).toBeGreaterThan(20000);
    expect(worstJump).toBeLessThan(0.2);
    expect(worstYaw).toBeLessThan(10);
    traffic.dispose();
  });

  it('follows a bend inside an edge without a position jump or heading snap', () => {
    const { traffic, cars } = setup('bent');
    const dt = 1 / 60;
    traffic.update(dt, 40, 20, null, crowd([]));
    const car = cars[0] as CarView;
    let px = car.x;
    let pz = car.z;
    let pyaw = Math.atan2(-car.dx, -car.dz);
    let worstJump = 0;
    let worstYaw = 0;
    for (let i = 0; i < 60 * 90; i++) {
      traffic.update(dt, 40, 20, null, crowd([]));
      worstJump = Math.max(worstJump, Math.hypot(car.x - px, car.z - pz) - car.speed * dt);
      const yaw = Math.atan2(-car.dx, -car.dz);
      let d = Math.abs(yaw - pyaw);
      if (d > Math.PI) d = 2 * Math.PI - d;
      worstYaw = Math.max(worstYaw, (d * 180) / Math.PI);
      px = car.x;
      pz = car.z;
      pyaw = yaw;
    }
    expect(worstJump).toBeLessThan(0.1);
    expect(worstYaw).toBeLessThan(5);
    traffic.dispose();
  });

  it('holds a three-point turn while a person stands where the car would sweep', () => {
    const { traffic, cars } = setup('straight');
    const empty = crowd([]);
    traffic.update(1 / 60, 395, 0, null, empty);
    const car = cars[0] as CarView;
    car.dir = 1;
    car.lane = 0;
    car.s = 385;
    car.speed = 4;
    car.cruise = 4;
    // Beside the lane (not in it) next to the end of the road: inside the turn's sweep only.
    const bystander = crowd([{ x: 398.5, z: -0.9, vx: 0, vz: 0 }]);
    for (let i = 0; i < 60 * 8; i++) traffic.update(1 / 60, 395, 0, null, bystander);
    const heldX = car.x;
    const heldZ = car.z;
    for (let i = 0; i < 60 * 4; i++) traffic.update(1 / 60, 395, 0, null, bystander);
    expect(cars).toHaveLength(1);
    expect(car.dir).toBe(1);
    expect(car.x).toBeGreaterThan(390);
    expect(Math.hypot(car.x - heldX, car.z - heldZ)).toBeLessThan(0.01);
    for (let i = 0; i < 60 * 6; i++) traffic.update(1 / 60, 395, 0, null, empty);
    expect(car.dir).toBe(-1);
    traffic.dispose();
  });

  it('turns around at a dead end far from the focus instead of vanishing', () => {
    const { traffic, cars } = setup('ell');
    traffic.update(1 / 60, 30, 330, null, crowd([]));
    const car = cars[0] as CarView;
    let flips = 0;
    let lastDir = car.dir;
    let lastEdge = car.edge;
    for (let i = 0; i < 60 * 150; i++) {
      traffic.update(1 / 60, 30, 330, null, crowd([]));
      expect(cars).toHaveLength(1);
      if (car.dir !== lastDir && car.edge === lastEdge) flips++;
      lastDir = car.dir;
      lastEdge = car.edge;
    }
    expect(flips).toBeGreaterThan(0);
    traffic.dispose();
  });

  it('hands a taken car over with its body, so the player drives what they took', () => {
    const traffic = new TrafficSystem(nav('ell'), physics, [{ ...makeModel(), model: 'minibus' }], {
      spawnMin: 0,
      spawnMax: 1000,
      despawn: 5000,
    });
    traffic.target = 1;
    traffic.update(1 / 60, 30, 30, null, crowd([]));
    const car = (traffic as unknown as Internals).cars[0] as CarView;
    expect(traffic.takeCarNear(car.x, car.z, 5)?.model).toBe('minibus');
    traffic.dispose();
  });

  it('removes a car that drifts beyond the despawn reach', () => {
    const traffic = new TrafficSystem(nav('ell'), physics, [makeModel()], {
      spawnMin: 0,
      spawnMax: 1000,
      despawn: 100,
    });
    traffic.target = 1;
    const cars = (traffic as unknown as Internals).cars;
    traffic.update(1 / 60, 30, 30, null, crowd([]));
    expect(cars).toHaveLength(1);
    traffic.target = 0;
    traffic.update(1 / 60, 30, 330, null, crowd([]));
    expect(cars).toHaveLength(0);
    traffic.dispose();
  });

  it('queues behind a static obstacle in its lane and passes one beside it', () => {
    const lane: [number, number] = [120, 1.75];
    const blocked = pin('straight', 20, 10, 12);
    blocked.traffic.addObstacle(lane[0], lane[1], Math.PI / 2, 2.28, 0.9);
    run(blocked.traffic, 25, null, []);
    expect(blocked.car.x).toBeLessThan(lane[0] - 2.28 - 4);
    expect(blocked.car.x).toBeGreaterThan(80);
    expect(blocked.car.speed).toBeLessThan(0.5);
    blocked.traffic.clearObstacles();
    run(blocked.traffic, 20, null, []);
    expect(blocked.car.x).toBeGreaterThan(lane[0] + 10);
    blocked.traffic.dispose();

    const free = pin('straight', 20, 10, 12);
    free.traffic.addObstacle(lane[0], lane[1] + 3.4, Math.PI / 2, 2.28, 0.9);
    run(free.traffic, 25, null, []);
    expect(free.car.x).toBeGreaterThan(130);
    free.traffic.dispose();
  });
});
