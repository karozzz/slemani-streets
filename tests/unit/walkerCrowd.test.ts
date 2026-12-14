import { describe, expect, it } from 'vitest';
import { BufferGeometry, MeshBasicNodeMaterial } from 'three/webgpu';
import { PointList } from '../../src/engine/core/PointGrid';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { CIVILIAN_BALANCE } from '../../src/content/combat';
import {
  CROWD_MIX,
  CROWD_MOTION,
  CROWD_SCHEDULE,
  CrowdMotionSchema,
  CrowdScheduleSchema,
  OUTFITS,
} from '../../src/content/pedestrians';
import {
  WalkerCrowd,
  calmFlee,
  mostAway,
  crowdLevel,
  spotStand,
  type PersonThreat,
  angleDelta,
  chooseFall,
  fallPose,
  flinchPose,
  hurtPitch,
  isBehind,
  laneOffset,
  separationPush,
  turnToward,
  type FallKind,
  type WalkerKind,
} from '../../src/game/systems/WalkerCrowd';
import {
  COLLAPSE_ARM,
  COLLAPSE_LEG,
  HIP_HEIGHT,
  SIT_DROP,
  armAngle,
  decodeGait,
  encodeRoll,
  legAngle,
} from '../../src/game/world/CrowdMaterial';

const DT = 1 / 30;
const NO_THREATS = new PointList();

function humanKind(batch: InstanceBatch, overrides: Partial<WalkerKind> = {}): WalkerKind {
  return {
    batch,
    colors: () => [0, 0, 0, 0, 0, 0, 0, 0],
    speed: [1, 1.6],
    scale: [0.95, 1.05],
    stride: 1.4,
    idleChance: 0.15,
    lateral: 0.55,
    fleeSpeed: 3.2,
    height: 1.75,
    immune: false,
    health: 60,
    bodySeconds: 25,
    fall: 'back',
    ...overrides,
  };
}

function newBatch(capacity: number): InstanceBatch {
  return new InstanceBatch(new BufferGeometry(), new MeshBasicNodeMaterial(), capacity);
}

/** An avenue and a cross street meeting at their ends, so walkers hand over between paths. */
function fixtureNav(walkKind = 0): NavWorld {
  const nav = new NavWorld();
  nav.add('0_0', {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([-60, 0, 0, 0, 0, 0, 60, 0, 0, 60, 0, 0, 60, 0, 60, -60, 0, 60, -60, 0, 0]),
    edges: [],
    walks: [
      { pointStart: 0, pointCount: 3, density: 255, kind: walkKind },
      { pointStart: 3, pointCount: 4, density: 255, kind: walkKind },
    ],
  });
  return nav;
}

function makeCrowd(count: number, seed: number, kinds: (batch: InstanceBatch) => WalkerKind[], batch: InstanceBatch) {
  const crowd = new WalkerCrowd(
    fixtureNav(),
    kinds(batch),
    { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
    seed,
  );
  crowd.target = count;
  crowd.update(DT, 0, 0, NO_THREATS);
  return crowd;
}

describe('recycleBehind', () => {
  it('removes only far walkers outside the view cone, a few per call, and ends once they are gone', () => {
    const crowd = makeCrowd(60, 5, (b) => [humanKind(b)], newBatch(200));
    crowd.setRecyclable([0]);
    const before = new PointList();
    crowd.positions(before);
    const n0 = before.count;
    expect(n0).toBeGreaterThan(10);
    const minDot = Math.cos((80 * Math.PI) / 180);
    expect(crowd.recycleBehind(0, 0, 1, 0, 20, minDot)).toBeLessThanOrEqual(1);
    // below target nothing is removed (a gap would only deepen)
    crowd.target = 1000;
    expect(crowd.recycleBehind(0, 0, 1, 0, 20, minDot)).toBe(0);
    crowd.target = 0;
    for (let i = 0; i < 100; i++) crowd.recycleBehind(0, 0, 1, 0, 20, minDot);
    const after = new PointList();
    crowd.positions(after);
    expect(after.count).toBeLessThan(n0);
    for (let i = 0; i < after.count; i++) {
      const x = after.x[i] ?? 0;
      const z = after.z[i] ?? 0;
      const d = Math.hypot(x, z);
      // every survivor is near the viewer or inside the cone
      expect(d < 20 || x / d > minDot).toBe(true);
    }
  });
});

describe('crowd motion pure helpers', () => {
  it('puts the lane on the right of travel and flips it with the direction', () => {
    expect(laneOffset(0.4, 1)).toBe(0.4);
    expect(laneOffset(0.4, -1)).toBe(-0.4);
  });

  it('turns along the shortest arc and never faster than the limit', () => {
    expect(turnToward(0, 1, 5)).toBeCloseTo(1);
    expect(turnToward(0, 2, 0.5)).toBeCloseTo(0.5);
    const from = (350 * Math.PI) / 180;
    const to = (10 * Math.PI) / 180;
    expect(angleDelta(from, to)).toBeCloseTo((20 * Math.PI) / 180);
    expect(angleDelta(from, turnToward(from, to, 0.1))).toBeCloseTo(0.1);
    expect(turnToward(3, -3, 10)).toBeCloseTo(-3);
  });

  it('pushes only inside the personal space', () => {
    expect(separationPush(0.7, 0.6, 2, 0.1)).toBe(0);
    expect(separationPush(0.4, 0.6, 2, 0.1)).toBeCloseTo(0.04);
    expect(separationPush(0, 0.6, 2, 0.1)).toBeCloseTo(0.12);
  });

  it('flinches forward and back to upright', () => {
    const total = CROWD_MOTION.hurtSeconds;
    const amount = CROWD_MOTION.hurtPitch;
    expect(hurtPitch(0, total, amount)).toBe(0);
    expect(hurtPitch(total, total, amount)).toBeCloseTo(0);
    expect(hurtPitch(total / 2, total, amount)).toBeCloseTo(-amount);
    expect(hurtPitch(total * 0.9, total, amount)).toBeLessThan(0);
  });

  it('keeps the tunables valid', () => {
    expect(() => CrowdMotionSchema.parse(CROWD_MOTION)).not.toThrow();
    expect(CROWD_MOTION.laneMin).toBeLessThanOrEqual(CROWD_MOTION.laneMax);
  });
});

describe('WalkerCrowd', () => {
  it('keeps right: the lane side follows the travel direction, opposite ways on opposite sides', () => {
    const batch = newBatch(256);
    const crowd = makeCrowd(60, 3, (b) => [humanKind(b)], batch);
    for (let step = 0; step < 300; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const byWalk = new Map<number, { plus: number[]; minus: number[] }>();
    for (let i = 0; i < crowd.count; i++) {
      const lane = crowd.laneAt(i);
      if (!lane) continue;
      expect(Math.sign(lane.lat)).toBe(lane.dir);
      expect(Math.abs(lane.lat)).toBeGreaterThanOrEqual(CROWD_MOTION.laneMin - 1e-9);
      expect(Math.abs(lane.lat)).toBeLessThanOrEqual(CROWD_MOTION.laneMax + 1e-9);
      const entry = byWalk.get(lane.walk) ?? { plus: [], minus: [] };
      (lane.dir === 1 ? entry.plus : entry.minus).push(lane.lat);
      byWalk.set(lane.walk, entry);
    }
    const both = Array.from(byWalk.values()).filter((e) => e.plus.length > 0 && e.minus.length > 0);
    expect(both.length).toBeGreaterThan(0);
    for (const e of both) {
      expect(Math.min(...e.plus)).toBeGreaterThan(0);
      expect(Math.max(...e.minus)).toBeLessThan(0);
    }
  });

  it('keeps walkers apart, turns at a bounded rate and never teleports', () => {
    const batch = newBatch(256);
    const crowd = makeCrowd(80, 3, (b) => [humanKind(b)], batch);
    const n = crowd.count;
    expect(n).toBeGreaterThan(40);
    const list = new PointList();
    const streak = new Int32Array(n * n);
    const lastYaw = new Float64Array(n).fill(Number.NaN);
    const lastX = new Float64Array(n);
    const lastZ = new Float64Array(n);
    let worstStreak = 0;
    let maxYawRate = 0;
    let maxSpeed = 0;
    for (let step = 0; step < 600; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      list.clear();
      crowd.positions(list);
      for (let i = 0; i < n; i++) {
        const x = list.x[i] as number;
        const z = list.z[i] as number;
        const yaw = batch.transform.getW(i);
        if (!Number.isNaN(lastYaw[i])) {
          maxYawRate = Math.max(maxYawRate, Math.abs(angleDelta(lastYaw[i] as number, yaw)) / DT);
          const sp = Math.hypot(x - (lastX[i] as number), z - (lastZ[i] as number)) / DT;
          maxSpeed = Math.max(maxSpeed, sp);
        }
        lastYaw[i] = yaw;
        lastX[i] = x;
        lastZ[i] = z;
        for (let j = i + 1; j < n; j++) {
          const d = Math.hypot(x - (list.x[j] as number), z - (list.z[j] as number));
          const k = i * n + j;
          streak[k] = d < 0.35 ? (streak[k] as number) + 1 : 0;
          worstStreak = Math.max(worstStreak, streak[k] as number);
        }
      }
    }
    expect(worstStreak).toBeLessThanOrEqual(6);
    expect(maxYawRate).toBeLessThanOrEqual(CROWD_MOTION.turnRateFlee + 0.05);
    expect(maxSpeed).toBeLessThan(8);
  });

  it('spawns kinds added after the crowd started walking', () => {
    const first = newBatch(8);
    const late = newBatch(8);
    let pick = 0;
    const kinds = [humanKind(first)];
    const crowd = new WalkerCrowd(
      fixtureNav(),
      kinds,
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => pick, groupChance: 0 },
      5,
    );
    crowd.addKinds([humanKind(late)]);
    pick = 1;
    crowd.target = 4;
    crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.count).toBe(4);
    expect(late.count).toBe(4);
    expect(first.count).toBe(0);
  });

  it('stops and turns in place at a dead end, then walks back in the other lane', () => {
    const nav = new NavWorld();
    nav.add('far', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([300, 0, 0, 312, 0, 0]),
      edges: [],
      walks: [{ pointStart: 0, pointCount: 2, density: 255, kind: 0 }],
    });
    const batch = newBatch(8);
    const crowd = new WalkerCrowd(
      nav,
      [humanKind(batch, { idleChance: 0, speed: [1.4, 1.4] })],
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
      11,
    );
    crowd.target = 1;
    crowd.update(DT, 300, 0, NO_THREATS);
    expect(crowd.count).toBe(1);
    const list = new PointList();
    let reversals = 0;
    let lastDir = crowd.laneAt(0)?.dir ?? 1;
    let standingFrames = 0;
    let worstTurn = 0;
    let lastYaw = batch.transform.getW(0);
    for (let step = 0; step < 900; step++) {
      crowd.update(DT, 300, 0, NO_THREATS);
      list.clear();
      crowd.positions(list);
      const dir = crowd.laneAt(0)?.dir ?? lastDir;
      if (dir !== lastDir) {
        reversals++;
        lastDir = dir;
      }
      if (reversals > 0 && Math.hypot(list.vx[0] as number, list.vz[0] as number) < 0.2) standingFrames++;
      const yaw = batch.transform.getW(0);
      worstTurn = Math.max(worstTurn, Math.abs(angleDelta(lastYaw, yaw)));
      lastYaw = yaw;
    }
    expect(reversals).toBeGreaterThanOrEqual(2);
    expect(standingFrames).toBeGreaterThan(10);
    expect(worstTurn).toBeLessThanOrEqual(CROWD_MOTION.turnRateWalk * DT + 1e-3);
    const lane = crowd.laneAt(0);
    expect(lane && Math.sign(lane.lat)).toBe(lane?.dir);
  });

  it('waits at the kerb while a car is coming, then crosses once the road is clear', () => {
    // Two sidewalks 10 m apart joined only by a hop across the road between them (along x at z = 5).
    const nav = new NavWorld();
    nav.add('kerb', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 20, 0, 0, 20, 0, 10, 0, 0, 10]),
      edges: [],
      walks: [
        { pointStart: 0, pointCount: 2, density: 255, kind: 0 },
        { pointStart: 2, pointCount: 2, density: 255, kind: 0 },
      ],
    });
    const crossings = (car: PointList): number => {
      const batch = newBatch(4);
      const crowd = new WalkerCrowd(
        nav,
        [humanKind(batch, { idleChance: 0, speed: [1.4, 1.4] })],
        { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
        5,
      );
      crowd.target = 1;
      crowd.update(DT, 10, 5, car);
      let walk = crowd.laneAt(0)?.walk;
      let n = 0;
      for (let step = 0; step < 60 / DT; step++) {
        crowd.update(DT, 10, 5, car);
        const now = crowd.laneAt(0)?.walk;
        if (now !== walk) n++;
        walk = now;
      }
      return n;
    };
    const coming = new PointList();
    coming.push(-10, 5, 10, 0);
    expect(crossings(coming)).toBe(0);
    expect(crossings(NO_THREATS)).toBeGreaterThan(0);
  });

  it('publishes real velocities for traffic', () => {
    const batch = newBatch(64);
    const crowd = makeCrowd(30, 4, (b) => [humanKind(b, { idleChance: 0 })], batch);
    for (let step = 0; step < 120; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const list = new PointList();
    crowd.positions(list);
    let moving = 0;
    for (let i = 0; i < list.count; i++) {
      const v = Math.hypot(list.vx[i] as number, list.vz[i] as number);
      expect(v).toBeLessThan(8);
      if (v > 0.5) moving++;
    }
    expect(moving).toBeGreaterThan(list.count * 0.6);
  });

  it('swaps the gait amplitude for a subtle sway when standing still', () => {
    const batch = newBatch(16);
    const crowd = makeCrowd(6, 9, (b) => [humanKind(b, { idleChance: 1 })], batch);
    const phase0 = batch.params.getY(0);
    for (let step = 0; step < 60; step++) crowd.update(DT, 0, 0, NO_THREATS);
    for (let i = 0; i < crowd.count; i++) {
      const amp = batch.params.getZ(i);
      expect(amp).toBeGreaterThanOrEqual(CROWD_MOTION.idleAmp[0] - 1e-6);
      expect(amp).toBeLessThanOrEqual(CROWD_MOTION.turnInPlaceAmp + 1e-6);
    }
    expect(batch.params.getY(0)).not.toBe(phase0);
  });

  it('flinches on a non-lethal hit', () => {
    const batch = newBatch(16);
    const crowd = makeCrowd(8, 5, (b) => [humanKind(b, { idleChance: 0 })], batch);
    for (let step = 0; step < 20; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const at = crowd.standingAt(0);
    expect(at).not.toBeNull();
    const yaw = at?.yaw ?? 0;
    // Shot from straight ahead: the walker hunches forward.
    const hit = crowd.damage(0, 1, (at?.x ?? 0) - Math.sin(yaw) * 5, (at?.z ?? 0) - Math.cos(yaw) * 5);
    expect(hit?.killed).toBe(false);
    let minPitch = 0;
    for (let step = 0; step < 12; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      minPitch = Math.min(minPitch, batch.params.getW(0));
    }
    expect(minPitch).toBeLessThan(-0.1);
    expect(minPitch).toBeGreaterThanOrEqual(-CROWD_MOTION.hurtPitch - 1e-6);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(batch.params.getW(0)).toBeCloseTo(0, 5);
  });

  it('never damages or flinches children', () => {
    const batch = newBatch(16);
    const crowd = makeCrowd(8, 6, (b) => [humanKind(b, { immune: true, height: 1.1, stride: 0.95 })], batch);
    for (let i = 0; i < crowd.count; i++) expect(crowd.damage(i, 1e6, 0, 0)).toBeNull();
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.downCount).toBe(0);
    for (let i = 0; i < crowd.count; i++) expect(batch.params.getW(i)).toBe(0);
  });
});

