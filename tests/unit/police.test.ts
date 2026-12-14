import { Group, MeshBasicMaterial } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CREW_BALANCE, CrewBalanceSchema, POLICE_BALANCE, PoliceBalanceSchema } from '../../src/content/combat';
import type { NavWorld, WalkPath } from '../../src/engine/nav/NavWorld';
import { Physics } from '../../src/engine/physics/Physics';
import { insideZone, rayZoneEntry, type NoWeaponZone } from '../../src/game/combat/noWeaponZones';
import {
  PoliceSystem,
  fallYaw,
  knockOut,
  type LineBlocked,
  type PoliceShot,
  type Suspect,
} from '../../src/game/systems/Police';
import type { Mesh } from 'three/webgpu';
import { CROWD_MOTION } from '../../src/content/pedestrians';
import { decodeGait } from '../../src/game/world/CrowdMaterial';
import { fallPose } from '../../src/game/systems/WalkerCrowd';

const DT = 1 / 60;

/** A straight walk path along z = 0 from x0 to x1. */
function walk(id: number, x0: number, x1: number): WalkPath {
  return {
    id,
    chunk: 'test',
    points: new Float32Array([x0, 0, 0, x1, 0, 0]),
    lengths: new Float32Array([0, Math.abs(x1 - x0)]),
    length: Math.abs(x1 - x0),
    density: 1,
    kind: 0,
  };
}

async function world(walls: ReadonlyArray<{ x: number; hx: number }> = []): Promise<Physics> {
  const physics = await Physics.create();
  const R = physics.rapier;
  physics.world.createCollider(R.ColliderDesc.cuboid(300, 0.5, 300).setTranslation(0, -0.5, 0));
  for (const w of walls) {
    physics.world.createCollider(R.ColliderDesc.cuboid(w.hx, 10, 300).setTranslation(w.x, 5, 0));
  }
  physics.step(DT);
  return physics;
}

function system(
  physics: Physics,
  walks: readonly WalkPath[],
  zones: readonly NoWeaponZone[] = [],
  lineBlocked: LineBlocked | null = null,
): PoliceSystem {
  const nav = { walkList: () => walks } as unknown as NavWorld;
  return new PoliceSystem(physics, nav, new Group(), new MeshBasicMaterial(), zones, lineBlocked);
}

const suspect: Suspect = { x: 0, y: 0, z: 0, speed: 0, down: false, sanctuary: false };

function run(
  police: PoliceSystem,
  physics: Physics,
  seconds: number,
  s: Suspect,
  level: number,
  onShot: (shot: PoliceShot) => void = () => undefined,
): void {
  for (let t = 0; t < seconds; t += DT) {
    police.update(DT, level, s, onShot);
    physics.step(DT);
  }
}

/** Positions of every standing officer within 10 m of the z = 0 line, found by sweeping rays along x. */
function officerPositions(police: PoliceSystem): Array<{ x: number; z: number }> {
  const found = new Map<string, { x: number; z: number }>();
  for (let z = -10; z <= 10; z += 0.2) {
    let from = -250;
    for (let i = 0; i < 12; i++) {
      const h = police.hit({ x: from, y: 1, z }, { x: 1, y: 0, z: 0 }, 600);
      if (!h) break;
      found.set(`${h.x}_${h.z}`, { x: h.x, z: h.z });
      from = h.x + 0.6;
    }
  }
  return [...found.values()];
}

function officerXs(police: PoliceSystem): number[] {
  return officerPositions(police).map((p) => p.x);
}

