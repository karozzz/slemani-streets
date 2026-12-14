import { Group, MeshBasicMaterial, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { HEAT_RULES } from '../../src/content/combat';
import type { Projection } from '../../src/engine/geo/projection';
import type { NavWorld } from '../../src/engine/nav/NavWorld';
import type { Physics } from '../../src/engine/physics/Physics';
import { Combat, type CombatContext, type WeaponIntent } from '../../src/game/combat/Combat';
import type { OnFootPlayer } from '../../src/game/player/OnFootPlayer';
import type { PlayerProgress } from '../../src/game/state/PlayerProgress';
import type { CityLife } from '../../src/game/systems/CityLife';
import type { Suspect } from '../../src/game/systems/Police';
import type { GameAudio } from '../../src/game/systems/VehicleAudio';

/** Puts every landmark (and its no-weapon zone) about a thousand kilometres from the origin where the tests stand. */
const projection = {
  toLocal: (lat: number, lon: number) => ({ x: lon * 1000 + 1e6, z: -lat * 1000 - 1e6 }),
} as unknown as Projection;

/** A crowd with a bystander always in earshot (so gunfire is witnessed) and nobody in the line of fire. */
function makeCombat() {
  const shots = { count: 0 };
  const audio = {
    gunshot: () => shots.count++,
    bulletImpact: () => undefined,
    reload: () => undefined,
    dryFire: () => undefined,
  } as unknown as GameAudio;
  const life = {
    panicAt: () => undefined,
    peds: {
      hit: () => null,
      damage: () => null,
      anyWithin: () => true,
      standingAt: () => null,
    },
    animals: { hit: () => null, damage: () => null, standingAt: () => null },
  } as unknown as CityLife;
  const nav = { walkList: () => [] } as unknown as NavWorld;
  const physics = {
    rapier: { Ray: class {}, ShapeType: { Capsule: 1 } },
    world: { castRay: () => null },
  } as unknown as Physics;
  const progress = { cash: 0, addCash: () => undefined } as unknown as PlayerProgress;
  const combat = new Combat(physics, life, audio, nav, projection, new Group(), new MeshBasicMaterial(), progress);
  return { combat, shots };
}

function context(armed = true): CombatContext {
  const position = new Vector3(0, 0, 0);
  const player = {
    position,
    yaw: 0,
    moving: false,
    character: { body: undefined },
    muzzle: (_w: unknown, out: Vector3) => out.set(0, 1.35, 0),
  } as unknown as OnFootPlayer;
  return {
    armed,
    player,
    position,
    speed: 0,
    crouched: false,
    eye: { x: 0, y: 1.6, z: 0 },
    look: { x: 1, y: 0, z: 0 },
    listener: { x: 0, z: 0, yaw: 0 },
  };
}

const idle: WeaponIntent = {
  trigger: false,
  aiming: false,
  reload: false,
  slot: 0,
  cycle: 0,
  holster: false,
  pick: null,
};
const pull: WeaponIntent = { ...idle, trigger: true };

/** Selects a weapon slot and waits out the switch delay. */
function draw(combat: Combat, slot: number): void {
  combat.step(0.5, { ...idle, slot }, context());
}

describe('Combat: a buffered press dies with the right to fire', () => {
  it('does not fire, flash or report gunfire when a queued press meets a state where the player cannot shoot', () => {
    const { combat, shots } = makeCombat();
    draw(combat, 1);
    combat.step(1 / 60, pull, context());
    expect(shots.count).toBe(1);
    expect(combat.heat.points).toBe(HEAT_RULES.points.gunfire);
    combat.step(1 / 60, idle, context());
    // Second click inside the pistol's cooldown: buffered, not fired.
    combat.step(1 / 60, pull, context());
    expect(shots.count).toBe(1);
    // The player can no longer shoot (zone, knocked out, car); the cooldown runs out within the buffer window.
    combat.step(0.3, idle, context(false));
    expect(shots.count).toBe(1);
    // Able again: the stale press is gone.
    combat.step(0.3, idle, context());
    combat.step(0.3, idle, context());
    expect(shots.count).toBe(1);
    expect(combat.heat.points).toBe(HEAT_RULES.points.gunfire);
  });

  it('still fires a buffered press while the player can shoot', () => {
    const { combat, shots } = makeCombat();
    draw(combat, 1);
    combat.step(1 / 60, pull, context());
    combat.step(1 / 60, idle, context());
    combat.step(1 / 60, pull, context());
    combat.step(0.3, idle, context());
    expect(shots.count).toBe(2);
  });
});

describe('Combat: one shotgun blast is one crime per person', () => {
  /** Stubs the police so every pellet strikes one of `victims` officers; an officer dies on their `killOn`th hit. */
  function stubPolice(combat: Combat, victims: number, killOn: number): number[] {
    const hits = new Array<number>(victims).fill(0);
    let next = 0;
    combat.police.hit = (_o, _d, maxDist) =>
      maxDist < 5 ? null : { index: next++ % victims, distance: 5, headshot: false, x: 5, z: 0 };
    combat.police.damage = (index) => {
      hits[index] = (hits[index] ?? 0) + 1;
      return { x: 5, y: 0, z: 0, killed: (hits[index] ?? 0) >= killOn };
    };
    return hits;
  }

  it('files the worst outcome once (a kill over the wounds) plus the gunfire', () => {
    const { combat } = makeCombat();
    draw(combat, 3);
    const hits = stubPolice(combat, 1, 5);
    combat.step(1 / 60, pull, context());
    expect(hits[0]).toBe(8);
    expect(combat.heat.points).toBe(HEAT_RULES.points.copMurder + HEAT_RULES.points.gunfire);
  });

  it('files a single assault when the officer survives the blast', () => {
    const { combat } = makeCombat();
    draw(combat, 3);
    stubPolice(combat, 1, 99);
    combat.step(1 / 60, pull, context());
    expect(combat.heat.points).toBe(HEAT_RULES.points.copAssault + HEAT_RULES.points.gunfire);
  });

  it('files one crime for each of two officers hit by the same blast', () => {
    const { combat } = makeCombat();
    draw(combat, 3);
    const hits = stubPolice(combat, 2, 99);
    combat.step(1 / 60, pull, context());
    expect(hits).toEqual([4, 4]);
    expect(combat.heat.points).toBe(2 * HEAT_RULES.points.copAssault + HEAT_RULES.points.gunfire);
  });
});

describe('Combat: raised fists are not a drawn gun', () => {
  function watchSuspect(combat: Combat): { armed: boolean | undefined } {
    const seen = { armed: undefined as boolean | undefined };
    combat.police.update = (_dt, _level, s: Suspect) => {
      seen.armed = s.armed;
      return false;
    };
    return seen;
  }
  const aim: WeaponIntent = { ...idle, aiming: true };

  it('does not make police take cover from fists', () => {
    const { combat } = makeCombat();
    const seen = watchSuspect(combat);
    combat.step(0.1, aim, context());
    expect(combat.weaponRaised).toBe(true);
    expect(seen.armed).toBe(false);
  });

  it('still shows a raised gun', () => {
    const { combat } = makeCombat();
    const seen = watchSuspect(combat);
    draw(combat, 1);
    combat.step(0.1, aim, context());
    expect(seen.armed).toBe(true);
  });
});

describe('Combat: being knocked out is not an escape', () => {
  /** Level 1 seen far away: unseen outside the search circle the escape timer runs 3x, ending before the knock-out. */
  function wanted(combat: Combat): void {
    combat.heat.report('gunfire', true, 5000, 5000);
    expect(combat.heat.level).toBe(1);
  }

  it('counts the escape when the player is on their feet', () => {
    const { combat } = makeCombat();
    wanted(combat);
    for (let i = 0; i < 40; i++) combat.step(0.1, idle, context());
    expect(combat.heat.level).toBe(0);
    expect(combat.escapes).toBe(1);
  });

  it('does not count the search timer running out while knocked out', () => {
    const { combat } = makeCombat();
    wanted(combat);
    combat.takeDamage(10_000);
    expect(combat.isKnockedOut).toBe(true);
    for (let i = 0; i < 40; i++) combat.step(0.1, idle, context());
    expect(combat.heat.level).toBe(0);
    expect(combat.escapes).toBe(0);
  });
});

describe('Combat: the police name a crime themselves', () => {
  it('raises the heat to the level a refused stop or a rammed patrol car asks for', () => {
    const { combat } = makeCombat();
    combat.heat.report('gunfire', true, 5000, 5000);
    expect(combat.heat.level).toBe(1);
    let asked = 2;
    combat.police.takeEscalation = () => {
      const level = asked;
      asked = 0;
      return level;
    };
    combat.step(0.1, idle, context());
    expect(combat.heat.level).toBe(2);
  });
});

describe('Combat: settled heat is not an escape', () => {
  it('flags a settled heat for the HUD until the heat rises again', () => {
    const { combat } = makeCombat();
    combat.heat.report('gunfire', true, 5000, 5000);
    combat.settleHeat();
    expect(combat.heat.level).toBe(0);
    expect(combat.hud(false, false).settled).toBe(true);
    combat.heat.report('gunfire', true, 5000, 5000);
    combat.step(0.1, idle, context());
    expect(combat.hud(false, false).settled).toBe(false);
  });
});