/** One long straight street (z = 0, x from -300 to 300) with a single walker, for deterministic encounters. */
function streetCrowd(kind: (batch: InstanceBatch) => WalkerKind, seed: number, batch: InstanceBatch): WalkerCrowd {
  const nav = new NavWorld();
  nav.add('street', {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([-300, 0, 0, 300, 0, 0]),
    edges: [],
    walks: [{ pointStart: 0, pointCount: 2, density: 255, kind: 0 }],
  });
  const crowd = new WalkerCrowd(
    nav,
    [kind(batch)],
    { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
    seed,
  );
  crowd.target = 1;
  crowd.update(DT, 0, 0, NO_THREATS);
  return crowd;
}

function person(x: number, z: number, vx = 0, vz = 0, armed = false): PersonThreat {
  return { x, z, vx, vz, armed };
}

describe('on-foot player among walkers', () => {
  it('validates the new tunables', () => {
    expect(() => CrowdMotionSchema.parse(CROWD_MOTION)).not.toThrow();
    expect(() => CrowdMotionSchema.parse({ ...CROWD_MOTION, groupChance: 1.5 })).toThrow();
    expect(() => CrowdMotionSchema.parse({ ...CROWD_MOTION, personBody: 0 })).toThrow();
    expect(() => CrowdMotionSchema.parse({ ...CROWD_MOTION, personAheadSlow: 2 })).toThrow();
    expect(CROWD_MOTION.personAheadDistance).toBeGreaterThan(CROWD_MOTION.aheadDistance);
    expect(CROWD_MOTION.groupGap).toBeGreaterThan(CROWD_MOTION.personalSpace);
  });

  it('never lets anyone walk through a person standing on the path', () => {
    const batch = newBatch(256);
    const crowd = makeCrowd(60, 3, (b) => [humanKind(b)], batch);
    const standing = person(0, 0);
    const list = new PointList();
    let nearest = Infinity;
    for (let step = 0; step < 900; step++) {
      crowd.update(DT, 0, 0, NO_THREATS, standing);
      list.clear();
      crowd.positions(list);
      for (let i = 0; i < list.count; i++) {
        nearest = Math.min(nearest, Math.hypot((list.x[i] as number) - standing.x, (list.z[i] as number) - standing.z));
      }
    }
    expect(crowd.count).toBeGreaterThan(40);
    expect(nearest).toBeGreaterThan(CROWD_MOTION.personBody - 0.12);
  });

  it('slows and steps around a person ahead on the path, then carries on', () => {
    const batch = newBatch(4);
    const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0, speed: [1.4, 1.4] }), 5, batch);
    const start = crowd.standingAt(0);
    const dir = crowd.laneAt(0)?.dir ?? 1;
    const standing = person((start?.x ?? 0) + 6 * dir, 0);
    const list = new PointList();
    let nearest = Infinity;
    let slowest = Infinity;
    let widest = 0;
    let passed = false;
    for (let step = 0; step < 400; step++) {
      crowd.update(DT, 0, 0, NO_THREATS, standing);
      list.clear();
      crowd.positions(list);
      const x = list.x[0] as number;
      const z = list.z[0] as number;
      const d = Math.hypot(x - standing.x, z - standing.z);
      nearest = Math.min(nearest, d);
      if (d < CROWD_MOTION.personAheadDistance) {
        slowest = Math.min(slowest, Math.abs(list.vx[0] as number));
        widest = Math.max(widest, Math.abs(z));
      }
      if ((x - standing.x) * dir > 1) passed = true;
    }
    expect(passed).toBe(true);
    expect(nearest).toBeGreaterThan(CROWD_MOTION.personBody - 0.12);
    expect(slowest).toBeLessThan(1.4 * 0.8);
    expect(widest).toBeGreaterThan(CROWD_MOTION.laneMax + 0.1);
  });

  it('is pushed off when the player walks into it', () => {
    const batch = newBatch(4);
    const crowd = streetCrowd((b) => humanKind(b, { idleChance: 1 }), 8, batch);
    const at = crowd.standingAt(0);
    const walker = person((at?.x ?? 0) - 1, at?.z ?? 0, 3, 0);
    let nearest = Infinity;
    const list = new PointList();
    for (let step = 0; step < 60; step++) {
      walker.x += 3 * DT;
      crowd.update(DT, 0, 0, NO_THREATS, walker);
      list.clear();
      crowd.positions(list);
      nearest = Math.min(nearest, Math.hypot((list.x[0] as number) - walker.x, (list.z[0] as number) - walker.z));
    }
    expect(nearest).toBeGreaterThan(CROWD_MOTION.personBody - 0.12);
  });

  it('steps aside more strongly for a player sprinting at it', () => {
    const peak = (runner: boolean): number => {
      const batch = newBatch(4);
      const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0, speed: [1.4, 1.4] }), 5, batch);
      const start = crowd.standingAt(0);
      const dir = crowd.laneAt(0)?.dir ?? 1;
      const p = person((start?.x ?? 0) + 12 * dir, 0, -5 * dir, 0);
      let widest = 0;
      const list = new PointList();
      for (let step = 0; step < 90; step++) {
        p.x += p.vx * DT;
        crowd.update(DT, 0, 0, NO_THREATS, runner ? p : null);
        list.clear();
        crowd.positions(list);
        widest = Math.max(widest, Math.abs(list.z[0] as number));
      }
      return widest;
    };
    const calm = peak(false);
    expect(calm).toBeLessThanOrEqual(CROWD_MOTION.laneMax + 0.02);
    expect(peak(true)).toBeGreaterThan(calm + 0.3);
  });

  it('gives a drawn gun a wider berth than an empty hand', () => {
    const distance = (armed: boolean): number => {
      const batch = newBatch(4);
      const crowd = streetCrowd((b) => humanKind(b, { idleChance: 1 }), 8, batch);
      const at = crowd.standingAt(0);
      const p = person((at?.x ?? 0) + 2, at?.z ?? 0, 0, 0, armed);
      for (let step = 0; step < 150; step++) crowd.update(DT, 0, 0, NO_THREATS, p);
      const now = crowd.standingAt(0);
      return Math.hypot((now?.x ?? 0) - p.x, (now?.z ?? 0) - p.z);
    };
    expect(distance(true)).toBeGreaterThan(distance(false) + 0.3);
  });

  it('makes animals keep away from the player', () => {
    const distance = (near: boolean): number => {
      const batch = newBatch(4);
      const crowd = streetCrowd(
        (b) => humanKind(b, { idleChance: 1, fall: 'side', height: 0.5, scale: [1, 1] }),
        8,
        batch,
      );
      const at = crowd.standingAt(0);
      const p = person((at?.x ?? 0) + 1, at?.z ?? 0);
      for (let step = 0; step < 150; step++) crowd.update(DT, 0, 0, NO_THREATS, near ? p : null);
      const now = crowd.standingAt(0);
      return Math.hypot((now?.x ?? 0) - p.x, (now?.z ?? 0) - p.z);
    };
    expect(distance(true)).toBeGreaterThan(distance(false) + 0.5);
  });
});