describe('police and no-weapon zones', () => {
  it('fires freely at a clear suspect when no zones exist', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 55, 65)]);
    const fromX: number[] = [];
    run(police, physics, 20, suspect, 1, (shot) => fromX.push(shot.from.x));
    expect(fromX.length).toBeGreaterThan(0);
    expect(Math.max(...fromX)).toBeGreaterThan(12);
    // Simulates many seconds of a physics world: ~1 s alone, several under a loaded CI machine.
  }, 30_000);

  it('never fires from inside a zone or along a line that crosses one', async () => {
    const zones: NoWeaponZone[] = [{ x: 20, z: 0, r: 10 }];
    const physics = await world();
    const police = system(physics, [walk(1, 50, 58)], zones);
    const shots: PoliceShot[] = [];
    run(police, physics, 40, suspect, 1, (shot) => shots.push(shot));
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) {
      expect(insideZone(zones, shot.from.x, shot.from.z)).toBe(false);
      const dx = suspect.x - shot.from.x;
      const dz = suspect.z - shot.from.z;
      const d = Math.hypot(dx, dz);
      expect(rayZoneEntry(zones, shot.from.x, shot.from.z, dx / d, dz / d, d)).toBeGreaterThanOrEqual(d - 0.7);
    }
  });

  it('never fires while standing in a zone that surrounds the suspect', async () => {
    const zones: NoWeaponZone[] = [{ x: 0, z: 0, r: 70 }];
    const physics = await world();
    const police = system(physics, [walk(1, 50, 60)], zones);
    let fired = 0;
    run(police, physics, 15, { ...suspect, x: 80 }, 1, () => fired++);
    expect(fired).toBe(0);
  });
});

describe('police unsticking', () => {
  it('respawns an officer pinned behind a wall once it is out of sight', async () => {
    const physics = await world([{ x: 30, hx: 1 }]);
    const far = walk(1, 50, 60);
    const near = walk(2, 20, 28);
    const police = system(physics, [far, near]);
    let respawned = -1;
    for (let t = 0; t < 20 && respawned < 0; t += DT) {
      police.update(DT, 1, suspect, () => undefined);
      physics.step(DT);
      if (officerXs(police).some((x) => x < 29)) respawned = t;
    }
    expect(respawned).toBeGreaterThan(POLICE_BALANCE.stuckSeconds);
    expect(respawned).toBeLessThan(15);
  });

  it('keeps officers that are making progress', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 50, 60), walk(2, 20, 28)]);
    let nearSpawn = false;
    for (let t = 0; t < 2.4; t += DT) {
      police.update(DT, 1, suspect, () => undefined);
      physics.step(DT);
      if (officerXs(police).some((x) => x < 29)) nearSpawn = true;
    }
    expect(nearSpawn).toBe(false);
  });

  it('pushes officers standing on top of each other apart', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    const s: Suspect = { ...suspect, x: 110 };
    run(police, physics, 4, s, 1);
    const ps = officerPositions(police);
    expect(ps.length).toBeGreaterThan(1);
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i];
        const b = ps[j];
        expect(Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.z ?? 0) - (b?.z ?? 0))).toBeGreaterThan(0.6);
      }
    }
  });
});

describe('police hit reactions', () => {
  async function approach(damage: boolean): Promise<number> {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    run(police, physics, 1, suspect, 1);
    const nearest = (): number => police.hit({ x: -1, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 300)?.x ?? 0;
    const before = nearest();
    if (damage) {
      for (let index = 0; index < 2; index++) expect(police.damage(index, 10, 0, 0)?.killed).toBe(false);
    }
    run(police, physics, POLICE_BALANCE.hurtSeconds, suspect, 1);
    return before - nearest();
  }

  it('staggers: a non-lethal hit slows the officer for a moment', async () => {
    const free = await approach(false);
    const hurt = await approach(true);
    expect(free).toBeGreaterThan(0.8);
    expect(hurt).toBeLessThan(free - 0.6);
  });

  it('reports the officer position with each ray hit', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    police.update(DT, 1, suspect, () => undefined);
    const h = police.hit({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 300);
    expect(h?.x).toBeCloseTo(60, 0);
    expect(h?.z).toBeCloseTo(0, 0);
  });
});

function standing(police: PoliceSystem): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = [];
  police.positions(out);
  return out;
}

