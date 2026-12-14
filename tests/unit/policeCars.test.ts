import { BoxGeometry, MeshBasicMaterial } from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { POLICE_CARS } from '../../src/content/policeCars';
import { PointList } from '../../src/engine/core/PointGrid';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { Physics } from '../../src/engine/physics/Physics';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { TRAFFIC_MODEL_DIMENSIONS } from '../../src/game/factories/createTrafficVehicleGeometry';
import { livePursuit, resetPursuit } from '../../src/game/features/policeCars';
import {
  pursuerRoles,
  pursuitSpeed,
  roadblockGap,
  roadblockLaterals,
  spawnAllowed,
  type PoliceRole,
} from '../../src/game/systems/policeCarMath';
import { plateFor } from '../../src/game/world/TrafficPlates';
import { mulberry32 } from '../../src/game/world/dressingPlacement';
import {
  TrafficSystem,
  policeColors,
  type PlayerThreat,
  type TrafficModel,
} from '../../src/game/systems/TrafficSystem';

const P = POLICE_CARS;
const CAR = TRAFFIC_MODEL_DIMENSIONS.sedan.length;

describe('police car rules (G14)', () => {
  it('sends 1 car at level one up to 4 at level five, tail first, none at level zero', () => {
    const out: PoliceRole[] = [];
    expect(pursuerRoles(0, P, out)).toEqual([]);
    expect(pursuerRoles(1, P, out)).toEqual(['tail']);
    expect(pursuerRoles(2, P, out)).toEqual(['tail', 'cutoff']);
    expect(pursuerRoles(5, P, out)).toEqual(['tail', 'cutoff', 'tail', 'cutoff']);
  });

  it('matches the player a little faster, capped, and never crawls from afar', () => {
    expect(pursuitSpeed(20, 10, P)).toBeCloseTo(20 * 1.08 + 3);
    expect(pursuitSpeed(60, 10, P)).toBe(P.maxSpeed);
    expect(pursuitSpeed(0, 10, P)).toBe(P.speedBonus);
    expect(pursuitSpeed(0, 200, P)).toBe(P.approach);
  });

  it('spawns only inside the band and outside the player view', () => {
    // Player at the origin facing +x.
    expect(spawnAllowed(0, 0, 1, 0, -200, 0, P)).toBe(true);
    expect(spawnAllowed(0, 0, 1, 0, 200, 0, P)).toBe(false);
    expect(spawnAllowed(0, 0, 1, 0, -100, 0, P)).toBe(false);
    expect(spawnAllowed(0, 0, 1, 0, -300, 0, P)).toBe(false);
    expect(spawnAllowed(0, 0, 0, 0, 0, 220, P)).toBe(true);
  });

  it('always leaves a drivable lane through a roadblock, or places none', () => {
    const width = TRAFFIC_MODEL_DIMENSIONS.sedan.width;
    for (const lanes of [1, 2, 3]) {
      for (let w = 4; w <= 30; w += 0.5) {
        const l = roadblockLaterals(w, lanes, CAR, width, P.blockGap);
        if (!l) {
          expect(w).toBeLessThan(CAR + P.blockGap);
          continue;
        }
        expect(l.length).toBeLessThanOrEqual(2);
        expect(roadblockGap(w, CAR, l)).toBeGreaterThanOrEqual(P.blockGap);
        for (const c of l) expect(Math.abs(c) + CAR / 2).toBeLessThanOrEqual(w / 2 + 1e-9);
        // With a car at each kerb, the inner lane of each side (its centre and a car's half width) stays clear.
        if (l.length === 2) expect(w / 2 - CAR).toBeGreaterThanOrEqual(w / (4 * lanes) + width / 2);
      }
    }
    expect(roadblockLaterals(20, 2, CAR, width, P.blockGap)?.length).toBe(2);
    expect(roadblockLaterals(16, 1, CAR, width, P.blockGap)?.length).toBe(1);
  });
});

interface CarView {
  x: number;
  z: number;
  dx: number;
  dz: number;
  speed: number;
  chase: { role: PoliceRole } | null;
}
type Internals = { cars: CarView[] };

function makeModel(capacity = 16): TrafficModel {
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

const edge = (a: number, b: number, pointStart: number, cls = 3, width = 7, lanes = 1) => ({
  a,
  b,
  pointStart,
  pointCount: 2,
  cls,
  lanes,
  width,
  speedKmh: 40,
});

/** n × n junctions `step` m apart: a city grid of two-way roads. */
function grid(n: number, step: number): NavWorld {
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
  world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [] });
  return world;
}