function groupedCrowd(
  seed: number,
  overrides: Partial<WalkerKind> = {},
  count = 40,
): { crowd: WalkerCrowd; adults: InstanceBatch; kids: InstanceBatch } {
  const adults = newBatch(128);
  const kids = newBatch(128);
  const crowd = new WalkerCrowd(
    fixtureNav(),
    [
      humanKind(adults, { idleChance: 0, ...overrides }),
      humanKind(kids, { immune: true, height: 1.1, stride: 0.95, idleChance: 0 }),
    ],
    { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: (_x, _z, rnd) => (rnd() < 0.25 ? 1 : 0), groupChance: 1 },
    seed,
  );
  crowd.target = count;
  crowd.update(DT, 0, 0, NO_THREATS);
  return { crowd, adults, kids };
}

/** Walker indexes per group id: the leader first. */
function groupsOf(crowd: WalkerCrowd): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let i = 0; i < crowd.count; i++) {
    const g = crowd.groupOf(i);
    if (!g) continue;
    const list = out.get(g.id) ?? [];
    if (g.follower) list.push(i);
    else list.unshift(i);
    out.set(g.id, list);
  }
  return out;
}

describe('walking groups', () => {
  it('spawns companions beside an adult, with a child sometimes among them', () => {
    const { crowd, kids } = groupedCrowd(12);
    const groups = groupsOf(crowd);
    expect(groups.size).toBeGreaterThan(5);
    for (const members of groups.values()) {
      expect(members.length).toBeGreaterThanOrEqual(2);
      expect(members.length).toBeLessThanOrEqual(3);
      expect(crowd.groupOf(members[0] as number)?.follower).toBe(false);
    }
    expect(kids.count).toBeGreaterThan(0);
    expect(crowd.count).toBeLessThanOrEqual(40);
  });

  it('keeps members beside the leader through path handovers and turns', () => {
    const { crowd } = groupedCrowd(12);
    const list = new PointList();
    let worst = 0;
    const streak = new Map<number, number>();
    let worstStreak = 0;
    let handovers = 0;
    const lastWalk = new Map<number, number>();
    for (let step = 0; step < 4000; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      list.clear();
      crowd.positions(list);
      for (const members of groupsOf(crowd).values()) {
        const lead = members[0] as number;
        const walk = crowd.laneAt(lead)?.walk ?? -1;
        if (lastWalk.get(lead) !== undefined && lastWalk.get(lead) !== walk) handovers++;
        lastWalk.set(lead, walk);
        for (const f of members.slice(1)) {
          const dx = (list.x[f] as number) - (list.x[lead] as number);
          const dz = (list.z[f] as number) - (list.z[lead] as number);
          worst = Math.max(worst, Math.hypot(dx, dz));
          const key = lead * 1000 + f;
          streak.set(key, Math.hypot(dx, dz) < 0.35 ? (streak.get(key) ?? 0) + 1 : 0);
          worstStreak = Math.max(worstStreak, streak.get(key) ?? 0);
        }
      }
    }
    expect(handovers).toBeGreaterThan(0);
    expect(worst).toBeLessThan(CROWD_MOTION.groupGap * 4);
    // A pair squeezed by a third party in a busy corner may overlap briefly, never for long.
    expect(worstStreak).toBeLessThanOrEqual(45);
  });

  it('turns a standing group to face each other', () => {
    const { crowd } = groupedCrowd(21, { idleChance: 1 }, 30);
    for (let step = 0; step < 90; step++) crowd.update(DT, 0, 0, NO_THREATS);
    let checked = 0;
    for (const members of groupsOf(crowd).values()) {
      if (members.length !== 2) continue;
      const a = crowd.standingAt(members[0] as number);
      const b = crowd.standingAt(members[1] as number);
      if (!a || !b) continue;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const tx = (b.x - a.x) / len;
      const tz = (b.z - a.z) / len;
      expect(-Math.sin(a.yaw) * tx - Math.cos(a.yaw) * tz).toBeGreaterThan(0.8);
      expect(Math.sin(b.yaw) * tx + Math.cos(b.yaw) * tz).toBeGreaterThan(0.8);
      checked++;
    }
    expect(checked).toBeGreaterThan(2);
  });

  it('lets followers walk on alone when the leader is knocked out, then removed', () => {
    const { crowd } = groupedCrowd(12, { bodySeconds: 0.2 }, 12);
    const members = Array.from(groupsOf(crowd).values())[0] as number[];
    const lead = members[0] as number;
    const follower = members[1] as number;
    expect(crowd.damage(lead, 1e6, 1e4, 1e4)?.killed).toBe(true);
    for (let step = 0; step < 6; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.groupOf(follower)).toBeNull();
    for (let step = 0; step < 300; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const list = new PointList();
    crowd.positions(list);
    expect(crowd.count).toBeGreaterThan(5);
    let moved = 0;
    for (let i = 0; i < crowd.count; i++) {
      const lane = crowd.laneAt(i);
      expect(lane && Number.isFinite(lane.lat)).toBe(true);
      if (Math.hypot(list.vx[i] as number, list.vz[i] as number) > 0.3) moved++;
    }
    expect(moved).toBeGreaterThan(crowd.count * 0.5);
  });

  it('survives groups being removed with the leader outright', () => {
    const { crowd } = groupedCrowd(33, {}, 20);
    expect(groupsOf(crowd).size).toBeGreaterThan(0);
    for (let step = 0; step < 1000; step++) crowd.update(DT, 0, 0, NO_THREATS);
    crowd.target = 0;
    crowd.update(DT, 1e7, 1e7, NO_THREATS);
    expect(crowd.count).toBe(0);
  });

  it('breaks formation to flee, and children still run off and despawn', () => {
    const { crowd, kids } = groupedCrowd(12, {}, 60);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(kids.count).toBeGreaterThan(0);
    crowd.target = 0;
    crowd.panicAt(0, 0, 1e9, CIVILIAN_BALANCE.panicSeconds);
    for (let step = 0; step < 6; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(groupsOf(crowd).size).toBe(0);
    for (let step = 0; step < 150; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(kids.count).toBe(0);
  });

  it('never damages a child walking with a parent', () => {
    const { crowd, kids } = groupedCrowd(12, {}, 60);
    expect(kids.count).toBeGreaterThan(0);
    const total = crowd.count;
    const children = kids.count;
    for (let i = 0; i < total; i++) crowd.damage(i, 1e6, 0, 0);
    expect(crowd.downCount).toBe(total - children);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(kids.count).toBe(children);
  });

  it('lets two standing loners turn to face each other', () => {
    const batch = newBatch(256);
    const crowd = new WalkerCrowd(
      fixtureNav(),
      [humanKind(batch)],
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
      3,
    );
    crowd.target = 80;
    crowd.update(DT, 0, 0, NO_THREATS);
    let chatting = 0;
    for (let step = 0; step < 3000 && chatting === 0; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      for (let i = 0; i < crowd.count; i++) if (crowd.chatWith(i) >= 0) chatting++;
    }
    expect(chatting).toBeGreaterThan(0);
  });
});

/** A grid of streets split over 4×4 chunks (100 m each), walks every 25 m, so chunks can load and unload. */
function chunkNav(nav: NavWorld, cx: number, cz: number): void {
  const points: number[] = [];
  const walks: { pointStart: number; pointCount: number; density: number; kind: number }[] = [];
  const x0 = cx * 100;
  const z0 = cz * 100;
  for (let k = 0; k < 4; k++) {
    for (let j = 0; j < 4; j++) {
      // An east-west and a north-south block side.
      walks.push({ pointStart: points.length / 3, pointCount: 2, density: 255, kind: 0 });
      points.push(x0 + j * 25, 0, z0 + k * 25, x0 + (j + 1) * 25, 0, z0 + k * 25);
      walks.push({ pointStart: points.length / 3, pointCount: 2, density: 255, kind: 0 });
      points.push(x0 + k * 25, 0, z0 + j * 25, x0 + k * 25, 0, z0 + (j + 1) * 25);
    }
  }
  nav.add(`${cx}_${cz}`, { originX: x0, originZ: z0, points: Float32Array.from(points), edges: [], walks });
}

function rngFrom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('crowd bookkeeping under churn', () => {
  // Heavy (12 seeds × 1500 steps, ~2.5 s alone): give it room when the suite runs in parallel.
  it('keeps groups, chats and slots consistent through spawning, despawning, unloading, panics and kills', () => {
    let worstGap = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const nav = new NavWorld();
      for (let cx = 0; cx < 4; cx++) for (let cz = 0; cz < 4; cz++) chunkNav(nav, cx, cz);
      const adults = newBatch(160);
      const others = newBatch(160);
      const kids = newBatch(160);
      const crowd = new WalkerCrowd(
        nav,
        [
          humanKind(adults, { idleChance: 0.3 }),
          humanKind(others, { idleChance: 0.3, speed: [0.8, 1.2] }),
          humanKind(kids, { immune: true, height: 1.1, stride: 0.95, idleChance: 0.3 }),
        ],
        {
          spawnMin: 5,
          spawnMax: 90,
          despawn: 110,
          pickKind: (_x, _z, rnd) => Math.floor(rnd() * 3),
          groupChance: 0.6,
        },
        seed,
      );
      crowd.target = 200;
      const rnd = rngFrom(seed * 7919);
      let fx = 200;
      let fz = 200;
      const person: PersonThreat = { x: fx, z: fz, vx: 0, vz: 0, armed: false };
      const list = new PointList();
      for (let step = 0; step < 1500; step++) {
        const r = rnd();
        if (r < 0.01) {
          // Teleport the focus far away and back.
          const far = fx < 1e3 && rnd() < 0.4;
          fx = far ? 1e4 : rnd() * 400;
          fz = far ? 1e4 : rnd() * 400;
        } else if (r < 0.02) {
          const cx = Math.floor(rnd() * 4);
          const cz = Math.floor(rnd() * 4);
          if (nav.hasChunk(`${cx}_${cz}`)) nav.remove(`${cx}_${cz}`);
          else chunkNav(nav, cx, cz);
        } else if (r < 0.03 && crowd.count > 0) {
          crowd.damage(Math.floor(rnd() * crowd.count), 1e6, fx, fz);
        } else if (r < 0.035) {
          crowd.panicAt(fx + (rnd() - 0.5) * 100, fz + (rnd() - 0.5) * 100, 30, CIVILIAN_BALANCE.panicSeconds);
        } else if (r < 0.04 && crowd.count > 0) {
          crowd.damage(Math.floor(rnd() * crowd.count), 10, fx, fz);
        }
        person.vx = (rnd() - 0.5) * 12;
        person.vz = (rnd() - 0.5) * 12;
        person.x = fx + person.vx;
        person.z = fz + person.vz;
        person.armed = rnd() < 0.3;
        const dt = step % 97 === 0 ? 0 : step % 89 === 0 ? 0.1 : DT;
        crowd.update(dt, fx, fz, NO_THREATS, step % 3 === 0 ? null : person);
        const problem = crowd.integrityError();
        if (problem) throw new Error(`seed ${seed} step ${step}: ${problem}`);
        list.clear();
        crowd.positions(list);
        for (const members of groupsOf(crowd).values()) {
          const lead = members[0] as number;
          for (const f of members.slice(1)) {
            const gap = Math.hypot(
              (list.x[f] as number) - (list.x[lead] as number),
              (list.z[f] as number) - (list.z[lead] as number),
            );
            worstGap = Math.max(worstGap, gap);
          }
        }
      }
    }
    expect(worstGap).toBeLessThan(CROWD_MOTION.groupGap * 4);
  }, 30_000);

  it('sends a child running off (and despawning) when the adult it walks with is shot', () => {
    const { crowd, kids } = groupedCrowd(12, {}, 60);
    crowd.target = 0;
    let family = 0;
    for (const members of groupsOf(crowd).values()) {
      const kidsHere = members.slice(1).filter((i) => crowd.groupOf(i)?.child).length;
      if (kidsHere === 0) continue;
      expect(crowd.groupOf(members[0] as number)?.child).toBe(false);
      expect(crowd.damage(members[0] as number, 1e6, 0, 0)?.killed).toBe(true);
      family += kidsHere;
    }
    expect(family).toBeGreaterThan(0);
    const before = kids.count;
    for (let step = 0; step < 6; step++) crowd.update(DT, 0, 0, NO_THREATS);
    for (let i = 0; i < crowd.count; i++) expect(crowd.groupOf(i)?.child ?? false).toBe(false);
    for (let step = 0; step < 150; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(kids.count).toBe(before - family);
    expect(crowd.integrityError()).toBeNull();
  });

  it('a carjack sends only the pulled-out driver running: bystanders and children stay', () => {
    const adults = newBatch(64);
    const kids = newBatch(64);
    const crowd = new WalkerCrowd(
      fixtureNav(),
      [humanKind(adults), humanKind(kids, { immune: true, height: 1.1, stride: 0.95 })],
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: (_x, _z, rnd) => (rnd() < 0.3 ? 1 : 0), groupChance: 0 },
      7,
    );
    crowd.target = 24;
    for (let step = 0; step < 6; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const before = kids.count;
    expect(before).toBeGreaterThan(0);
    expect(crowd.spawnFleeing(55, 1, 50, 1)).toBe(true);
    for (let step = 0; step < 6 / DT; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(kids.count).toBe(before);
    expect(crowd.integrityError()).toBeNull();
  });

  it('a knocked-down walker reports no velocity to traffic', () => {
    const batch = newBatch(16);
    const crowd = makeCrowd(4, 5, (b) => [humanKind(b)], batch);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const pos = crowd.standingAt(0);
    expect(pos).not.toBeNull();
    const hit = crowd.damage(0, 1000, (pos?.x ?? 0) + 5, pos?.z ?? 0);
    expect(hit?.killed).toBe(true);
    const out = new PointList();
    crowd.positions(out);
    expect(out.vx[0]).toBe(0);
    expect(out.vz[0]).toBe(0);
  });

  it('never pulls a child out of a car, whatever the mix', () => {
    const adults = newBatch(64);
    const kids = newBatch(64);
    const crowd = new WalkerCrowd(
      fixtureNav(),
      [humanKind(adults), humanKind(kids, { immune: true, height: 1.1, stride: 0.95 })],
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: (_x, _z, rnd) => (rnd() < 0.9 ? 1 : 0), groupChance: 1 },
      4,
    );
    for (let i = 0; i < 40; i++) crowd.spawnFleeing(55, 1, 0, 0);
    expect(kids.count).toBe(0);
    expect(adults.count).toBeGreaterThan(10);
  });

  it('keeps the child share of the crowd at the mix even though families bring children along', () => {
    const child = OUTFITS.findIndex((o) => o.id === 'k_child');
    for (const area of ['core', 'city'] as const) {
      const weights = OUTFITS.map((o) => CROWD_MIX[area][o.id] ?? 0);
      const sum = weights.reduce((a, b) => a + b, 0);
      const pick = (rnd: () => number): number => {
        let r = rnd() * sum;
        for (let i = 0; i < weights.length; i++) {
          r -= weights[i] ?? 0;
          if (r <= 0) return i;
        }
        return weights.length - 1;
      };
      let kidsSeen = 0;
      let seen = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const nav = new NavWorld();
        for (let cx = 0; cx < 4; cx++) for (let cz = 0; cz < 4; cz++) chunkNav(nav, cx, cz);
        const batches = OUTFITS.map(() => newBatch(320));
        const crowd = new WalkerCrowd(
          nav,
          OUTFITS.map((o, i) =>
            humanKind(
              batches[i] as InstanceBatch,
              o.id === 'k_child' ? { immune: true, height: 1.1, stride: 0.95 } : {},
            ),
          ),
          { spawnMin: 0, spawnMax: 1e6, despawn: 400, pickKind: (_x, _z, rnd) => pick(rnd) },
          seed,
        );
        crowd.target = 300;
        for (let rep = 0; rep < 6; rep++) {
          for (let step = 0; step < 10; step++) crowd.update(DT, 200, 200, NO_THREATS);
          kidsSeen += (batches[child] as InstanceBatch).count;
          seen += crowd.count;
          crowd.update(DT, 1e5, 1e5, NO_THREATS);
        }
      }
      const share = (weights[child] as number) / sum;
      expect(kidsSeen / seen).toBeGreaterThan(share * 0.8);
      expect(kidsSeen / seen).toBeLessThan(share * 1.2);
    }
  });
});

/** Body points (x, y, z at scale 1) for a ground-clearance check: feet, hips, shoulders, hands and head. */
const BODY: readonly (readonly [number, number, number, 0 | 1 | 2 | 3 | 4])[] = [
  [-0.1, 0, 0, 1],
  [0.1, 0, 0, 2],
  [-0.15, 0.92, 0.1, 0],
  [0.15, 0.92, -0.1, 0],
  [-0.3, 1.45, 0, 0],
  [0.3, 1.45, 0, 0],
  [-0.3, 0.75, 0, 3],
  [0.3, 0.75, 0, 4],
  [0, 1.72, -0.1, 0],
  [0, 1.2, 0.12, 0],
  [0, 1.2, -0.12, 0],
];

/** Height of the lowest body point after the shader's limb, roll and pitch transforms and the pose lift. */
function lowestPoint(kind: FallKind, t: number): number {
  const pose = fallPose(kind, t);
  const g = decodeGait(pose.gait);
  const roll = pose.roll;
  let lowest = Infinity;
  for (const [x, y, z, limb] of BODY) {
    let py = y;
    let pz = z;
    if (limb === 1 || limb === 2) {
      const a = legAngle(g, limb, 0);
      const dy = y - HIP_HEIGHT;
      py = HIP_HEIGHT + dy * Math.cos(a) - z * Math.sin(a);
      pz = dy * Math.sin(a) + z * Math.cos(a);
    } else if (limb === 3 || limb === 4) {
      const a = armAngle(g, limb, 0);
      const dy = y - 1.4;
      py = 1.4 + dy * Math.cos(a) - z * Math.sin(a);
      pz = dy * Math.sin(a) + z * Math.cos(a);
    }
    const ry = x * Math.sin(roll) + py * Math.cos(roll);
    const pitched = ry * Math.cos(pose.pitch) - pz * Math.sin(pose.pitch);
    lowest = Math.min(lowest, pitched + pose.lift);
  }
  return lowest;
}

describe('fall variety', () => {
  const seq = (...values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length] as number;
  };

  it('falls forward when hit from behind (rarely crumpling) and uses all falls from the front', () => {
    expect(chooseFall(true, seq(0.5))).toBe('forward');
    expect(chooseFall(true, seq(0.99))).toBe('forward');
    expect(chooseFall(true, seq(0.01, 0.2))).toBe('crumpleLeft');
    expect(chooseFall(false, seq(0.99))).toBe('back');
    expect(chooseFall(false, seq(0.01))).toBe('forward');
    expect(chooseFall(false, seq(CROWD_MOTION.fallForwardChance + 0.01, 0.9))).toBe('crumpleRight');
    const seen = new Set<FallKind>();
    let state = 7;
    const rnd = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    for (let i = 0; i < 400; i++) seen.add(chooseFall(false, rnd));
    expect(seen.size).toBe(4);
  });

  it('knows which side the shooter is on', () => {
    expect(isBehind(0, 0, 5)).toBe(true);
    expect(isBehind(0, 0, -5)).toBe(false);
    expect(isBehind(Math.PI / 2, 5, 0)).toBe(true);
    expect(isBehind(0, 5, 0.1)).toBe(false);
  });

  it('never puts any body part below the ground during the fall, and ends lying flat', () => {
    const kinds: FallKind[] = ['back', 'forward', 'crumpleLeft', 'crumpleRight'];
    for (const kind of kinds) {
      for (let t = 0; t <= 2; t += 0.01) {
        expect(lowestPoint(kind, t), `${kind} at ${t.toFixed(2)}s`).toBeGreaterThanOrEqual(-0.011);
      }
      const end = fallPose(kind, 2);
      expect(Math.abs(end.pitch) + Math.abs(end.roll)).toBeCloseTo(Math.PI / 2, 6);
      expect(lowestPoint(kind, 2)).toBeLessThan(0.1);
    }
  });

  it('staggers before it falls, falls with an ease-in and bounces without sinking', () => {
    const stagger = CROWD_MOTION.fallStagger;
    const early = fallPose('back', stagger * 0.5);
    expect(early.pitch).toBeGreaterThan(0);
    expect(early.pitch).toBeLessThan(CROWD_MOTION.fallStaggerLean + 1e-9);
    const mid = fallPose('back', stagger + CROWD_MOTION.fallSeconds / 2).pitch;
    expect(mid).toBeLessThan(Math.PI / 4 + CROWD_MOTION.fallStaggerLean);
    expect(fallPose('forward', 2).pitch).toBeCloseTo(-Math.PI / 2, 6);
    const landed = stagger + CROWD_MOTION.fallSeconds;
    const bounce = fallPose('back', landed + CROWD_MOTION.fallSettle / 4).lift;
    expect(bounce).toBeGreaterThan(fallPose('back', 2).lift);
    let prev = -Infinity;
    for (let t = 0; t <= landed; t += 0.01) {
      const p = fallPose('back', t).pitch;
      expect(p).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = p;
    }
  });

  it('buckles the knees first (legs fold, hips sink about 0.3 m), then tips onto the side', () => {
    const buckled = fallPose('crumpleLeft', CROWD_MOTION.fallStagger + 0.05);
    const g = decodeGait(buckled.gait);
    expect(g.pose).toBe('collapse');
    expect(g.weight).toBeGreaterThan(0.5);
    expect(buckled.lift).toBeLessThan(0);
    expect(buckled.lift).toBeGreaterThanOrEqual(-CROWD_MOTION.crumpleSink - 1e-9);
    expect(buckled.roll).toBeLessThan(0.05);
    const lying = fallPose('crumpleRight', 2);
    expect(lying.roll).toBeCloseTo(-Math.PI / 2, 6);
    expect(legAngle(decodeGait(lying.gait), 1, 0)).toBeCloseTo(COLLAPSE_LEG, 1);
    expect(armAngle(decodeGait(lying.gait), 4, 0)).toBeCloseTo(COLLAPSE_ARM, 1);
  });

  it('leans a flinch away from a hit on the side and hunches or arches for front and back hits', () => {
    const total = CROWD_MOTION.hurtSeconds;
    const half = total / 2;
    const amount = CROWD_MOTION.hurtPitch;
    const lean = CROWD_MOTION.hurtLean;
    const fromLeft = flinchPose(half, total, amount, lean, 0, 1);
    expect(fromLeft.roll).toBeLessThan(0);
    expect(fromLeft.pitch).toBe(0);
    expect(flinchPose(half, total, amount, lean, 0, -1).roll).toBeCloseTo(-fromLeft.roll, 12);
    expect(flinchPose(half, total, amount, lean, -1, 0).pitch).toBeLessThan(0);
    expect(flinchPose(half, total, amount, lean, 1, 0).pitch).toBeGreaterThan(0);
    expect(flinchPose(0, total, amount, lean, 0, 1)).toEqual({ pitch: 0, roll: 0 });
  });

  it('drops a walker shot in the back onto its front', () => {
    let forward = 0;
    for (let trial = 0; trial < 20; trial++) {
      const batch = newBatch(4);
      const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0 }), 11 + trial, batch);
      for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
      const at = crowd.standingAt(0);
      const yaw = at?.yaw ?? 0;
      const sx = (at?.x ?? 0) + Math.sin(yaw) * 6;
      const sz = (at?.z ?? 0) + Math.cos(yaw) * 6;
      expect(isBehind(yaw, sx - (at?.x ?? 0), sz - (at?.z ?? 0))).toBe(true);
      expect(crowd.damage(0, 1e6, sx, sz)?.killed).toBe(true);
      for (let step = 0; step < 90; step++) crowd.update(DT, 0, 0, NO_THREATS);
      const pitch = batch.params.getW(0);
      if (pitch < -1.4 && pitch > -1.6) forward++;
    }
    expect(forward).toBeGreaterThanOrEqual(16);
  });

  it('writes a valid tilt for every frame of a knockout', () => {
    for (let trial = 0; trial < 12; trial++) {
      const batch = newBatch(4);
      const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0 }), 40 + trial, batch);
      for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
      const at = crowd.standingAt(0);
      crowd.damage(0, 1e6, (at?.x ?? 0) + 4, (at?.z ?? 0) + 4);
      for (let step = 0; step < 90; step++) {
        crowd.update(DT, 0, 0, NO_THREATS);
        const tilt = batch.params.getW(0);
        if (tilt > 5) expect(Math.abs(tilt - encodeRoll(0))).toBeLessThanOrEqual(Math.PI / 2 + 1e-6);
        else expect(Math.abs(tilt)).toBeLessThanOrEqual(Math.PI / 2 + 1e-6);
        expect(batch.transform.getY(0)).toBeGreaterThanOrEqual(-0.31);
      }
    }
  });
});