describe('police tactics', { timeout: 30000 }, () => {
  it('spread out: officers from one spawn point settle at different bearings', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    run(police, physics, 30, suspect, 3);
    const ps = standing(police);
    expect(ps.length).toBeGreaterThanOrEqual(5);
    const bins = new Set(ps.map((p) => Math.floor(((Math.atan2(p.z, p.x) + Math.PI) / (Math.PI * 2)) * 8)));
    expect(bins.size).toBeGreaterThanOrEqual(3);
    const angles = ps.map((p) => Math.atan2(p.z, p.x));
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(1.2);
  });

  it('stop inside the engage band instead of running up to the suspect', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    run(police, physics, 30, suspect, 3);
    const ds = standing(police).map((p) => Math.hypot(p.x, p.z));
    expect(ds.length).toBeGreaterThan(0);
    const slack = POLICE_BALANCE.engageSlack;
    // Backing off to reposition adds a few metres on either side.
    for (const d of ds) {
      expect(d).toBeGreaterThan(POLICE_BALANCE.engageMin - 4);
      expect(d).toBeLessThan(POLICE_BALANCE.engageMax * slack + 6);
    }
  });

  it('strafe in place while engaged rather than standing still', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    run(police, physics, 25, suspect, 1);
    const before = standing(police);
    run(police, physics, 4, suspect, 1);
    const after = standing(police);
    expect(before.length).toBe(after.length);
    let moved = 0;
    before.forEach((p, i) => {
      const q = after[i];
      moved += Math.hypot(p.x - (q?.x ?? 0), p.z - (q?.z ?? 0));
    });
    expect(moved).toBeGreaterThan(0.5);
  });

  it('go to the last known position without sight, not to where the suspect really is', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 55, 65)]);
    run(police, physics, 0.6, suspect, 1);
    // The suspect slips far away (out of sight range): officers only know the old spot.
    const gone: Suspect = { ...suspect, z: 130, x: 60 };
    run(police, physics, 6, gone, 1);
    const ps = standing(police);
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) {
      expect(p.z).toBeLessThan(25);
      expect(p.x).toBeLessThan(55);
    }
    // Arrived without seeing anyone: they search around that spot and stay there.
    run(police, physics, 40, gone, 1);
    for (const p of standing(police)) {
      expect(Math.hypot(p.x, p.z)).toBeLessThan(POLICE_BALANCE.searchRadius + 6);
    }
  });

  it('hold fire while a bystander is in the line of fire, and fire once it clears', async () => {
    const physics = await world();
    let calls = 0;
    let blocked = true;
    const police = system(physics, [walk(1, 55, 65)], [], () => {
      calls++;
      return blocked;
    });
    const shots: PoliceShot[] = [];
    run(police, physics, 20, suspect, 1, (shot) => shots.push(shot));
    expect(calls).toBeGreaterThan(0);
    expect(shots).toEqual([]);
    blocked = false;
    run(police, physics, 10, suspect, 1, (shot) => shots.push(shot));
    expect(shots.length).toBeGreaterThan(0);
  });

  it('sidestep out of the line of fire when the suspect aims at them', async () => {
    // From the same moment (the sim is deterministic): settled, strafing slowly — not already repositioning.
    const travelled = async (aimed: boolean): Promise<number> => {
      const physics = await world();
      const police = system(physics, [walk(1, 60, 60.01)]);
      run(police, physics, 25, suspect, 1);
      const trail: Array<{ x: number; z: number }> = [];
      for (let t = 0; t < 30; t += DT) {
        police.update(DT, 1, suspect, () => undefined);
        physics.step(DT);
        trail.push(standing(police)[0] ?? { x: 0, z: 0 });
        const a = trail[trail.length - 1] ?? { x: 0, z: 0 };
        const b = trail[trail.length - 19] ?? { x: 1e3, z: 0 };
        if (Math.hypot(a.x - b.x, a.z - b.z) < 0.3 * 2.4) break;
      }
      let path = 0;
      let last = standing(police)[0] ?? { x: 0, z: 0 };
      for (let t = 0; t < 0.6; t += DT) {
        const target = standing(police)[0] ?? last;
        const d = Math.hypot(target.x, target.z) || 1;
        const s: Suspect = aimed ? { ...suspect, armed: true, aimX: target.x / d, aimZ: target.z / d } : suspect;
        police.update(DT, 1, s, () => undefined);
        physics.step(DT);
        const now = standing(police)[0] ?? last;
        path += Math.hypot(now.x - last.x, now.z - last.z);
        last = now;
      }
      return path;
    };
    const aimed = await travelled(true);
    // Repositioning speed (about 4 m/s) at once, rather than the slow strafe (a burst may end then too, so the
    // unaimed run is only a floor).
    expect(aimed).toBeGreaterThan(0.6 * 3);
    expect(aimed).toBeGreaterThanOrEqual(await travelled(false));
  });

  it('keep slot points out of no-weapon zones', async () => {
    const zones: NoWeaponZone[] = [{ x: 14, z: 0, r: 6 }];
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)], zones);
    run(police, physics, 40, suspect, 2);
    for (const p of standing(police)) expect(Math.hypot(p.x - 14, p.z)).toBeGreaterThan(5);
  });
});