/** One straight arterial (20 m wide, two lanes each way) along +x, split into 100 m edges. */
function arterial(): NavWorld {
  const points: number[] = [];
  const edges: ReturnType<typeof edge>[] = [];
  for (let i = 0; i < 12; i++) {
    edges.push(edge(i + 1, i + 2, points.length / 3, 1, 20, 2));
    points.push(i * 100, 0, 0, (i + 1) * 100, 0, 0);
  }
  const world = new NavWorld();
  world.add('k', { originX: 0, originZ: 0, points: Float32Array.from(points), edges, walks: [] });
  return world;
}

function driver(x: number, z: number, vx: number, vz: number): PlayerThreat {
  const yaw = vx === 0 && vz === 0 ? 0 : Math.atan2(-vx, -vz);
  return { x, z, vx, vz, yaw, halfLength: 2.28, halfWidth: 0.9 };
}

describe('patrol cars on the lane graph', () => {
  let physics: Physics;
  const walkers = new PointList(4);
  beforeAll(async () => {
    physics = await Physics.create();
  });
  afterEach(() => {
    livePursuit.level = 0;
    livePursuit.quietAt = null;
    resetPursuit();
  });

  function system(nav: NavWorld, capacity = 16): { traffic: TrafficSystem; cars: CarView[] } {
    const traffic = new TrafficSystem(nav, physics, [makeModel(capacity)], {
      spawnMin: 0,
      spawnMax: 1000,
      despawn: 5000,
    });
    traffic.target = 0;
    return { traffic, cars: (traffic as unknown as Internals).cars };
  }

  function police(cars: CarView[]): CarView[] {
    return cars.filter((c) => c.chase !== null);
  }

  it('comes from out of view and closes in on a stopped player through the grid', () => {
    const { traffic, cars } = system(grid(12, 40));
    livePursuit.quietAt = () => false;
    livePursuit.level = 2;
    const me = driver(20, 0, 0, 0);
    let first: CarView | undefined;
    let closest = Infinity;
    for (let t = 0; t < 90; t += 1 / 30) {
      traffic.update(1 / 30, me.x, me.z, me, walkers);
      const p = police(cars);
      if (!first && p[0]) {
        first = p[0];
        const d = Math.hypot(first.x - me.x, first.z - me.z);
        expect(d).toBeGreaterThanOrEqual(P.spawnMin - 1);
        expect(d).toBeLessThanOrEqual(P.spawnMax + 1);
      }
      for (const c of p) closest = Math.min(closest, Math.hypot(c.x - me.x, c.z - me.z));
    }
    expect(police(cars).length).toBe(2);
    expect(closest).toBeLessThan(30);
    traffic.dispose();
  });

  it('never drives through ordinary traffic: no pursuer ever overlaps a civilian car', () => {
    const { traffic, cars } = system(grid(12, 40), 64);
    traffic.target = 50;
    livePursuit.quietAt = () => false;
    const me = driver(220, 220, 0, 0);
    let overlaps = 0;
    let pursued = 0;
    for (let t = 0; t < 120; t += 1 / 30) {
      livePursuit.level = t > 5 ? 3 : 0;
      traffic.update(1 / 30, me.x, me.z, me, walkers);
      for (const a of police(cars)) {
        if (a.chase?.role === 'block') continue;
        pursued++;
        for (const b of cars) {
          if (b === a || b.chase) continue;
          const rx = b.x - a.x;
          const rz = b.z - a.z;
          // Body boxes overlap: closer than a car length along and a car width across the pursuer.
          if (Math.abs(rx * a.dx + rz * a.dz) < 4.4 && Math.abs(rx * a.dz - rz * a.dx) < 1.75) overlaps++;
        }
      }
    }
    expect(pursued).toBeGreaterThan(0);
    expect(cars.length - police(cars).length).toBeGreaterThan(30);
    expect(overlaps).toBe(0);
    traffic.dispose();
  }, 60_000);

  it('searches the last seen spot, not the hidden player, while nobody sees them', () => {
    const { traffic, cars } = system(grid(12, 40));
    livePursuit.quietAt = () => false;
    livePursuit.level = 2;
    livePursuit.searching = true;
    livePursuit.lkpX = 320;
    livePursuit.lkpZ = 320;
    const me = driver(100, 0, 0, 0);
    let nearMe = Infinity;
    for (let t = 0; t < 60; t += 1 / 30) {
      traffic.update(1 / 30, me.x, me.z, me, walkers);
      for (const c of police(cars)) nearMe = Math.min(nearMe, Math.hypot(c.x - me.x, c.z - me.z));
    }
    const p = police(cars);
    expect(p.length).toBeGreaterThan(0);
    for (const c of p) expect(Math.hypot(c.x - 320, c.z - 320)).toBeLessThan(80);
    expect(nearMe).toBeGreaterThan(100);
    traffic.dispose();
  });

  it('places nothing without the quiet-zone test or inside a quiet zone', () => {
    const { traffic, cars } = system(grid(12, 40));
    livePursuit.level = 3;
    const me = driver(20, 0, 0, 0);
    for (let t = 0; t < 10; t += 1 / 30) traffic.update(1 / 30, me.x, me.z, me, walkers);
    expect(police(cars)).toHaveLength(0);
    livePursuit.quietAt = () => true;
    for (let t = 0; t < 10; t += 1 / 30) traffic.update(1 / 30, me.x, me.z, me, walkers);
    expect(police(cars)).toHaveLength(0);
    traffic.dispose();
  });

  it('gives up when the heat is gone: every car drives off and is dropped out of reach', () => {
    const { traffic, cars } = system(grid(12, 40));
    livePursuit.quietAt = () => false;
    livePursuit.level = 2;
    const me = driver(20, 0, 0, 0);
    for (let t = 0; t < 20; t += 1 / 30) traffic.update(1 / 30, me.x, me.z, me, walkers);
    expect(police(cars).length).toBeGreaterThan(0);
    livePursuit.level = 0;
    traffic.update(1 / 30, me.x, me.z, me, walkers);
    for (const c of police(cars)) expect(c.chase?.role).toBe('leave');
    expect(livePursuit.nearest).toBe(Infinity);
    const far = driver(440, 440, 0, 0);
    for (let t = 0; t < 2; t += 1 / 30) traffic.update(1 / 30, far.x, far.z, far, walkers);
    expect(police(cars)).toHaveLength(0);
    traffic.dispose();
  });

  it('blocks the arterial ahead at level three, with a gap, never in a quiet zone', () => {
    const quietFrom = 280;
    const quietTo = 340;
    for (const quiet of [false, true]) {
      const { traffic, cars } = system(arterial());
      livePursuit.quietAt = (x) => quiet && x > quietFrom && x < quietTo;
      livePursuit.level = 3;
      const me = driver(20, 0, 20, 0);
      let blocks: CarView[] = [];
      for (let t = 0; t < 5 && blocks.length === 0; t += 1 / 30) {
        traffic.update(1 / 30, me.x, me.z, me, walkers);
        blocks = police(cars).filter((c) => c.chase?.role === 'block');
      }
      expect(blocks).toHaveLength(2);
      const [a, b] = blocks as [CarView, CarView];
      expect(Math.abs(a.x - b.x)).toBeLessThan(0.01);
      expect(a.x - me.x).toBeGreaterThanOrEqual(P.blockMin);
      expect(a.x - me.x).toBeLessThanOrEqual(P.blockMax);
      // Across a 20 m road, nose to the kerbs: the free width between them is at least the gap.
      expect(Math.abs(a.z - b.z) - CAR).toBeGreaterThanOrEqual(P.blockGap - 0.01);
      if (quiet) for (const c of blocks) expect(c.x <= quietFrom || c.x >= quietTo).toBe(true);
      // A crash that bounces the player backwards does not lift it; driving past it does.
      const back = driver(20, 0, -3, 0);
      for (let t = 0; t < 2; t += 1 / 30) traffic.update(1 / 30, back.x, back.z, back, walkers);
      expect(police(cars).filter((c) => c.chase?.role === 'block')).toHaveLength(2);
      const past = driver(a.x + P.blockPassed + 80, 0, 20, 0);
      for (let t = 0; t < 1; t += 1 / 30) traffic.update(1 / 30, past.x, past.z, past, walkers);
      // The old block is gone (a new one may already stand further ahead).
      const left = police(cars).filter((c) => c.chase?.role === 'block');
      for (const c of left) expect(c.x).toBeGreaterThan(past.x);
      traffic.dispose();
    }
  });
});

describe('police plates', () => {
  it('gives patrol cars different plates', () => {
    const rnd = mulberry32(7);
    const plates = new Set(
      Array.from({ length: 20 }, () => plateFor(policeColors(0x1a2b3c, 0xffffff, rnd)[0] ?? 0, 12)),
    );
    expect(plates.size).toBeGreaterThan(5);
  });
});
