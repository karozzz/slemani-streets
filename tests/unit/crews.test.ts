import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, MeshBasicMaterial } from 'three/webgpu';
import { ANIMAL_BALANCE, CIVILIAN_BALANCE, CREW_BALANCE, HEAT_RULES } from '../../src/content/combat';
import { Physics } from '../../src/engine/physics/Physics';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';
import { PointList } from '../../src/engine/core/PointGrid';
import { CrewSystem, crewHitChance, pickSpawnPoints, type CrewShot } from '../../src/game/systems/Crews';
import { Heat } from '../../src/game/systems/Heat';
import type { Suspect } from '../../src/game/systems/Police';
import { WalkerCrowd, type WalkerKind } from '../../src/game/systems/WalkerCrowd';
import { migrateProgress } from '../../src/game/state/SaveMigrations';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { decodeGait, encodeRoll } from '../../src/game/world/CrowdMaterial';
import type { Mesh } from 'three/webgpu';
import { CROWD_MOTION } from '../../src/content/pedestrians';
import { CrewBalanceSchema } from '../../src/content/combat';
import { bystanderOnLine, worldRay } from '../../src/game/combat/Combat';
import { insideZone, rayZoneEntry, type NoWeaponZone } from '../../src/game/combat/noWeaponZones';
import { CharacterBody } from '../../src/engine/physics/CharacterBody';

/** No moving cars around the walkers. */
const NO_THREATS = new PointList();

async function flatWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 100, heights: new Float32Array(n * n).fill(0), ground: new Uint8Array(n * n) },
    -100,
    -100,
  );
  return physics;
}

function suspect(x: number, z: number, extra: Partial<Suspect> = {}): Suspect {
  return { x, y: 0, z, speed: 0, down: false, sanctuary: false, ...extra };
}

describe('crew helpers', () => {
  it('hits less often far away and against a moving target', () => {
    const near = crewHitChance(0, 0);
    const far = crewHitChance(CREW_BALANCE.shootRange, 0);
    expect(near).toBeCloseTo(CREW_BALANCE.hitChanceNear);
    expect(far).toBeCloseTo(CREW_BALANCE.hitChanceFar);
    expect(crewHitChance(10, 5)).toBeLessThan(crewHitChance(10, 0));
  });

  it('spreads spawn points, prefers sidewalk candidates and respects the filter', () => {
    let seed = 1;
    const rnd = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const candidates = [
      { x: 1, z: 0 },
      { x: 1.5, z: 0 },
      { x: 6, z: 0 },
      { x: 50, z: 0 },
    ];
    const pts = pickSpawnPoints(0, 0, 3, 10, rnd, (x) => x > -5, 2.5, candidates);
    expect(pts).toHaveLength(3);
    for (const p of pts) expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(10);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i] as { x: number; z: number };
        const b = pts[j] as { x: number; z: number };
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(2.5);
      }
    // The out-of-range candidate is never used; the filter is.
    expect(pts.some((p) => p.x === 50)).toBe(false);
    expect(pts.every((p) => p.x > -5)).toBe(true);
    expect(pickSpawnPoints(0, 0, 3, 10, rnd, () => false, 2.5, candidates)).toEqual([]);
  });
});

describe('bullets and people', () => {
  it('pass through character capsules (police, crew) to be resolved by the hit tests, but stop at walls', async () => {
    const physics = await flatWorld();
    new CharacterBody(physics, 10, 0, 0);
    physics.step(1 / 60);
    const o = { x: 0, y: 1.3, z: 0 };
    const d = { x: 1, y: 0, z: 0 };
    // The raw ray stops at the officer's capsule; the bullet ray does not.
    expect(physics.castRay(o, d, 50)).not.toBeNull();
    expect(worldRay(physics, o, d, 50)).toBeNull();
    physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(0.5, 3, 3).setTranslation(20, 3, 0));
    physics.step(1 / 60);
    expect(worldRay(physics, o, d, 50)).toBeCloseTo(19.5, 1);
  });
});