describe('aimed at', () => {
  function aimedCrowd(kind: Partial<WalkerKind> = {}, seed = 5) {
    const batch = newBatch(4);
    const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0, ...kind }), seed, batch);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    return { batch, crowd };
  }
  const scan = CIVILIAN_BALANCE.aimScanInterval;

  it('has sensible aim tunables', () => {
    expect(CIVILIAN_BALANCE.aimRange).toBeGreaterThan(5);
    expect(CIVILIAN_BALANCE.aimSeconds).toBeGreaterThan(scan);
    expect(CIVILIAN_BALANCE.handsUpSeconds).toBeGreaterThan(1);
  });

  it('raises the hands of a standing adult only after the aim time, then makes them run', () => {
    const { batch, crowd } = aimedCrowd();
    const at = crowd.standingAt(0);
    const fromX = (at?.x ?? 0) + 5;
    crowd.threaten(0, fromX, 0, scan);
    expect(crowd.handsUp(0)).toBe(false);
    crowd.update(scan, 0, 0, NO_THREATS);
    crowd.threaten(0, fromX, 0, scan);
    expect(crowd.handsUp(0)).toBe(true);
    for (let step = 0; step < 15; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const g = decodeGait(batch.params.getZ(0));
    expect(g.pose).toBe('handsUp');
    expect(g.weight).toBe(1);
    const pos = crowd.standingAt(0);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const still = crowd.standingAt(0);
    expect(crowd.handsUp(0)).toBe(true);
    expect(Math.hypot((still?.x ?? 0) - (pos?.x ?? 0), (still?.z ?? 0) - (pos?.z ?? 0))).toBeLessThan(0.3);
    const want = Math.atan2(-(fromX - (pos?.x ?? 0)), -(0 - (pos?.z ?? 0)));
    expect(Math.abs(angleDelta(still?.yaw ?? 0, want))).toBeLessThan(0.3);
    const steps = Math.ceil(CIVILIAN_BALANCE.handsUpSeconds / DT) + 30;
    for (let step = 0; step < steps; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.handsUp(0)).toBe(false);
    expect(decodeGait(batch.params.getZ(0)).pose).toBe('none');
    const before = crowd.standingAt(0);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const after = crowd.standingAt(0);
    const moved = (after?.x ?? 0) - (before?.x ?? 0);
    expect(Math.abs(moved)).toBeGreaterThan(2);
    expect(Math.sign(moved)).toBe(Math.sign((before?.x ?? 0) - fromX));
  });

  it('forgets the aim when it is not kept on the walker', () => {
    const { crowd } = aimedCrowd();
    crowd.threaten(0, 5, 0, scan);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    crowd.threaten(0, 5, 0, scan);
    expect(crowd.handsUp(0)).toBe(false);
  });

  it('can still shoot a walker with its hands up, and it falls normally', () => {
    const { batch, crowd } = aimedCrowd();
    crowd.threaten(0, 5, 0, 1);
    expect(crowd.handsUp(0)).toBe(true);
    expect(crowd.damage(0, 1e6, 5, 0)?.killed).toBe(true);
    expect(crowd.handsUp(0)).toBe(false);
    for (let step = 0; step < 60; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.downCount).toBe(1);
    expect(decodeGait(batch.params.getZ(0)).pose).not.toBe('handsUp');
  });

  it('only makes children flee and despawn, never raising their hands', () => {
    const { batch, crowd } = aimedCrowd({ immune: true, height: 1.1, stride: 0.95 });
    crowd.target = 0;
    for (let i = 0; i < 10; i++) {
      crowd.threaten(0, 5, 0, 1);
      expect(crowd.handsUp(0)).toBe(false);
      expect(decodeGait(batch.params.getZ(0)).pose).toBe('none');
    }
    expect(crowd.downCount).toBe(0);
    for (let step = 0; step < 150; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      if (crowd.count > 0) expect(decodeGait(batch.params.getZ(0)).pose).toBe('none');
    }
    expect(crowd.count).toBe(0);
  });

  it('finds an aimed-at child with the ray (it is never a damage target)', () => {
    const { crowd } = aimedCrowd({ immune: true, height: 1.1, stride: 0.95 });
    const at = crowd.standingAt(0);
    const o = { x: (at?.x ?? 0) + 3, y: 0.7, z: at?.z ?? 0 };
    const d = { x: -1, y: 0, z: 0 };
    expect(crowd.hit(o, d, 10)).toBeNull();
    expect(crowd.hit(o, d, 10, true)?.index).toBe(0);
  });

  it('makes an animal flee without any pose', () => {
    const { batch, crowd } = aimedCrowd({ fall: 'side', height: 0.5 });
    crowd.threaten(0, 5, 0, 1);
    expect(crowd.handsUp(0)).toBe(false);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(decodeGait(batch.params.getZ(0)).pose).toBe('none');
    expect(batch.params.getZ(0)).toBeGreaterThan(1);
  });
});

