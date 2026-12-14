import { BufferGeometry, Group, MeshBasicMaterial, MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { PointList } from '../../src/engine/core/PointGrid';
import type { Projection } from '../../src/engine/geo/projection';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import type { Physics } from '../../src/engine/physics/Physics';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { WEAPONS } from '../../src/content/combat';
import { Combat, type CombatContext } from '../../src/game/combat/Combat';
import type { OnFootPlayer } from '../../src/game/player/OnFootPlayer';
import type { PlayerProgress } from '../../src/game/state/PlayerProgress';
import type { CityLife } from '../../src/game/systems/CityLife';
import { WalkerCrowd, type WalkerKind } from '../../src/game/systems/WalkerCrowd';
import type { GameAudio } from '../../src/game/systems/VehicleAudio';

const projection = {
  toLocal: (lat: number, lon: number) => ({ x: lon * 1000 + 1e6, z: -lat * 1000 - 1e6 }),
} as unknown as Projection;

function kind(overrides: Partial<WalkerKind>): WalkerKind {
  return {
    batch: new InstanceBatch(new BufferGeometry(), new MeshBasicNodeMaterial(), 4),
    colors: () => [0, 0, 0, 0, 0, 0, 0, 0],
    speed: [1, 1.6],
    scale: [1, 1],
    stride: 1.4,
    idleChance: 1,
    lateral: 0,
    fleeSpeed: 3.2,
    height: 1.75,
    immune: false,
    health: 1e6,
    bodySeconds: 25,
    fall: 'back',
    ...overrides,
  };
}

/** One walker standing still on a street, and a player 3 m away aiming at its chest. */
function setup(overrides: Partial<WalkerKind> = {}) {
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
    [kind(overrides)],
    { spawnMin: 0, spawnMax: 1e6, despawn: 1e6, pickKind: () => 0, groupChance: 0 },
    5,
  );
  crowd.target = 1;
  crowd.update(1 / 30, 0, 0, new PointList());
  const at = crowd.standingAt(0);
  if (!at) throw new Error('no walker');
  const life = {
    panicAt: () => undefined,
    peds: crowd,
    animals: { hit: () => null, damage: () => null, standingAt: () => null },
  } as unknown as CityLife;
  const audio = {
    gunshot: () => undefined,
    bulletImpact: () => undefined,
    reload: () => undefined,
    dryFire: () => undefined,
  } as unknown as GameAudio;
  const physics = {
    rapier: { Ray: class {}, ShapeType: { Capsule: 1 } },
    world: { castRay: () => null },
  } as unknown as Physics;
  const combat = new Combat(
    physics,
    life,
    audio,
    { walkList: () => [] } as unknown as NavWorld,
    projection,
    new Group(),
    new MeshBasicMaterial(),
    { cash: 0, addCash: () => undefined } as unknown as PlayerProgress,
  );
  const position = new Vector3(at.x - 3, at.y, at.z);
  const player = {
    position,
    yaw: 0,
    moving: false,
    character: { body: undefined },
    muzzle: (_w: unknown, out: Vector3) => out.set(position.x, position.y + 1.35, position.z),
  } as unknown as OnFootPlayer;
  // Third-person camera 2.5 m behind the player, looking at the walker's chest.
  const eye = { x: position.x - 2.5, y: at.y + 1.8, z: at.z };
  const target = { x: at.x, y: at.y + 1.2, z: at.z };
  const len = Math.hypot(target.x - eye.x, target.y - eye.y);
  const ctx: CombatContext = {
    armed: true,
    player,
    position,
    speed: 0,
    crouched: false,
    eye,
    look: { x: (target.x - eye.x) / len, y: (target.y - eye.y) / len, z: 0 },
    listener: { x: 0, z: 0, yaw: 0 },
  };
  return { combat, ctx };
}

const fire = (c: Combat, ctx: CombatContext, aiming: boolean) =>
  (c as unknown as { fire(ctx: CombatContext, aiming: boolean): void }).fire(ctx, aiming);

describe('guns hit a standing adult at point-blank', () => {
  for (const def of WEAPONS.filter((w) => !w.melee)) {
    for (const aiming of [true, false]) {
      it(`${def.id} ${aiming ? 'aimed' : 'from the hip'}`, () => {
        const { combat, ctx } = setup();
        combat.arsenal.select(def.id);
        let hits = 0;
        const shots = 100;
        for (let i = 0; i < shots; i++) {
          const before = combat.hitsDealt;
          fire(combat, ctx, aiming);
          if (combat.hitsDealt > before) hits++;
        }
        // Spread cones (<= 5.5 deg) at 3 m stay well inside a 0.26 m capsule, except the shotgun's wide hip cone.
        expect(hits).toBeGreaterThanOrEqual(def.id === 'shotgun' ? 90 : 95);
      });
    }
  }

  it('never hits a child', () => {
    const { combat, ctx } = setup({ immune: true, height: 1.1 });
    combat.arsenal.select('smg');
    for (let i = 0; i < 50; i++) fire(combat, ctx, true);
    expect(combat.hitsDealt).toBe(0);
  });
});