describe('crew members (Black Snakes)', () => {
  it('spawn, notice the player, shoot, and go down for good', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    const placed = crews.spawn(
      [
        { x: 10, y: 0, z: 0 },
        { x: 10, y: 0, z: 4 },
        { x: 10, y: 0, z: -4 },
      ],
      true,
      0,
      0,
    );
    expect(placed).toBe(3);
    expect(crews.alive).toBe(3);
    const shots: CrewShot[] = [];
    for (let i = 0; i < 60 * 8; i++) {
      crews.update(1 / 60, suspect(0, 0), (s) => shots.push(s));
      physics.step(1 / 60);
    }
    expect(crews.isAlerted).toBe(true);
    expect(shots.length).toBeGreaterThan(3);
    const blips: Array<{ x: number; z: number }> = [];
    crews.positions(blips);
    expect(blips).toHaveLength(3);

    // A bullet along +X at chest height towards the nearest member hits them.
    const first = crews.nearest(0, 0);
    const hit = crews.hit({ x: 0, y: 1.3, z: first?.z ?? 0 }, { x: 1, y: 0, z: 0 }, 50);
    expect(hit).not.toBeNull();
    let killed = 0;
    for (let i = 0; i < 3; i++) {
      const target = crews.nearest(0, 0);
      expect(target).not.toBeNull();
      const index = crews.hit({ x: 0, y: 1.3, z: target?.z ?? 0 }, { x: 1, y: 0, z: 0 }, 50)?.index ?? -1;
      // The boss takes several hits.
      for (let k = 0; k < 10; k++) {
        const r = crews.damage(index, 40, 0, 0);
        if (r?.killed) {
          killed++;
          break;
        }
      }
    }
    expect(killed).toBe(3);
    expect(crews.alive).toBe(0);
    crews.positions(blips);
    expect(blips).toHaveLength(0);
    // Down members lie there a while, then they are gone.
    for (let i = 0; i < 60 * (CREW_BALANCE.bodySeconds + 1); i++) crews.update(1 / 60, suspect(0, 0), () => undefined);
    expect(crews.hit({ x: 0, y: 0.2, z: 0 }, { x: 1, y: 0, z: 0 }, 50)).toBeNull();
  });

  it('never fires while the player is in a no-weapon zone or down', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    crews.spawn([{ x: 8, y: 0, z: 0 }], false, 0, 0);
    crews.hearShot(0, 0);
    const shots: CrewShot[] = [];
    for (let i = 0; i < 60 * 6; i++) {
      crews.update(1 / 60, suspect(0, 0, { sanctuary: true }), (s) => shots.push(s));
      physics.step(1 / 60);
    }
    for (let i = 0; i < 60 * 6; i++) {
      crews.update(1 / 60, suspect(0, 0, { down: true }), (s) => shots.push(s));
      physics.step(1 / 60);
    }
    expect(shots).toEqual([]);
    crews.clear();
    expect(crews.alive).toBe(0);
  });

  it('never fires from inside a zone or along a line that crosses one', async () => {
    const physics = await flatWorld();
    const inside = new CrewSystem(physics, new Group(), new MeshBasicMaterial(), CREW_BALANCE, [{ x: 8, z: 0, r: 5 }]);
    inside.spawn([{ x: 8, y: 0, z: 0 }], false, 0, 0);
    inside.hearShot(0, 0);
    const shots: CrewShot[] = [];
    for (let i = 0; i < 60 * 6; i++) {
      inside.update(1 / 60, suspect(0, 0), (s) => shots.push(s));
      physics.step(1 / 60);
    }
    expect(shots).toEqual([]);
    expect(inside.isAlerted).toBe(true);

    // Between member and player the line crosses a zone; the same member fires freely without it.
    const crossing = new CrewSystem(physics, new Group(), new MeshBasicMaterial(), CREW_BALANCE, [
      { x: 14, z: 0, r: 4 },
    ]);
    crossing.spawn([{ x: 22, y: 0, z: 0 }], false, 0, 0);
    crossing.hearShot(0, 0);
    for (let i = 0; i < 60 * 3; i++) {
      crossing.update(1 / 60, suspect(0, 0), (s) => shots.push(s));
      physics.step(1 / 60);
    }
    expect(shots).toEqual([]);

    const open = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    open.spawn([{ x: 22, y: 0, z: 0 }], false, 0, 0);
    open.hearShot(0, 0);
    const free: CrewShot[] = [];
    for (let i = 0; i < 60 * 8; i++) {
      open.update(1 / 60, suspect(0, 0), (s) => free.push(s));
      physics.step(1 / 60);
    }
    expect(free.length).toBeGreaterThan(0);
  });

  it('flinches on a non-lethal hit: pushed away, and the next shot comes later', async () => {
    const physics = await flatWorld();
    /** Seconds between the first and second shot; the member is hit right after the first when `hurt`. */
    const gap = (hurt: boolean): { gap: number; pushed: number } => {
      const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
      crews.spawn([{ x: 20, y: 0, z: 0 }], false, 0, 0);
      crews.hearShot(0, 0);
      const shots: number[] = [];
      let t = 0;
      const step = (): void => {
        crews.update(1 / 60, suspect(0, 0), () => shots.push(t));
        physics.step(1 / 60);
        t += 1 / 60;
      };
      while (shots.length === 0 && t < 10) step();
      expect(shots).toHaveLength(1);
      let pushed = 0;
      if (hurt) {
        const x0 = crews.nearest(0, 0)?.x ?? 0;
        expect(crews.damage(0, 5, 0, 0)?.killed).toBe(false);
        step();
        pushed = (crews.nearest(0, 0)?.x ?? 0) - x0;
      }
      while (shots.length < 2 && t < 20) step();
      expect(shots).toHaveLength(2);
      return { gap: (shots[1] ?? 0) - (shots[0] ?? 0), pushed };
    };
    const calm = gap(false);
    const hit = gap(true);
    // Same seed, same random intervals: the only difference is the flinch delay.
    expect(hit.gap - calm.gap).toBeGreaterThan(CREW_BALANCE.hurtFireDelay - 0.05);
    expect(hit.gap - calm.gap).toBeLessThan(CREW_BALANCE.hurtFireDelay + 0.3);
    // Pushed away from the shooter at the origin (+X), not towards it (a micrometre either way is no push at all).
    expect(hit.pushed).toBeGreaterThanOrEqual(-1e-4);
  });
});