/** The avenue of `fixtureNav` plus a road running parallel 8 m on the −Z side, so seated walkers have a road to face. */
function roadNav(walkKind = 0): NavWorld {
  const nav = fixtureNav(walkKind);
  nav.add('1_0', {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([-60, 0, -8, 60, 0, -8]),
    edges: [{ a: 100, b: 101, pointStart: 0, pointCount: 2, cls: 2, lanes: 2, width: 8, speedKmh: 50 }],
    walks: [],
  });
  return nav;
}

function seatCrowd(
  seed: number,
  kinds: (batch: InstanceBatch) => WalkerKind[],
  extra: {
    sitHere?: (x: number, z: number) => boolean;
    pick?: () => number;
    groupChance?: number;
    walkKind?: number;
  } = {},
) {
  const batch = newBatch(128);
  const stools = newBatch(16);
  const crowd = new WalkerCrowd(
    roadNav(extra.walkKind),
    kinds(batch),
    {
      spawnMin: 0,
      spawnMax: 1e6,
      despawn: 1e6,
      pickKind: extra.pick ?? (() => 0),
      groupChance: extra.groupChance ?? 0,
      stools,
      ...(extra.sitHere ? { sitHere: extra.sitHere } : {}),
    },
    seed,
  );
  crowd.target = 40;
  crowd.update(DT, 0, 0, NO_THREATS);
  return { batch, stools, crowd };
}

