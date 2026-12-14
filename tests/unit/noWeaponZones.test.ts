import { Group, MeshBasicMaterial, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../../src/content/landmarks';
import type { Projection } from '../../src/engine/geo/projection';
import type { NavWorld } from '../../src/engine/nav/NavWorld';
import type { Physics } from '../../src/engine/physics/Physics';
import { Combat, type CombatContext, type WeaponIntent } from '../../src/game/combat/Combat';
import { insideZone, radiusOutsideZones, rayZoneEntry, type NoWeaponZone } from '../../src/game/combat/noWeaponZones';
import type { OnFootPlayer } from '../../src/game/player/OnFootPlayer';
import type { PlayerProgress } from '../../src/game/state/PlayerProgress';
import type { CityLife } from '../../src/game/systems/CityLife';
import type { GameAudio } from '../../src/game/systems/VehicleAudio';

const zone: NoWeaponZone = { x: 100, z: 50, r: 70 };

describe('insideZone', () => {
  it('is true strictly inside and false on or beyond the edge', () => {
    expect(insideZone([zone], 100, 50)).toBe(true);
    expect(insideZone([zone], 100 + 69.9, 50)).toBe(true);
    expect(insideZone([zone], 100 + 70, 50)).toBe(false);
    expect(insideZone([zone], 300, 300)).toBe(false);
    expect(insideZone([], 100, 50)).toBe(false);
  });
});

describe('rayZoneEntry', () => {
  it('measures 1 m from a player standing 1 m outside the edge and firing at the centre', () => {
    expect(rayZoneEntry([zone], 100 + zone.r + 1, 50, -1, 0, 200)).toBeCloseTo(1, 9);
  });

  it('returns 0 when the origin is already inside', () => {
    expect(rayZoneEntry([zone], 110, 60, 1, 0, 200)).toBe(0);
    expect(rayZoneEntry([zone], 110, 60, -1, 0, 200)).toBe(0);
  });

  it('returns maxDist when the ray misses, points away or stops short', () => {
    expect(rayZoneEntry([zone], 100, 50 + 200, 1, 0, 500)).toBe(500);
    expect(rayZoneEntry([zone], 100 + zone.r + 1, 50, 1, 0, 500)).toBe(500);
    expect(rayZoneEntry([zone], 100 + zone.r + 30, 50, -1, 0, 20)).toBe(20);
  });

  it('treats a tangent ray as a miss and a ray just inside the tangent as a hit', () => {
    expect(rayZoneEntry([zone], 100 - 300, 50 + zone.r, 1, 0, 1000)).toBe(1000);
    const t = rayZoneEntry([zone], 100 - 300, 50 + zone.r - 0.01, 1, 0, 1000);
    expect(t).toBeLessThan(1000);
    expect(t).toBeCloseTo(300 - Math.sqrt(zone.r ** 2 - (zone.r - 0.01) ** 2), 6);
  });

  it('scales by the horizontal part of a 3D direction', () => {
    const k = Math.SQRT1_2;
    expect(rayZoneEntry([zone], 100 + zone.r + 1, 50, -k, 0, 200)).toBeCloseTo(1 / k, 9);
    expect(rayZoneEntry([zone], 100 + zone.r + 1, 50, 0, 0, 200)).toBe(200);
  });

  it('picks the nearest of several zones', () => {
    const other: NoWeaponZone = { x: 100, z: 50, r: 20 };
    const near: NoWeaponZone = { x: 400, z: 50, r: 10 };
    expect(rayZoneEntry([zone, other, near], 500, 50, -1, 0, 1000)).toBeCloseTo(90, 9);
  });
});

describe('radiusOutsideZones', () => {
  it('keeps a circle clear of every zone', () => {
    expect(radiusOutsideZones([zone], 100 + zone.r + 1, 50, 45)).toBeCloseTo(1, 9);
    expect(radiusOutsideZones([zone], 100 + zone.r + 100, 50, 45)).toBe(45);
    expect(radiusOutsideZones([zone], 100, 50, 45)).toBe(0);
    expect(radiusOutsideZones([], 0, 0, 45)).toBe(45);
  });
});

/** Equirectangular stand-in for the city projection (metres per degree). */
const M_PER_DEG = 111_000;
const projection = {
  toLocal: (lat: number, lon: number) => ({ x: lon * M_PER_DEG, z: -lat * M_PER_DEG }),
} as unknown as Projection;

interface StubPed {
  x: number;
  z: number;
  health: number;
}

/** A crowd stub: peds are vertical lines hit when the ray passes within 3 m of them. */
function makeLife(peds: StubPed[]) {
  const panics: Array<{ x: number; z: number; radius: number }> = [];
  let damaged = 0;
  const life = {
    panicAt: (x: number, z: number, radius: number) => panics.push({ x, z, radius }),
    peds: {
      hit: (o: { x: number; z: number }, d: { x: number; z: number }, maxDist: number) => {
        let best: { index: number; distance: number; headshot: boolean } | null = null;
        peds.forEach((p, index) => {
          const t = (p.x - o.x) * d.x + (p.z - o.z) * d.z;
          const off = Math.hypot(o.x + d.x * t - p.x, o.z + d.z * t - p.z);
          if (t > 0 && t <= maxDist && off < 3 && (!best || t < best.distance)) {
            best = { index, distance: t, headshot: false };
          }
        });
        return best;
      },
      damage: (index: number) => {
        const p = peds[index];
        if (!p) return null;
        damaged++;
        p.health -= 10;
        return { x: p.x, y: 0, z: p.z, killed: p.health <= 0 };
      },
      anyWithin: (x: number, z: number, radius: number) =>
        peds.some((p) => p.health > 0 && Math.hypot(p.x - x, p.z - z) <= radius),
      standingAt: (index: number) => {
        const p = peds[index];
        return p && p.health > 0 ? { x: p.x, y: 0, z: p.z, yaw: 0 } : null;
      },
    },
    animals: { hit: () => null, damage: () => null, standingAt: () => null },
  };
  return { life: life as unknown as CityLife, panics, damaged: () => damaged };
}

function makeCombat(life: CityLife): Combat {
  const audio = {
    gunshot: () => undefined,
    bulletImpact: () => undefined,
    reload: () => undefined,
    dryFire: () => undefined,
  } as unknown as GameAudio;
  const nav = { walkList: () => [] } as unknown as NavWorld;
  const physics = {
    rapier: { Ray: class {}, ShapeType: { Capsule: 1 } },
    world: { castRay: () => null },
  } as unknown as Physics;
  const progress = { cash: 0, addCash: () => undefined } as unknown as PlayerProgress;
  return new Combat(physics, life, audio, nav, projection, new Group(), new MeshBasicMaterial(), progress);
}

function context(x: number, z: number, look: { x: number; z: number }): CombatContext {
  const position = new Vector3(x, 0, z);
  const player = {
    position,
    yaw: 0,
    moving: false,
    character: { body: undefined },
    muzzle: (_w: unknown, out: Vector3) => out.set(x, 1.35, z),
  } as unknown as OnFootPlayer;
  return {
    armed: true,
    player,
    position,
    speed: 0,
    crouched: false,
    eye: { x, y: 1.6, z },
    look: { x: look.x, y: 0, z: look.z },
    listener: { x, z, yaw: 0 },
  };
}

const idle: WeaponIntent = {
  trigger: false,
  aiming: true,
  reload: false,
  slot: 1,
  cycle: 0,
  holster: false,
  pick: null,
};

/** Pulls the pistol trigger `shots` times (press, release) from the given spot. */
function shoot(combat: Combat, ctx: CombatContext, shots: number): void {
  combat.step(0.5, idle, ctx);
  for (let i = 0; i < shots; i++) {
    combat.step(0.3, { ...idle, trigger: true }, ctx);
    combat.step(0.3, idle, ctx);
  }
}

describe('Combat respects no-weapon zones at the impact point', () => {
  const landmark = LANDMARKS.find((l) => l.expected && l.zones.includes('sacred'));
  const centre = projection.toLocal(landmark?.expected?.lat ?? 0, landmark?.expected?.lon ?? 0);
  const zoneR = landmark?.zoneRadius ?? 70;

  /** A spot 1 m outside the zone edge that no other zone covers, and the unit direction to the centre. */
  function edgeSpot(combat: Combat): { x: number; z: number; dx: number; dz: number } {
    const radius = zoneR;
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      const x = centre.x + Math.cos(a) * (radius + 1);
      const z = centre.z + Math.sin(a) * (radius + 1);
      if (!combat.noWeaponsAt(x, z)) return { x, z, dx: -Math.cos(a), dz: -Math.sin(a) };
    }
    throw new Error('no free spot beside the zone');
  }

  it('finds a sacred landmark with a zone', () => {
    expect(landmark).toBeDefined();
    expect(makeCombat(makeLife([]).life).noWeaponsAt(centre.x, centre.z)).toBe(true);
  });

  it('damages nobody and panics nobody inside when firing in from outside', () => {
    const inside: StubPed = { x: centre.x, z: centre.z, health: 60 };
    const { life, panics, damaged } = makeLife([inside]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    inside.x = spot.x + spot.dx * 30;
    inside.z = spot.z + spot.dz * 30;
    expect(combat.noWeaponsAt(inside.x, inside.z)).toBe(true);
    shoot(combat, context(spot.x, spot.z, { x: spot.dx, z: spot.dz }), 6);
    expect(damaged()).toBe(0);
    expect(inside.health).toBe(60);
    expect(panics.length).toBeGreaterThan(0);
    for (const p of panics) {
      expect(Math.hypot(p.x - centre.x, p.z - centre.z) - p.radius).toBeGreaterThanOrEqual(70 - 1e-6);
    }
  });

  it('adds no heat when the only person in the line of fire stands inside the zone', () => {
    const inside: StubPed = { x: centre.x, z: centre.z, health: 60 };
    const { life, damaged } = makeLife([inside]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    inside.x = spot.x + spot.dx * 65;
    inside.z = spot.z + spot.dz * 65;
    expect(combat.noWeaponsAt(inside.x, inside.z)).toBe(true);
    shoot(combat, context(spot.x, spot.z, { x: spot.dx, z: spot.dz }), 6);
    expect(damaged()).toBe(0);
    expect(combat.heat.level).toBe(0);
    expect(combat.heat.points).toBe(0);
  });

  it('ends every tracer at the zone boundary, with a dust puff only', () => {
    const { life } = makeLife([]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    const ends: Array<{ x: number; z: number }> = [];
    const impacts: Array<{ x: number; z: number }> = [];
    combat.fx.tracer = (_from, to) => ends.push({ x: to.x, z: to.z });
    combat.fx.impact = (at) => impacts.push({ x: at.x, z: at.z });
    shoot(combat, context(spot.x, spot.z, { x: spot.dx, z: spot.dz }), 3);
    expect(ends.length).toBeGreaterThan(0);
    for (const e of ends) {
      expect(Math.hypot(e.x - centre.x, e.z - centre.z)).toBeGreaterThanOrEqual(70 - 1e-6);
    }
    expect(impacts.length).toBe(ends.length);
  });

  it('spares someone just inside the edge when a shot only grazes the zone', () => {
    const inside: StubPed = { x: centre.x, z: centre.z, health: 60 };
    const { life, damaged } = makeLife([inside]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    // Radial unit (centre → spot) and the tangent along which the shot runs, 0.1 m clear of the edge.
    const ux = -spot.dx;
    const uz = -spot.dz;
    const shooter = { x: centre.x + ux * (zoneR + 0.1) + uz * 20, z: centre.z + uz * (zoneR + 0.1) - ux * 20 };
    inside.x = centre.x + ux * (zoneR - 0.1);
    inside.z = centre.z + uz * (zoneR - 0.1);
    expect(combat.noWeaponsAt(shooter.x, shooter.z)).toBe(false);
    expect(combat.noWeaponsAt(inside.x, inside.z)).toBe(true);
    shoot(combat, context(shooter.x, shooter.z, { x: -uz, z: ux }), 6);
    expect(damaged()).toBe(0);
    expect(inside.health).toBe(60);
  });

  it('still hits people outside the zone, so the stub is a fair test', () => {
    const target: StubPed = { x: centre.x, z: centre.z, health: 60 };
    const { life, damaged } = makeLife([target]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    target.x = spot.x - spot.dx * 25;
    target.z = spot.z - spot.dz * 25;
    expect(combat.noWeaponsAt(target.x, target.z)).toBe(false);
    shoot(combat, context(spot.x, spot.z, { x: -spot.dx, z: -spot.dz }), 6);
    expect(damaged()).toBeGreaterThan(0);
    expect(combat.heat.level).toBeGreaterThan(0);
  });

  it('ignores a punch thrown at someone standing inside from just outside', () => {
    const inside: StubPed = { x: centre.x, z: centre.z, health: 60 };
    const { life, damaged } = makeLife([inside]);
    const combat = makeCombat(life);
    const spot = edgeSpot(combat);
    inside.x = spot.x + spot.dx * 1.2;
    inside.z = spot.z + spot.dz * 1.2;
    expect(combat.noWeaponsAt(inside.x, inside.z)).toBe(true);
    const punch: WeaponIntent = { ...idle, slot: 0, holster: true };
    const ctx = context(spot.x, spot.z, { x: spot.dx, z: spot.dz });
    combat.step(0.5, punch, ctx);
    for (let i = 0; i < 4; i++) {
      combat.step(0.4, { ...punch, trigger: true }, ctx);
      combat.step(0.4, punch, ctx);
    }
    expect(damaged()).toBe(0);
    expect(combat.heat.level).toBe(0);
  });
  it('lets the weapon wheel put the gun away inside a zone, but never take one out', () => {
    const combat = makeCombat(makeLife([]).life);
    const ctx = context(centre.x, centre.z, { x: 1, z: 0 });
    combat.arsenal.select('pistol');
    combat.step(0.1, { ...idle, slot: 0, pick: 'rifle' }, ctx);
    expect(combat.arsenal.current.id).toBe('pistol');
    combat.step(0.1, { ...idle, slot: 0, pick: 'fists' }, ctx);
    expect(combat.arsenal.current.id).toBe('fists');
  });
});