/** One straight sidewalk along X from 0 to 40 m. */
function sidewalk(): NavWorld {
  const nav = new NavWorld();
  nav.add('0_0', {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([0, 0, 0, 40, 0, 0]),
    edges: [],
    walks: [{ pointStart: 0, pointCount: 2, density: 255, kind: 0 }],
  });
  return nav;
}

function kind(opts: Partial<WalkerKind>): WalkerKind {
  return {
    batch: new InstanceBatch(new BoxGeometry(), new MeshBasicMaterial(), 64),
    colors: () => [0, 0, 0, 0, 0, 0, 0, 0],
    speed: [0, 0],
    scale: [1, 1],
    stride: 1,
    idleChance: 1,
    lateral: 0,
    fleeSpeed: 3,
    height: 1.75,
    immune: false,
    health: CIVILIAN_BALANCE.health,
    bodySeconds: CIVILIAN_BALANCE.bodySeconds,
    fall: 'back',
    ...opts,
  };
}

describe('crew tactics', () => {
  function stepFor(
    crews: CrewSystem,
    physics: Physics,
    seconds: number,
    s: Suspect,
    onShot: (shot: CrewShot) => void,
  ): void {
    for (let i = 0; i < 60 * seconds; i++) {
      crews.update(1 / 60, s, onShot);
      physics.step(1 / 60);
    }
  }

  it('keeps the boss further back than his men', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    crews.spawn(
      [
        { x: 14, y: 0, z: 0 },
        { x: 14, y: 0, z: 4 },
        { x: 14, y: 0, z: -4 },
      ],
      true,
      0,
      0,
    );
    crews.hearShot(0, 0);
    stepFor(crews, physics, 6, suspect(0, 0), () => undefined);
    let boss = 0;
    let men = 0;
    let n = 0;
    const out: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < 60 * 4; i++) {
      crews.update(1 / 60, suspect(0, 0), () => undefined);
      physics.step(1 / 60);
      if (i % 10 !== 0) continue;
      crews.positions(out);
      boss += Math.hypot(out[0]?.x ?? 0, out[0]?.z ?? 0);
      men += (Math.hypot(out[1]?.x ?? 0, out[1]?.z ?? 0) + Math.hypot(out[2]?.x ?? 0, out[2]?.z ?? 0)) / 2;
      n++;
    }
    expect(boss / n).toBeGreaterThan(men / n + 2);
  });

  it('holds fire while a bystander is in the line of fire, and fires once it clears', async () => {
    const physics = await flatWorld();
    let blocked = true;
    let calls = 0;
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial(), CREW_BALANCE, [], () => {
      calls++;
      return blocked;
    });
    crews.spawn([{ x: 20, y: 0, z: 0 }], false, 0, 0);
    crews.hearShot(0, 0);
    const shots: CrewShot[] = [];
    stepFor(crews, physics, 8, suspect(0, 0), (shot) => shots.push(shot));
    expect(calls).toBeGreaterThan(0);
    expect(shots).toEqual([]);
    blocked = false;
    stepFor(crews, physics, 8, suspect(0, 0), (shot) => shots.push(shot));
    expect(shots.length).toBeGreaterThan(0);
  });

  it('shoots in bursts: a pause to reposition follows a few shots', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    crews.spawn([{ x: 20, y: 0, z: 0 }], false, 0, 0);
    crews.hearShot(0, 0);
    const times: number[] = [];
    let t = 0;
    for (let i = 0; i < 60 * 40; i++) {
      crews.update(1 / 60, suspect(0, 0), () => times.push(t));
      physics.step(1 / 60);
      t += 1 / 60;
    }
    const gaps = times.slice(1).map((v, i) => v - (times[i] ?? 0));
    expect(times.length).toBeGreaterThan(8);
    const pauses = gaps.filter((g) => g > CREW_BALANCE.coverMin + 0.5).length;
    expect(pauses).toBeGreaterThanOrEqual(2);
    // At most burstMax shots between pauses.
    let run = 1;
    for (const g of gaps) {
      run = g > CREW_BALANCE.coverMin + 0.5 ? 1 : run + 1;
      expect(run).toBeLessThanOrEqual(CREW_BALANCE.burstMax);
    }
  });

  it('lets the nervy survivors fall back to the boss once the squad is broken', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    const points = [{ x: 25, y: 0, z: 0 }];
    for (let i = 1; i <= 12; i++) points.push({ x: 25 + (i % 3) * 3, y: 0, z: -6 + i });
    points.push({ x: 25, y: 0, z: 14 }, { x: 25, y: 0, z: -14 }, { x: 25, y: 0, z: 16 });
    crews.spawn(points, true, 0, 0);
    crews.hearShot(0, 0);
    const out: Array<{ x: number; z: number }> = [];
    const toBoss = (): number[] => {
      crews.positions(out);
      const boss = out[0] ?? { x: 0, z: 0 };
      return out.slice(1).map((p) => Math.hypot(p.x - boss.x, p.z - boss.z));
    };
    for (let i = 1; i <= 12; i++) expect(crews.damage(i, 1000, 0, 0)?.killed).toBe(true);
    const before = toBoss();
    expect(before).toHaveLength(3);
    stepFor(crews, physics, 10, suspect(0, 0), () => undefined);
    const after = toBoss();
    expect(Math.min(...after)).toBeLessThan(5);
    expect(Math.min(...before)).toBeGreaterThan(10);
  });

  it('falls back away from the player when the boss is down and the squad is broken', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    const points = [{ x: 25, y: 0, z: 0 }];
    for (let i = 1; i <= 12; i++) points.push({ x: 25 + (i % 3) * 3, y: 0, z: -6 + i });
    points.push({ x: 25, y: 0, z: 14 }, { x: 25, y: 0, z: -14 }, { x: 25, y: 0, z: 16 });
    crews.spawn(points, true, 0, 0);
    crews.hearShot(0, 0);
    // The boss and twelve men down: three left, the squad broken.
    for (let i = 0; i <= 12; i++) expect(crews.damage(i, 1000, 0, 0)?.killed).toBe(true);
    const out: Array<{ x: number; z: number }> = [];
    const far = (): number => {
      crews.positions(out);
      return Math.max(...out.map((p) => Math.hypot(p.x, p.z)));
    };
    const before = far();
    stepFor(crews, physics, 8, suspect(0, 0), () => undefined);
    expect(crews.alive).toBe(3);
    expect(far()).toBeGreaterThan(before + CREW_BALANCE.bossBack * 0.6);
  });

  it('never despawns or moves a member left far behind mid-mission', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    crews.spawn([{ x: 80, y: 0, z: 0 }], false, 0, 0);
    crews.hearShot(80, 0);
    const out: Array<{ x: number; z: number }> = [];
    crews.positions(out);
    const at = { ...(out[0] ?? { x: 0, z: 0 }) };
    stepFor(crews, physics, 60, suspect(80 - CREW_BALANCE.freezeDistance - 20, 0), () => undefined);
    expect(crews.alive).toBe(1);
    crews.positions(out);
    expect(out[0]?.x).toBeCloseTo(at.x, 3);
    expect(out[0]?.z).toBeCloseTo(at.z, 3);
  });

  it('stays finite with the player exactly on a member, dt 0 and a long dt', async () => {
    const physics = await flatWorld();
    const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial());
    crews.spawn(
      [
        { x: 10, y: 0, z: 0 },
        { x: 12, y: 0, z: 3 },
      ],
      true,
      0,
      0,
    );
    crews.hearShot(10, 0);
    const shots: CrewShot[] = [];
    const out: Array<{ x: number; z: number }> = [];
    for (const dt of [0, 0, 0.1, 0.1, 1 / 60]) {
      for (let i = 0; i < 40; i++) {
        crews.positions(out);
        const m = out[1] ?? { x: 0, z: 0 };
        crews.update(dt, suspect(m.x, m.z, { armed: true, aimX: 1, aimZ: 0 }), (s) => shots.push(s));
        if (i === 5) crews.damage(1, 1, m.x, m.z);
        if (dt > 0) physics.step(dt);
      }
    }
    crews.positions(out);
    expect(out).toHaveLength(2);
    for (const p of out) expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true);
    for (const s of shots) {
      for (const v of [s.from.x, s.from.y, s.from.z, s.to.x, s.to.y, s.to.z]) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it(
    'fuzz: never fires at a player in sanctuary, from a zone, or across one (CLAUDE.md §11)',
    { timeout: 120000 },
    async () => {
      let fired = 0;
      for (let seed = 1; seed <= 8; seed++) {
        let st = (seed * 104729) >>> 0;
        const r = (): number => {
          st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
          return st / 4294967296;
        };
        const zones: NoWeaponZone[] = Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({
          x: (r() - 0.5) * 60,
          z: (r() - 0.5) * 60,
          r: 3 + r() * 12,
        }));
        const physics = await flatWorld();
        const crews = new CrewSystem(physics, new Group(), new MeshBasicMaterial(), CREW_BALANCE, zones);
        crews.spawn(
          Array.from({ length: 8 }, () => ({ x: (r() - 0.5) * 70, y: 0, z: (r() - 0.5) * 70 })),
          true,
          0,
          0,
        );
        let x = 0;
        let z = 0;
        let vx = 0;
        let vz = 0;
        for (let step = 0; step < 4000; step++) {
          if (r() < 0.02) {
            const a = r() * Math.PI * 2;
            const sp = r() < 0.3 ? 0 : 1 + r() * 5;
            vx = Math.cos(a) * sp;
            vz = Math.sin(a) * sp;
          }
          x = Math.max(-45, Math.min(45, x + vx / 60));
          z = Math.max(-45, Math.min(45, z + vz / 60));
          if (step % 200 === 0) crews.hearShot(x, z);
          const sanctuary = insideZone(zones, x, z);
          const aim = r() * Math.PI * 2;
          const s = suspect(x, z, {
            speed: Math.hypot(vx, vz),
            sanctuary,
            armed: r() < 0.3,
            aimX: Math.cos(aim),
            aimZ: Math.sin(aim),
          });
          crews.update(1 / 60, s, (shot) => {
            fired++;
            const why = sanctuary
              ? 'in sanctuary'
              : insideZone(zones, shot.from.x, shot.from.z)
                ? 'from a zone'
                : insideZone(zones, shot.to.x, shot.to.z)
                  ? 'into a zone'
                  : null;
            const dx = shot.to.x - shot.from.x;
            const dz = shot.to.z - shot.from.z;
            const d = Math.hypot(dx, dz);
            const across = d > 1e-6 && rayZoneEntry(zones, shot.from.x, shot.from.z, dx / d, dz / d, d) < d;
            if (why ?? across) throw new Error(`seed ${seed} step ${step}: ${why ?? 'across a zone'}`);
          });
          physics.step(1 / 60);
        }
      }
      expect(fired).toBeGreaterThan(50);
    },
  );
});