const SITTER: Partial<WalkerKind> = { idleChance: 1, canSit: true };

function runUntilSeated(crowd: WalkerCrowd, wanted: number): void {
  for (let step = 0; step < 30 * 30 && crowd.seatedCount < wanted; step++) crowd.update(DT, 0, 0, NO_THREATS);
}

describe('street stools', () => {
  it('seats idle old men facing the road, lowered onto a stool each, never more stools than sitters', () => {
    const { batch, stools, crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    let peak = 0;
    for (let step = 0; step < 30 * 25; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      expect(crowd.stoolCount).toBe(crowd.seatedCount);
      expect(stools.count).toBe(crowd.seatedCount);
      peak = Math.max(peak, crowd.seatedCount);
    }
    expect(peak).toBeGreaterThan(2);
    expect(crowd.integrityError()).toBeNull();
    let seated = 0;
    for (let i = 0; i < crowd.count; i++) {
      const seat = crowd.seatedAt(i);
      if (!seat || seat.weight < 1) continue;
      seated++;
      const at = crowd.standingAt(i);
      expect(at).not.toBeNull();
      // The road is on the −Z side of the avenue: they face −Z (yaw 0), perpendicular to the path.
      if (at && Math.abs(at.z) < 3) expect(Math.abs(angleDelta(at.yaw, 0))).toBeLessThan(0.3);
    }
    expect(seated).toBeGreaterThan(0);
    let lowered = 0;
    for (let i = 0; i < batch.count; i++) {
      const y = batch.transform.getY(i);
      expect(y).toBeLessThanOrEqual(1e-9);
      expect(y).toBeGreaterThanOrEqual(-SIT_DROP * 1.06);
      if (y < -0.3) {
        lowered++;
        expect(decodeGait(batch.params.getZ(i)).pose).toBe('sit');
      }
    }
    expect(lowered).toBeGreaterThan(0);
  });

  it('keeps the stool count equal to the sitter count through spawn, despawn, panic and kills', () => {
    const batch = newBatch(128);
    const stools = newBatch(16);
    const crowd = new WalkerCrowd(
      roadNav(),
      [humanKind(batch, SITTER)],
      { spawnMin: 0, spawnMax: 80, despawn: 90, pickKind: () => 0, groupChance: 0, stools },
      11,
    );
    crowd.target = 40;
    let kills = 0;
    for (let step = 0; step < 4000; step++) {
      // The focus swings along the avenue so walkers spawn and despawn around it.
      const fx = Math.sin(step / 300) * 90;
      crowd.update(DT, fx, 0, NO_THREATS);
      if (step % 97 === 0) crowd.panicAt(fx + Math.sin(step) * 30, 0, 8, 3);
      if (step % 7 === 0) {
        for (let i = 0; i < crowd.count; i++) {
          if (crowd.seatedAt(i) && step % 3 === 0 && crowd.damage(i, 1000, 0, 5)?.killed) {
            kills++;
            break;
          }
        }
      }
      if (step % 11 === 0) {
        expect(crowd.integrityError()).toBeNull();
        expect(crowd.stoolCount).toBe(crowd.seatedCount);
        expect(stools.count).toBe(crowd.seatedCount);
      }
    }
    expect(kills).toBeGreaterThan(0);
  });

  it('stands everyone up and removes their stools at once when shots ring out', () => {
    const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    runUntilSeated(crowd, 3);
    expect(crowd.seatedCount).toBeGreaterThanOrEqual(3);
    crowd.panicAt(0, 0, 1e6, 5);
    crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.seatedCount).toBe(0);
    expect(crowd.stoolCount).toBe(0);
  });

  it('removes the stool of a seated walker who is knocked out', () => {
    const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    runUntilSeated(crowd, 1);
    let index = -1;
    for (let i = 0; i < crowd.count; i++) if (crowd.seatedAt(i)) index = i;
    expect(index).toBeGreaterThanOrEqual(0);
    const before = crowd.stoolCount;
    expect(crowd.damage(index, 1000, 0, 5)?.killed).toBe(true);
    expect(crowd.stoolCount).toBe(before - 1);
    expect(crowd.stoolCount).toBe(crowd.seatedCount);
  });

  it('keeps tunables sensible and lets everyone rise again within the longest stay', () => {
    const [lo, hi] = CROWD_MOTION.sitSeconds;
    expect(lo).toBeGreaterThanOrEqual(20);
    expect(hi).toBeLessThanOrEqual(60);
    const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    runUntilSeated(crowd, 1);
    expect(crowd.seatedCount).toBeGreaterThan(0);
    // After every stay plus the lower and rise times, the first wave is done: the seated count dips below its peak.
    let peak = 0;
    let dipped = false;
    for (let step = 0; step < 30 * (hi + 10); step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      peak = Math.max(peak, crowd.seatedCount);
      if (crowd.seatedCount < peak) dipped = true;
    }
    expect(dipped).toBe(true);
  });

  it('only seats kinds that may sit, and only where sitting is allowed', () => {
    const noKind = seatCrowd(7, (b) => [humanKind(b, { idleChance: 1 })]);
    const nowhere = seatCrowd(7, (b) => [humanKind(b, SITTER)], { sitHere: () => false });
    for (let step = 0; step < 30 * 40; step++) {
      noKind.crowd.update(DT, 0, 0, NO_THREATS);
      nowhere.crowd.update(DT, 0, 0, NO_THREATS);
      expect(noKind.crowd.seatedCount).toBe(0);
      expect(nowhere.crowd.seatedCount).toBe(0);
    }
    const yes = seatCrowd(7, (b) => [humanKind(b, SITTER)], { sitHere: (x) => x < 1e6 });
    runUntilSeated(yes.crowd, 1);
    expect(yes.crowd.seatedCount).toBeGreaterThan(0);
  });

  it('never seats a child, even from a kind flagged as able to sit, nor a group follower', () => {
    const kids = seatCrowd(9, (b) => [humanKind(b, { ...SITTER, immune: true, height: 1.2 })]);
    for (let step = 0; step < 30 * 40; step++) {
      kids.crowd.update(DT, 0, 0, NO_THREATS);
      expect(kids.crowd.seatedCount).toBe(0);
    }
    const groups = seatCrowd(13, (b) => [humanKind(b, SITTER)], { groupChance: 1 });
    for (let step = 0; step < 30 * 40; step++) {
      groups.crowd.update(DT, 0, 0, NO_THREATS);
      for (let i = 0; i < groups.crowd.count; i++) {
        if (groups.crowd.groupOf(i)?.follower) expect(groups.crowd.seatedAt(i)).toBeNull();
      }
    }
  });
});