/** Deterministic LCG for fuzzing. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A short walk path centred on (x, z), along the bearing `a`. */
function walkAt(id: number, x: number, z: number, a: number): WalkPath {
  const tx = Math.cos(a) * 5;
  const tz = Math.sin(a) * 5;
  return {
    id,
    chunk: 'test',
    points: new Float32Array([x - tx, 0, z - tz, x + tx, 0, z + tz]),
    lengths: new Float32Array([0, 10]),
    length: 10,
    density: 1,
    kind: 0,
  };
}

/** Every shot: suspect outside every zone, muzzle outside, and the whole muzzle → impact segment stays out. */
function shotViolation(zones: readonly NoWeaponZone[], shot: PoliceShot, sanctuary: boolean): string | null {
  if (sanctuary) return 'fired at a suspect in sanctuary';
  if (insideZone(zones, shot.from.x, shot.from.z)) return 'fired from inside a zone';
  if (insideZone(zones, shot.to.x, shot.to.z)) return 'impact inside a zone';
  const dx = shot.to.x - shot.from.x;
  const dz = shot.to.z - shot.from.z;
  const d = Math.hypot(dx, dz);
  if (d > 1e-6 && rayZoneEntry(zones, shot.from.x, shot.from.z, dx / d, dz / d, d) < d) return 'line crosses a zone';
  return null;
}

describe('police safety fuzz (CLAUDE.md §11)', { timeout: 300000 }, () => {
  it('never fires at a suspect in sanctuary, from a zone, or across one', async () => {
    let shots = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = lcg(seed * 7919);
      const zones: NoWeaponZone[] = Array.from({ length: 1 + Math.floor(r() * 4) }, () => ({
        x: (r() - 0.5) * 70,
        z: (r() - 0.5) * 70,
        r: 3 + r() * 14,
      }));
      const physics = await world();
      const walks = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return walkAt(i + 1, Math.cos(a) * 60, Math.sin(a) * 60, a + 1.3);
      });
      const police = system(physics, walks, zones);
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
        x = Math.max(-45, Math.min(45, x + vx * DT));
        z = Math.max(-45, Math.min(45, z + vz * DT));
        const sanctuary = insideZone(zones, x, z);
        const aim = r() * Math.PI * 2;
        const s: Suspect = {
          x,
          y: 0,
          z,
          speed: Math.hypot(vx, vz),
          down: false,
          sanctuary,
          armed: r() < 0.3,
          aimX: Math.cos(aim),
          aimZ: Math.sin(aim),
        };
        const level = step % 1000 < 500 ? 3 : 5;
        police.update(DT, level, s, (shot) => {
          shots++;
          const v = shotViolation(zones, shot, sanctuary);
          if (v) throw new Error(`seed ${seed} step ${step}: ${v} (hit ${shot.hit})`);
        });
        physics.step(DT);
      }
    }
    expect(shots).toBeGreaterThan(50);
  });
});