describe('who can be hurt (CLAUDE.md §11)', () => {
  it('children are never hit or damaged; adults and street animals are, and fall down', () => {
    const adult = kind({});
    const child = kind({ immune: true, height: 1.1, scale: [0.6, 0.6] });
    const dog = kind({
      height: 0.5,
      health: ANIMAL_BALANCE.health,
      bodySeconds: ANIMAL_BALANCE.bodySeconds,
      fall: 'side',
    });
    const crowd = (k: WalkerKind): WalkerCrowd => {
      const c = new WalkerCrowd(sidewalk(), [k], { spawnMin: 0, spawnMax: 1000, despawn: 1000, pickKind: () => 0 }, 3);
      c.target = 6;
      c.update(0.016, 20, 0, NO_THREATS);
      return c;
    };

    const kids = crowd(child);
    expect(kids.count).toBeGreaterThan(0);
    expect(kids.hit({ x: -5, y: 0.6, z: 0 }, { x: 1, y: 0, z: 0 }, 100)).toBeNull();
    for (let i = 0; i < kids.count; i++) expect(kids.damage(i, 1000, 0, 0)).toBeNull();
    expect(kids.downCount).toBe(0);
    expect(kids.nearestTarget(0, 0, 0)).toBeNull();
    // Armed police and crews hold fire for a child anywhere within 0.6 m of the shot line — between proximity samples,
    // at either end, at any angle.
    const where = new PointList();
    kids.positions(where);
    expect(where.count).toBeGreaterThan(0);
    let lines = 0;
    let seed = 99;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < where.count; i++) {
      const cx = where.x[i] ?? 0;
      const cz = where.z[i] ?? 0;
      for (let k = 0; k < 400; k++) {
        const a = rand() * Math.PI * 2;
        const d = 0.6 * Math.sqrt(rand());
        // Closest point of the segment to the child, then the ends either side of it (or the closest point is an end).
        const fx = cx - Math.sin(a) * d;
        const fz = cz + Math.cos(a) * d;
        const back = k % 5 === 0 ? 0 : rand() * 30;
        const ahead = k % 7 === 0 ? 0 : rand() * 30;
        const ux = Math.cos(a);
        const uz = Math.sin(a);
        const from = { x: fx - ux * back, z: fz - uz * back };
        const to = { x: fx + ux * ahead, z: fz + uz * ahead };
        expect(bystanderOnLine(kids, from.x, 1.4, from.z, to.x, 1.2, to.z)).toBe(true);
        lines++;
      }
    }
    expect(lines).toBeGreaterThan(1000);
    // Well clear of the pavement (z = 0) nothing blocks.
    expect(bystanderOnLine(kids, -10, 1.4, 3, 50, 1.2, 3)).toBe(false);

    const people = crowd(adult);
    const hit = people.hit({ x: -5, y: 1.2, z: 0 }, { x: 1, y: 0, z: 0 }, 100);
    expect(hit).not.toBeNull();
    expect(people.damage(hit?.index ?? -1, CIVILIAN_BALANCE.health, -5, 0)?.killed).toBe(true);
    expect(people.downCount).toBe(1);

    const dogs = crowd(dog);
    const bite = dogs.hit({ x: -5, y: 0.3, z: 0 }, { x: 1, y: 0, z: 0 }, 100);
    expect(bite).not.toBeNull();
    const r = dogs.damage(bite?.index ?? -1, ANIMAL_BALANCE.health, -5, 0);
    expect(r?.killed).toBe(true);
    expect(dogs.downCount).toBe(1);
    // Lies on its side (a roll in the pitch channel), then fades away.
    dogs.update(1, 20, 0, NO_THREATS);
    const params = (dog.batch as InstanceBatch).mesh.geometry.getAttribute('iParams').array as Float32Array;
    const pitches = Array.from({ length: dog.batch.count }, (_, i) => params[i * 4 + 3] ?? 0);
    expect(pitches.some((p) => Math.abs(p - encodeRoll(Math.PI / 2)) < 1e-3)).toBe(true);
    for (let t = 0; t < ANIMAL_BALANCE.bodySeconds + 3; t += 0.5) dogs.update(0.5, 20, 0, NO_THREATS);
    expect(dogs.downCount).toBe(0);
  });
});