describe('animal rest poses', () => {
  function animalCrowd(rest: WalkerKind['rest']) {
    const batch = newBatch(64);
    const crowd = makeCrowd(
      10,
      4,
      (b) => [humanKind(b, { fall: 'side', height: 0.5, idleChance: 1, ...(rest ? { rest } : {}) })],
      batch,
    );
    return { batch, crowd };
  }

  it('settles a standing cat into a sit with the pitch, and a dog into a lie', () => {
    for (const rest of [
      { pose: 'animalSit', lift: 0.112, pitch: 0.9 },
      { pose: 'animalLie', lift: -0.199, pitch: 0 },
    ] as const) {
      const { batch, crowd } = animalCrowd(rest);
      for (let step = 0; step < 30 * (CROWD_MOTION.restDelay + CROWD_MOTION.restLowerSeconds + 2); step++) {
        crowd.update(DT, 0, 0, NO_THREATS);
      }
      let resting = 0;
      for (let i = 0; i < batch.count; i++) {
        const g = decodeGait(batch.params.getZ(i));
        if (g.pose !== rest.pose) continue;
        resting++;
        expect(g.weight).toBe(1);
        expect(batch.params.getW(i)).toBeCloseTo(rest.pitch, 6);
        expect(batch.transform.getY(i) / 1).toBeCloseTo(rest.lift * batch.params.getX(i), 5);
      }
      expect(resting).toBeGreaterThan(5);
    }
  });

  it('gets up as soon as it is scared', () => {
    const { batch, crowd } = animalCrowd({ pose: 'animalLie', lift: -0.199, pitch: 0 });
    for (let step = 0; step < 30 * 6; step++) crowd.update(DT, 0, 0, NO_THREATS);
    crowd.panicAt(0, 0, 1e6, 4);
    for (let step = 0; step < 30 * (CROWD_MOTION.restRiseSeconds + 0.2); step++) crowd.update(DT, 0, 0, NO_THREATS);
    for (let i = 0; i < batch.count; i++) expect(decodeGait(batch.params.getZ(i)).pose).toBe('none');
  });
});

describe('seated walkers stay put', () => {
  /**
   * Max speed (m/s) of anyone fully lowered onto a stool, and of anyone part way down or up (who may still be easing
   * out of the sidestep to the seat, but must never be dodging or fleeing in the sit pose).
   */
  function seatedSpeeds(crowd: WalkerCrowd, list: PointList): { seated: number; easing: number } {
    list.clear();
    crowd.positions(list);
    const out = { seated: 0, easing: 0 };
    for (let i = 0; i < crowd.count; i++) {
      const seat = crowd.seatedAt(i);
      if (!seat) continue;
      const v = Math.hypot(list.vx[i] ?? 0, list.vz[i] ?? 0);
      if (seat.weight >= 1) out.seated = Math.max(out.seated, v);
      else out.easing = Math.max(out.easing, v);
    }
    return out;
  }

  it('never slides a sitter (or its stool) for passers-by, the player or a car, nor flees in the sit pose', () => {
    const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    const list = new PointList(256);
    const cars = new PointList(4);
    const person: PersonThreat = { x: -60, z: 0.4, vx: 1.4, vz: 0, armed: false };
    let seatedSteps = 0;
    for (let step = 0; step < 30 * 90; step++) {
      const t = step * DT;
      // The player strolls up and down the avenue right through the seats; a car runs along the road side now and then.
      person.x = -60 + ((t * 1.4) % 120);
      person.z = Math.floor(t / 20) % 2 === 0 ? 0.4 : -0.4;
      cars.clear();
      if (Math.floor(t / 13) % 2 === 1) cars.push(-60 + ((t * 9) % 120), -1.5, 9, 0);
      crowd.update(DT, 0, 0, cars, person);
      if (crowd.seatedCount > 0) seatedSteps++;
      const v = seatedSpeeds(crowd, list);
      expect(v.seated).toBeLessThan(0.02);
      expect(v.easing).toBeLessThan(CROWD_MOTION.sitShuffleSpeed + 0.05);
      if (step % 31 === 0) expect(crowd.integrityError()).toBeNull();
    }
    expect(seatedSteps).toBeGreaterThan(30 * 20);
  });

  it('seats people on the building side of the sidewalk, clear of the walkway, and back in lane after', () => {
    const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    let checked = 0;
    for (let step = 0; step < 30 * 40; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      for (let i = 0; i < crowd.count; i++) {
        const seat = crowd.seatedAt(i);
        const at = crowd.standingAt(i);
        // On the avenue (z = 0) the road is on the −Z side: the seat is on the +Z (building) side.
        if (!seat || seat.weight < 1 || !at || Math.abs(at.x) > 55 || Math.abs(at.z) > 3) continue;
        expect(at.z).toBeGreaterThan(CROWD_MOTION.sitEdgeOffset - 0.05);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    crowd.panicAt(0, 0, 1e6, 3);
    for (let step = 0; step < 30 * 4; step++) crowd.update(DT, 0, 0, NO_THREATS);
    for (let i = 0; i < crowd.count; i++) {
      expect(Math.abs(crowd.laneAt(i)?.lat ?? 0)).toBeLessThanOrEqual(CROWD_MOTION.laneMax + 1e-9);
    }
  });

  it('never seats anyone on a footway or crosswalk path (only sidewalks along a road)', () => {
    for (const walkKind of [1, 2]) {
      const { crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)], { walkKind });
      for (let step = 0; step < 30 * 40; step++) {
        crowd.update(DT, 0, 0, NO_THREATS);
        expect(crowd.seatedCount).toBe(0);
      }
    }
  });

  it('stands a sitter up (stool gone) before raising its hands when a gun is aimed at it', () => {
    const { batch, crowd } = seatCrowd(5, (b) => [humanKind(b, SITTER)]);
    runUntilSeated(crowd, 1);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    let index = -1;
    for (let i = 0; i < crowd.count; i++) if ((crowd.seatedAt(i)?.weight ?? 0) >= 1) index = i;
    expect(index).toBeGreaterThanOrEqual(0);
    const at = crowd.standingAt(index);
    const stools = crowd.stoolCount;
    crowd.threaten(index, (at?.x ?? 0) + 6, at?.z ?? 0, 1);
    expect(crowd.handsUp(index)).toBe(true);
    crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.seatedAt(index)).toBeNull();
    // Its stool is gone (people close by may have run off theirs too).
    expect(crowd.stoolCount).toBeLessThan(stools);
    expect(crowd.stoolCount).toBe(crowd.seatedCount);
    expect(decodeGait(batch.params.getZ(index)).pose).toBe('handsUp');
    expect(batch.transform.getY(index)).toBeCloseTo(0, 6);
  });
});

describe('hands up and traffic', () => {
  it('drops the hands to dodge a car coming at them instead of standing frozen in its path', () => {
    const batch = newBatch(4);
    const crowd = streetCrowd((b) => humanKind(b, { idleChance: 0 }), 5, batch);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const at = crowd.standingAt(0);
    crowd.threaten(0, (at?.x ?? 0) + 6, (at?.z ?? 0) + 3, 1);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.handsUp(0)).toBe(true);
    const before = crowd.standingAt(0);
    const car = new PointList(1);
    car.push((before?.x ?? 0) - 6, before?.z ?? 0, 10, 0);
    crowd.update(DT, 0, 0, car);
    expect(crowd.handsUp(0)).toBe(false);
    for (let step = 0; step < 10; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const after = crowd.standingAt(0);
    expect(Math.hypot((after?.x ?? 0) - (before?.x ?? 0), (after?.z ?? 0) - (before?.z ?? 0))).toBeGreaterThan(0.5);
  });
});