describe('police spawning', { timeout: 60000 }, () => {
  it('never appear in plain view: only on the open path behind the camera', async () => {
    const physics = await world();
    // Two open paths, one in front of the camera (+x) and one behind it.
    const police = system(physics, [walk(1, 55, 65), walk(2, -65, -55)]);
    const looking: Suspect = { ...suspect, lookX: 1, lookZ: 0 };
    run(police, physics, 0.3, looking, 3);
    const ps = standing(police);
    expect(ps.length).toBe(POLICE_BALANCE.officers[3]);
    for (const p of ps) expect(p.x).toBeLessThan(0);
  });
});

describe('police last known position', { timeout: 60000 }, () => {
  it('officers spawned after the suspect slipped away go to the last known position', async () => {
    // A wall at x = −30 hides the suspect once they are past it.
    const physics = await world([{ x: -30, hx: 1 }]);
    const police = system(physics, [walk(1, 55, 65), walk(2, 10, 20)]);
    run(police, physics, 0.6, suspect, 1);
    const hidden: Suspect = { ...suspect, x: -60 };
    // More heat: reinforcements spawn 45–85 m from the live position (the x 10–20 path), out of its sight.
    run(police, physics, 25, hidden, 3);
    const ps = standing(police);
    expect(ps.length).toBeGreaterThan(2);
    for (const p of ps) expect(Math.hypot(p.x, p.z)).toBeLessThan(POLICE_BALANCE.searchRadius + 6);
  });

  it('a fresh chase after the heat cleared forgets the old position', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 55, 65)]);
    run(police, physics, 0.6, suspect, 1);
    run(police, physics, 15, { ...suspect, z: 130 }, 1);
    // Searching around the old spot; the heat clears for a moment (the suspect close enough that they stay) and a new
    // chase starts with the suspect out of sight to the north.
    run(police, physics, 0.1, { ...suspect, z: 30 }, 0);
    run(police, physics, 20, { ...suspect, z: 100 }, 1);
    const ps = standing(police);
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) expect(p.z).toBeGreaterThan(50);
  });
});