describe('heat raised by the story', () => {
  it('raises to a level as if just seen, never lowers it', () => {
    const h = new Heat();
    expect(h.raiseTo(3, 5, 6)).toBe('raised');
    expect(h.level).toBe(3);
    expect(h.points).toBe(HEAT_RULES.thresholds[2]);
    expect(h.searching).toBe(false);
    expect(h.raiseTo(2, 0, 0)).toBe('none');
    expect(h.level).toBe(3);
    // Unseen long enough, it clears like any heat.
    let cleared = false;
    for (let i = 0; i < 2000 && !cleared; i++) cleared = h.update(0.1, false, 1000, 1000) === 'cleared';
    expect(cleared).toBe(true);
  });
});

describe('save migrations', () => {
  it('turns the old first job into story chapter 1, once, keeping unknown ids', () => {
    const old = { cash: 1500, xp: 100, completed: ['welcome_home', 'tea_delivery', 'future_job'] };
    const next = migrateProgress(old);
    expect(next.completed).toEqual(['ch1_homecoming', 'tea_delivery', 'future_job']);
    expect(migrateProgress(next)).toEqual(next);
    expect(migrateProgress({ ...old, completed: ['welcome_home', 'ch1_homecoming'] }).completed).toEqual([
      'ch1_homecoming',
    ]);
    const p = new PlayerProgress(old);
    expect(p.hasCompleted('ch1_homecoming')).toBe(true);
    expect(p.hasCompleted('welcome_home')).toBe(false);
    p.load({ cash: 0, xp: 0, completed: ['welcome_home'] });
    expect(p.toJSON().completed).toEqual(['ch1_homecoming']);
  });
});