describe('a living crowd', () => {
  it('fills the bazaar by day, the city in the evening, empties late at night and brings families out after dark', () => {
    expect(() => CrowdScheduleSchema.parse(CROWD_SCHEDULE)).not.toThrow();
    expect(crowdLevel(12, true).people).toBeGreaterThan(crowdLevel(12, false).people);
    expect(crowdLevel(19, false).people).toBeGreaterThan(crowdLevel(12, false).people);
    expect(crowdLevel(3, true).people).toBeLessThan(0.4);
    expect(crowdLevel(3, false).people).toBeLessThan(0.4);
    expect(crowdLevel(20, false).groups).toBeGreaterThan(crowdLevel(9, false).groups);
    // Wraps across midnight without a jump.
    expect(Math.abs(crowdLevel(23.99, false).people - crowdLevel(0.01, false).people)).toBeLessThan(0.02);
  });

  it('never runs across the road in a panic, though it crosses calmly otherwise', () => {
    const nav = new NavWorld();
    nav.add('kerb', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([0, 0, 0, 20, 0, 0, 20, 0, 10, 0, 0, 10]),
      edges: [],
      walks: [
        { pointStart: 0, pointCount: 2, density: 255, kind: 0 },
        { pointStart: 2, pointCount: 2, density: 255, kind: 0 },
      ],
    });
    const crossings = (panic: boolean): number => {
      const crowd = new WalkerCrowd(
        nav,
        [humanKind(newBatch(4), { idleChance: 0, speed: [1.4, 1.4] })],
        { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
        5,
      );
      crowd.target = 1;
      crowd.update(DT, 10, 5, NO_THREATS);
      if (panic) crowd.panicAt(10, -40, 1e3, 1e3);
      let walk = crowd.laneAt(0)?.walk;
      let n = 0;
      for (let step = 0; step < 60 / DT; step++) {
        crowd.update(DT, 10, 5, NO_THREATS);
        const now = crowd.laneAt(0)?.walk;
        if (now !== walk) n++;
        walk = now;
      }
      return n;
    };
    expect(crossings(false)).toBeGreaterThan(0);
    expect(crossings(true)).toBe(0);
  });

  it('glances at the player walking past, briefly, then goes back to its business', () => {
    const nav = new NavWorld();
    nav.add('far', {
      originX: 0,
      originZ: 0,
      points: Float32Array.from([300, 0, 0, 340, 0, 0]),
      edges: [],
      walks: [{ pointStart: 0, pointCount: 2, density: 255, kind: 0 }],
    });
    const crowd = new WalkerCrowd(
      nav,
      [humanKind(newBatch(4), { idleChance: 1 })],
      { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
      3,
    );
    crowd.target = 1;
    crowd.update(DT, 320, 0, NO_THREATS);
    const at = crowd.standingAt(0);
    if (!at) throw new Error('no walker');
    const person: PersonThreat = { x: at.x, z: at.z + 3, vx: 0, vz: 0, armed: false };
    const offPerson = (): number => {
      const now = crowd.standingAt(0);
      if (!now) throw new Error('walker gone');
      return Math.abs(angleDelta(now.yaw, Math.atan2(-(person.x - now.x), -(person.z - now.z))));
    };
    const before = offPerson();
    for (let t = 0; t < 1; t += DT) crowd.update(DT, 320, 0, NO_THREATS, person);
    expect(before).toBeGreaterThan(0.5);
    expect(offPerson()).toBeLessThan(0.1);
    for (let t = 0; t < CROWD_MOTION.glanceSeconds + 1.5; t += DT) crowd.update(DT, 320, 0, NO_THREATS, person);
    expect(offPerson()).toBeGreaterThan(0.3);
  });
});

describe('idle spots and calm flee', () => {
  it('lines people up either side of a spot, never off the pavement corridor', () => {
    expect(spotStand(0, 2.5, 1.1, 0.6)).toEqual({ along: 0, lat: 0.6 });
    expect(spotStand(1, -0.3, 1.1, 0.6)).toEqual({ along: 1.1, lat: -0.3 });
    expect(spotStand(2, -3, 1.1, 0.6)).toEqual({ along: -1.1, lat: -0.6 });
  });

  it('stops passers-by at an open stall up to its cap, on the pavement, and sends them off when it closes', () => {
    const batch = newBatch(128);
    const crowd = makeCrowd(60, 5, (b) => [humanKind(b, { idleChance: 0 })], batch);
    const spot = { x: 20, z: 2, open: true, shop: false };
    crowd.spots = [spot];
    let most = 0;
    for (let step = 0; step < 3000; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      most = Math.max(most, crowd.spotPeople(0));
      expect(crowd.spotPeople(0)).toBeLessThanOrEqual(CROWD_MOTION.stallPeople);
      for (const p of crowd.spotStanders()) {
        expect(Math.abs(p.lat)).toBeLessThanOrEqual(CROWD_MOTION.sitEdgeOffset + 1e-6);
        expect(Math.hypot(p.x - spot.x, p.z - spot.z)).toBeLessThan(CROWD_MOTION.spotGap * 2 + 2.5);
      }
    }
    expect(most).toBeGreaterThan(0);
    crowd.spots = [{ ...spot, open: false }];
    crowd.update(DT, 0, 0, NO_THREATS);
    expect(crowd.spotPeople(0)).toBe(0);
    expect(crowd.integrityError()).toBeNull();
  });

  it('a greeted shopkeeper keeps facing the street and nods; personAt tracks them', () => {
    const batch = newBatch(128);
    const crowd = makeCrowd(60, 5, (b) => [humanKind(b, { idleChance: 0 })], batch);
    const spot = { x: 20, z: 2, open: true, shop: true };
    crowd.spots = [spot];
    const near = Array.from({ length: 8 }, () => ({
      uid: 0,
      x: 0,
      y: 0,
      z: 0,
      child: false,
      follower: false,
      calm: false,
      scared: false,
      shop: false,
    }));
    let keeper: (typeof near)[number] | undefined;
    for (let step = 0; step < 3000 && !keeper; step++) {
      crowd.update(DT, 0, 0, NO_THREATS);
      const n = crowd.peopleNear(spot.x, spot.z, 4, near);
      keeper = near.slice(0, n).find((p) => p.shop);
    }
    expect(keeper).toBeDefined();
    const uid = keeper?.uid ?? -1;
    const index = Array.from({ length: crowd.count }, (_, i) => crowd.standingAt(i)).findIndex(
      (w) => w !== null && w.x === keeper?.x && w.z === keeper?.z,
    );
    for (let step = 0; step < 40; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const yaw = crowd.standingAt(index)?.yaw ?? NaN;
    const player = { x: spot.x + 2, z: spot.z - 2, vx: 0, vz: 0, armed: false };
    expect(crowd.greet(uid, 3)).toBe(true);
    let minPitch = 0;
    for (let step = 0; step < 40; step++) {
      crowd.update(DT, 0, 0, NO_THREATS, player);
      for (let i = 0; i < 128; i++) minPitch = Math.min(minPitch, batch.params.getW(i));
    }
    expect(minPitch).toBeLessThan(-0.05);
    expect(crowd.standingAt(index)?.yaw).toBeCloseTo(yaw, 3);
    const at = { x: 0, y: 0, z: 0 };
    expect(crowd.personAt(uid, at)).toBe(true);
    expect(at.x).toBe(crowd.standingAt(index)?.x);
    expect(crowd.personAt(-5, at)).toBe(false);
  });

  it('walks briskly away from distant danger and runs from close danger', () => {
    expect(calmFlee(50, 60, 0.6)).toBe(true);
    expect(calmFlee(20, 60, 0.6)).toBe(false);
    const batch = newBatch(128);
    const crowd = makeCrowd(60, 9, (b) => [humanKind(b, { idleChance: 0 })], batch);
    const radius = 120;
    const share = CROWD_MOTION.calmFleeShare;
    const before = Array.from({ length: crowd.count }, (_, i) => crowd.standingAt(i));
    crowd.panicAt(-60, 30, radius, 10);
    const near: number[] = [];
    const far: number[] = [];
    const dist = before.map((p) => (p ? Math.hypot(p.x + 60, p.z - 30) : 0));
    for (let step = 0; step < 15; step++) crowd.update(DT, 0, 0, NO_THREATS);
    const mid = before.map((p, i) => crowd.standingAt(i) ?? p);
    for (let step = 0; step < 30; step++) crowd.update(DT, 0, 0, NO_THREATS);
    mid.forEach((p, i) => {
      const q = crowd.standingAt(i);
      if (!p || !q || dist[i]! > radius) return;
      const v = Math.hypot(q.x - p.x, q.z - p.z);
      (dist[i]! > radius * share ? far : near).push(v);
    });
    const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
    expect(near.length).toBeGreaterThan(3);
    expect(far.length).toBeGreaterThan(3);
    expect(median(far)).toBeLessThan(3);
    expect(median(near)).toBeGreaterThan(3.4);
  });
});

describe('mostAway', () => {
  it('takes the heading that leads furthest from the danger, never back toward it', () => {
    // Danger is to the west (away = +x): back toward it (-x), a side street north, and one east.
    expect(
      mostAway(1, 0, [
        [-1, 0],
        [0, 1],
        [0.8, 0.6],
      ]),
    ).toBe(2);
    expect(mostAway(1, 0, [])).toBe(-1);
  });
});