describe('police robustness', { timeout: 60000 }, () => {
  it('stays finite with the suspect exactly on an officer, dt 0 and a long dt', async () => {
    const physics = await world();
    const police = system(physics, [walk(1, 60, 60.01)]);
    const shots: PoliceShot[] = [];
    police.update(DT, 2, suspect, (s) => shots.push(s));
    const out: Array<{ x: number; z: number }> = [];
    for (const dt of [0, 0, 0.1, 0.1, DT]) {
      for (let i = 0; i < 40; i++) {
        police.positions(out);
        const o = out[0] ?? { x: 0, z: 0 };
        police.update(dt, 2, { ...suspect, x: o.x, z: o.z, armed: true, aimX: 0, aimZ: 1 }, (s) => shots.push(s));
        if (i === 5) police.damage(0, 1, o.x, o.z);
        if (dt > 0) physics.step(dt);
      }
    }
    police.positions(out);
    expect(out.length).toBeGreaterThan(0);
    for (const p of out) expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true);
    for (const s of shots) {
      for (const v of [s.from.x, s.from.y, s.from.z, s.to.x, s.to.y, s.to.z]) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('rejects balance ranges whose max is below the min', () => {
    expect(PoliceBalanceSchema.safeParse(POLICE_BALANCE).success).toBe(true);
    expect(PoliceBalanceSchema.safeParse({ ...POLICE_BALANCE, engageMin: 30, engageMax: 20 }).success).toBe(false);
    expect(PoliceBalanceSchema.safeParse({ ...POLICE_BALANCE, burstMin: 5, burstMax: 2 }).success).toBe(false);
    expect(CrewBalanceSchema.safeParse(CREW_BALANCE).success).toBe(true);
    expect(CrewBalanceSchema.safeParse({ ...CREW_BALANCE, coverMin: 3, coverMax: 1 }).success).toBe(false);
  });

  it('strafing into a wall turns round instead of pushing into it', async () => {
    // A 2.4 m corridor along x: every sideways strafe meets a wall within a metre.
    const physics = await world();
    const R = physics.rapier;
    for (const z of [-1.7, 1.7]) {
      physics.world.createCollider(R.ColliderDesc.cuboid(300, 10, 0.5).setTranslation(0, 5, z));
    }
    physics.step(DT);
    const police = system(physics, [walk(1, 60, 60.01)]);
    run(police, physics, 25, suspect, 1);
    const out: Array<{ x: number; z: number }> = [];
    let atWall = 0;
    let samples = 0;
    for (let i = 0; i < 60 * 12; i++) {
      police.update(DT, 1, suspect, () => undefined);
      physics.step(DT);
      police.positions(out);
      for (const p of out) {
        if (Math.abs(p.z) > 0.8) atWall++;
        samples++;
      }
    }
    // Pressed against a wall only until the next stuck check turns them round (~0.6 without it, measured).
    expect(samples).toBeGreaterThan(0);
    expect(atWall / samples).toBeLessThan(0.5);
  });
});

describe('police knockout falls', () => {
  it('a hit from behind falls forward (facing away), from the front mostly on the back (facing the shooter)', () => {
    const facing = (yaw: number): number => (-Math.sin(yaw) * 3 - Math.cos(yaw) * 4) / 5;
    const behind = knockOut(0, 3, 4, () => 0.99);
    expect(behind.kind).toBe('forward');
    expect(facing(behind.yaw)).toBeCloseTo(-1);
    const front = knockOut(0, 3, -4, () => 0.99);
    expect(front.kind).toBe('back');
    expect(Math.sin(front.yaw) * 3 + Math.cos(front.yaw) * -4).toBeLessThan(0);
    expect(fallYaw('crumpleLeft', 1.2, 3, 4)).toBe(1.2);
  });

  it('drops the aim and never sinks below the ground while a shot officer goes down', async () => {
    const physics = await world();
    const root = new Group();
    const nav = { walkList: () => [walk(1, 60, 60.01)] } as unknown as NavWorld;
    const police = new PoliceSystem(physics, nav, root, new MeshBasicMaterial());
    run(police, physics, 4, suspect, 1);
    const mesh = root.children[0] as Mesh;
    const tr = mesh.geometry.getAttribute('iTransform').array as Float32Array;
    const pr = mesh.geometry.getAttribute('iParams').array as Float32Array;
    // the officers fan out round the suspect: shoot along x at the line one of them stands on
    const target = officerPositions(police)[0];
    expect(target).toBeDefined();
    const h = police.hit({ x: -1, y: 1, z: target?.z ?? 0 }, { x: 1, y: 0, z: 0 }, 300);
    expect(h).not.toBeNull();
    if (!h) return;
    let slot = -1;
    for (let i = 0; i < 16; i++) if (Math.hypot((tr[i * 4] ?? 0) - h.x, (tr[i * 4 + 2] ?? 0) - h.z) < 0.01) slot = i;
    expect(slot).toBeGreaterThanOrEqual(0);
    const baseY = tr[slot * 4 + 1] ?? 0;
    expect(police.damage(h.index, 1000, h.x + 5, h.z)?.killed).toBe(true);
    for (let t = 0; t < 2.5; t += DT) {
      police.update(DT, 1, suspect, () => undefined);
      physics.step(DT);
      const tilt = pr[slot * 4 + 3] ?? 0;
      const pose = decodeGait(pr[slot * 4 + 2] ?? 0).pose;
      const y = tr[slot * 4 + 1] ?? 0;
      if (t > DT) expect(['none', 'collapse']).toContain(pose);
      if (pose === 'collapse') expect(y).toBeGreaterThanOrEqual(baseY - CROWD_MOTION.crumpleSink - 1e-4);
      else {
        expect(y).toBeGreaterThanOrEqual(baseY - 0.01);
        expect(tilt).toBeLessThanOrEqual(1e-6);
      }
    }
    const end = fallPose('forward', 2.5);
    expect(end.lift).toBeGreaterThan(0);
  });
});