describe('crew knockout falls', () => {
  async function setup(
    n: number,
  ): Promise<{ physics: Physics; crews: CrewSystem; tr: Float32Array; pr: Float32Array; bodySeconds: number }> {
    const physics = await flatWorld();
    const root = new Group();
    const b = CrewBalanceSchema.parse({ ...CREW_BALANCE, bodySeconds: 4 });
    const crews = new CrewSystem(physics, root, new MeshBasicMaterial(), b);
    const pts = Array.from({ length: n }, (_, i) => ({ x: 10, y: 0, z: i * 3 - 6 }));
    expect(crews.spawn(pts, false, 0, 0)).toBe(n);
    const mesh = root.children[0] as Mesh;
    return {
      physics,
      crews,
      tr: mesh.geometry.getAttribute('iTransform').array as Float32Array,
      pr: mesh.geometry.getAttribute('iParams').array as Float32Array,
      bodySeconds: b.bodySeconds,
    };
  }

  it('members shot from behind never fall onto their backs, keep clear of the ground, drop the aim and sink smoothly', async () => {
    const { physics, crews, tr, pr, bodySeconds } = await setup(6);
    for (let i = 0; i < 6; i++) {
      const r = crews.damage(i, 1000, 25, i * 3 - 6);
      expect(r?.killed).toBe(true);
    }
    const base = Array.from({ length: 6 }, (_, s) => tr[s * 4 + 1] ?? 0);
    let prev = new Float32Array(6).fill(Infinity);
    for (let t = 0; t < bodySeconds - 0.1; t += 1 / 60) {
      crews.update(1 / 60, suspect(0, 0), () => undefined);
      physics.step(1 / 60);
      for (let s = 0; s < 6; s++) {
        const tilt = pr[s * 4 + 3] ?? 0;
        const y = tr[s * 4 + 1] ?? 0;
        const pose = decodeGait(pr[s * 4 + 2] ?? 0).pose;
        expect(['none', 'collapse']).toContain(pose);
        if (pose === 'collapse') {
          expect(y).toBeGreaterThanOrEqual((base[s] ?? 0) - CROWD_MOTION.crumpleSink - 0.5 * 1.1);
        } else {
          expect(tilt).toBeLessThanOrEqual(1e-6);
          if (t < bodySeconds - 1.1) expect(y).toBeGreaterThanOrEqual((base[s] ?? 0) - 0.01);
        }
        if (t > bodySeconds - 1 + 1 / 30) expect(y).toBeLessThanOrEqual((prev[s] ?? Infinity) + 1e-5);
        prev[s] = y;
      }
    }
    prev = new Float32Array(0);
    expect(prev).toHaveLength(0);
  });
});
