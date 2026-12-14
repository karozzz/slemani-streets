import type { Material, Object3D } from 'three/webgpu';
import { CREW_BALANCE, CREW_BOSS_LOOK, CREW_LOOK, type CrewBalance } from '../../content/combat';
import { CharacterBody } from '../../engine/physics/CharacterBody';
import type { Physics } from '../../engine/physics/Physics';
import { InstanceBatch } from '../../engine/render/InstanceBatch';
import { isHeadshot, rayCapsule, type V3 } from '../combat/Ballistics';
import { insideZone, rayZoneEntry, type NoWeaponZone } from '../combat/noWeaponZones';
import { aimedMuzzle, createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { lookColors } from '../player/OnFootPlayer';
import { AIM_BLEND_SECONDS, encodeGait, encodeRoll } from '../world/CrowdMaterial';
import { flinchAxes, knockOut, placeShot, type LineBlocked, type PoliceShot, type Suspect } from './Police';
import { fallPose, flinchPose, type FallKind, type FallPose } from './WalkerCrowd';

/** A shot fired by a crew member (same shape as a police shot). */
export type CrewShot = PoliceShot;

/** A point on the ground (world metres). */
export interface GroundPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Chance that a crew shot hits: falls linearly from `hitChanceNear` at point blank to `hitChanceFar` at
 * `shootRange`, lower against a target moving faster than 2 m/s. Pure (unit-tested).
 */
export function crewHitChance(distance: number, targetSpeed: number, b: CrewBalance = CREW_BALANCE): number {
  const t = Math.max(0, Math.min(1, distance / b.shootRange));
  const chance = b.hitChanceNear + (b.hitChanceFar - b.hitChanceNear) * t;
  return targetSpeed > 2 ? chance * b.movingTargetFactor : chance;
}

/**
 * Picks up to `count` spawn spots within `radius` of (cx, cz), at least `spacing` apart, that pass `accept`
 * (ground exists, not in a no-weapon zone, not on top of the player…). Spots from `candidates` (walk-path points:
 * sidewalks, so never inside a building) are tried first, then random points on rings around the centre. Pure.
 */
export function pickSpawnPoints(
  cx: number,
  cz: number,
  count: number,
  radius: number,
  rnd: () => number,
  accept: (x: number, z: number) => boolean,
  spacing: number,
  candidates: ReadonlyArray<{ readonly x: number; readonly z: number }> = [],
): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = [];
  const free = (x: number, z: number): boolean => out.every((p) => Math.hypot(p.x - x, p.z - z) >= spacing);
  const near = candidates.filter((c) => Math.hypot(c.x - cx, c.z - cz) <= radius);
  // Shuffle (Fisher–Yates) so the squad spreads over the whole area.
  for (let i = near.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const a = near[i] as { x: number; z: number };
    near[i] = near[j] as { x: number; z: number };
    near[j] = a;
  }
  for (const c of near) {
    if (out.length >= count) return out;
    if (free(c.x, c.z) && accept(c.x, c.z)) out.push({ x: c.x, z: c.z });
  }
  for (let attempt = 0; attempt < 200 && out.length < count; attempt++) {
    const a = rnd() * Math.PI * 2;
    const r = radius * (0.25 + 0.75 * Math.sqrt(rnd()));
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    if (free(x, z) && accept(x, z)) out.push({ x, z });
  }
  return out;
}

const RIFLE_MUZZLE = aimedMuzzle('rifle');
const PISTOL_MUZZLE = aimedMuzzle('pistol');

interface Member {
  boss: boolean;
  slot: number;
  body: CharacterBody | null;
  x: number;
  y: number;
  z: number;
  yaw: number;
  homeX: number;
  homeZ: number;
  health: number;
  /** Seconds since going down, or −1. */
  dead: number;
  phase: number;
  speed: number;
  fireIn: number;
  sightIn: number;
  sees: boolean;
  /** Arm aim blend weight, 0 (walking arms) to 1 (gun raised). */
  aim: number;
  strafe: number;
  strafeT: number;
  /** Seconds of flinch left after a non-lethal hit, and the push velocity it gives. */
  hurt: number;
  pushX: number;
  pushZ: number;
  hx: number;
  hz: number;
  /** How this member went down, once knocked out. */
  fall: FallKind;
  /** Offset from home (m) of this member's own spot, so a squad spreads out instead of stacking. */
  spotX: number;
  spotZ: number;
  /** Falls back to the boss when the squad is broken. */
  nervy: boolean;
  /** Shots left in this peek; seconds left repositioning, of which no-fire; seconds before aim can send to cover again. */
  shotsLeft: number;
  coverT: number;
  holdT: number;
  coverCool: number;
  /** Seconds left sidestepping because a bystander blocked the shot. */
  blockedT: number;
  /** Where the member stood at the last stuck check, and seconds until the next one. */
  checkX: number;
  checkZ: number;
  checkT: number;
}

/** What `CrewSystem.hit` reports: member index, ray distance, head hit, and where the member stands. */
export interface CrewHit {
  readonly index: number;
  readonly distance: number;
  readonly headshot: boolean;
  readonly x: number;
  readonly z: number;
}

const HEIGHT = 1.75;
const EYE = 1.6;
const STRIDE = 1.45;
const SIGHT_INTERVAL = 0.25;

/**
 * Hostile crew members for story missions (GDD §6.6, fictional only): spawned around a mission target, they hold
 * their spots, notice the player (sight or gunfire), sidestep, push forward a little and shoot. Each member is a
 * character capsule drawn from GPU-animated instance batches (crew and boss looks), like the police.
 */
export class CrewSystem {
  private readonly members: Member[] = [];
  private readonly batch: InstanceBatch;
  private readonly bossBatch: InstanceBatch;
  private readonly colors = lookColors(CREW_LOOK);
  private readonly bossColors = lookColors(CREW_BOSS_LOOK);
  private alerted = false;
  private seed = 7331;
  /** Members spawned for the current squad, and the boss's position while he stands (set each update). */
  private squadSize = 0;
  private bossUp = false;
  private bossX = 0;
  private bossZ = 0;
  private broken = false;
  private readonly goal = { x: 0, z: 0 };
  private readonly fallScratch: FallPose = { lift: 0, pitch: 0, roll: 0, gait: 0 };
  private readonly flinchScratch = { pitch: 0, roll: 0 };
  private readonly axes = { fwd: 0, right: 0 };
  private readonly losFrom: V3 = { x: 0, y: 0, z: 0 };
  private readonly losDir: V3 = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly physics: Physics,
    root: Object3D,
    material: Material,
    private readonly b: CrewBalance = CREW_BALANCE,
    private readonly zones: readonly NoWeaponZone[] = [],
    private readonly lineBlocked: LineBlocked | null = null,
  ) {
    this.batch = new InstanceBatch(
      createPedestrianGeometry(CREW_LOOK.outfit, {}, { weapon: 'rifle' }),
      material,
      b.max,
    );
    this.batch.mesh.name = 'crew';
    this.bossBatch = new InstanceBatch(
      createPedestrianGeometry(CREW_BOSS_LOOK.outfit, {}, { weapon: 'pistol' }),
      material,
      2,
    );
    this.bossBatch.mesh.name = 'crew_boss';
    root.add(this.batch.mesh, this.bossBatch.mesh);
  }

  private readonly rnd = (): number => {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  };

  /** Members still standing. */
  get alive(): number {
    let n = 0;
    for (const m of this.members) if (m.dead < 0) n++;
    return n;
  }

  /** The squad has noticed the player. */
  get isAlerted(): boolean {
    return this.alerted && this.alive > 0;
  }

  /**
   * Puts members on the given ground points (the first is the boss when `boss` is true), facing `faceX/faceZ`.
   * Returns how many were placed.
   */
  spawn(points: readonly GroundPoint[], boss: boolean, faceX: number, faceZ: number): number {
    let placed = 0;
    points.forEach((p, i) => {
      const isBoss = boss && i === 0;
      const batch = isBoss ? this.bossBatch : this.batch;
      if (this.members.length >= this.b.max) return;
      const slot = batch.add(isBoss ? this.bossColors : this.colors);
      if (slot < 0) return;
      const spotA = i * 2.39996;
      const spotR = isBoss ? 0 : this.b.spreadRadius * (0.4 + 0.6 * this.rnd());
      this.members.push({
        boss: isBoss,
        slot,
        body: new CharacterBody(this.physics, p.x, p.y + 0.05, p.z),
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: Math.atan2(-(faceX - p.x), -(faceZ - p.z)) + (this.rnd() - 0.5) * 1.2,
        homeX: p.x,
        homeZ: p.z,
        health: isBoss ? this.b.bossHealth : this.b.health,
        dead: -1,
        phase: this.rnd() * 6,
        speed: 0,
        fireIn: this.b.firstShotDelay + this.rnd(),
        sightIn: this.rnd() * SIGHT_INTERVAL,
        sees: false,
        aim: 0,
        strafe: this.rnd() < 0.5 ? -1 : 1,
        strafeT: this.rnd() * 2,
        hurt: 0,
        hx: 0,
        hz: 0,
        fall: 'back',
        pushX: 0,
        pushZ: 0,
        spotX: Math.cos(spotA) * spotR,
        spotZ: Math.sin(spotA) * spotR,
        nervy: this.rnd() < this.b.retreatShare,
        shotsLeft: this.b.burstMin + Math.floor(this.rnd() * (this.b.burstMax - this.b.burstMin + 1)),
        coverT: 0,
        holdT: 0,
        coverCool: 0,
        blockedT: 0,
        checkX: p.x,
        checkZ: p.z,
        checkT: this.b.stuckCheckSeconds,
      });
      placed++;
    });
    this.squadSize += placed;
    if (placed > 0) this.alerted = false;
    this.draw(0);
    return placed;
  }

  /** The player fired near (x, z): every member within `hearRadius` — and so the whole squad — is alerted. */
  hearShot(x: number, z: number): void {
    if (this.members.some((m) => m.dead < 0 && Math.hypot(m.x - x, m.z - z) <= this.b.hearRadius)) {
      this.alerted = true;
    }
  }

  /**
   * Steps every member against the player (`suspect`); `shoot` is called for each shot. Members never fire while
   * the player is in a no-weapon zone or down.
   */
  update(dt: number, s: Suspect, shoot: (shot: CrewShot) => void): void {
    let standing = 0;
    this.bossUp = false;
    for (const m of this.members) {
      if (m.dead >= 0) continue;
      standing++;
      if (m.boss) {
        this.bossUp = true;
        this.bossX = m.x;
        this.bossZ = m.z;
      }
    }
    this.broken = this.squadSize > 0 && standing / this.squadSize <= this.b.retreatFraction;
    for (let i = this.members.length - 1; i >= 0; i--) {
      const m = this.members[i] as Member;
      if (m.dead >= 0) {
        m.dead += dt;
        if (m.dead > this.b.bodySeconds) this.remove(i);
        continue;
      }
      const dist = Math.hypot(s.x - m.x, s.z - m.z);
      // Far away: stand still (their ground may have unloaded) — never despawned mid-mission.
      if (dist > this.b.freezeDistance) continue;
      m.sightIn -= dt;
      if (m.sightIn <= 0) {
        m.sightIn = SIGHT_INTERVAL;
        m.sees = !s.down && dist < this.b.sightRange && this.lineOfSight(m, s);
      }
      if (m.sees && dist < this.b.alertRadius) this.alerted = true;
      this.act(m, dt, dist, s, shoot);
    }
    this.draw(dt);
  }

  private startCover(m: Member, hold: boolean): void {
    const b = this.b;
    m.coverT = b.coverMin + this.rnd() * (b.coverMax - b.coverMin);
    m.holdT = hold ? m.coverT : 0;
    m.strafe = this.rnd() < 0.5 ? -1 : 1;
    m.strafeT = m.coverT;
    m.shotsLeft = b.burstMin + Math.floor(this.rnd() * (b.burstMax - b.burstMin + 1));
  }

  /**
   * The ground point (into `goal`) a member steps to: its own spot round home, the boss well behind it; pushing
   * forward when out of range or without a line; sweeping sideways to find one; in cover, a step back and aside;
   * and, when the squad is broken, falling back to the boss (or away from the player once he is down).
   */
  private pickGoal(m: Member, dist: number, ux: number, uz: number): void {
    const b = this.b;
    let gx = m.homeX + m.spotX;
    let gz = m.homeZ + m.spotZ;
    if (m.boss) {
      gx = m.homeX - ux * b.bossBack;
      gz = m.homeZ - uz * b.bossBack;
    }
    // Broken squad: the nervy ones fall back (and stay back, cover or not) — to the boss, or away from the player once
    // he is down.
    if (!m.boss && this.broken && m.nervy) {
      if (this.bossUp) {
        this.goal.x = this.bossX + m.spotX * 0.5;
        this.goal.z = this.bossZ + m.spotZ * 0.5;
      } else {
        this.goal.x = gx - ux * b.bossBack;
        this.goal.z = gz - uz * b.bossBack;
      }
      return;
    }
    if (m.coverT > 0) {
      const back = b.coverBackoff * b.coverMax;
      this.goal.x = gx - ux * back - uz * m.strafe * b.coverSide;
      this.goal.z = gz - uz * back + ux * m.strafe * b.coverSide;
      return;
    }
    const blind = !m.sees;
    const push = !m.boss && (blind || dist > b.shootRange * 0.85) ? b.leash : 0;
    const amp = b.strafe * (blind && !m.boss ? b.sweepFactor : 1);
    if (blind && m.strafeT > b.sweepSeconds) m.strafeT = b.sweepSeconds;
    this.goal.x = gx + ux * push - uz * m.strafe * amp;
    this.goal.z = gz + uz * push + ux * m.strafe * amp;
  }

  private act(m: Member, dt: number, dist: number, s: Suspect, shoot: (shot: CrewShot) => void): void {
    const b = this.b;
    const tx = s.x - m.x;
    const tz = s.z - m.z;
    const ux = tx / Math.max(dist, 0.01);
    const uz = tz / Math.max(dist, 0.01);
    m.coverT = Math.max(0, m.coverT - dt);
    m.holdT = Math.max(0, m.holdT - dt);
    m.coverCool = Math.max(0, m.coverCool - dt);
    m.blockedT = Math.max(0, m.blockedT - dt);
    let vx = 0;
    let vz = 0;
    if (this.alerted) {
      if (
        m.sees &&
        m.coverT <= 0 &&
        m.coverCool <= 0 &&
        s.armed === true &&
        s.aimX !== undefined &&
        s.aimZ !== undefined &&
        dist < b.aimWatchRange &&
        -(s.aimX * ux + s.aimZ * uz) > b.aimWatchDot
      ) {
        this.startCover(m, true);
        m.coverCool = b.coverCooldown;
      }
      // Hold the spot, sidestepping; the strafe direction flips on a timer (faster when sweeping for a line).
      m.strafeT -= dt;
      if (m.strafeT <= 0) {
        m.strafe = -m.strafe;
        m.strafeT = 1.2 + this.rnd() * 1.6;
      }
      this.pickGoal(m, dist, ux, uz);
      if (m.blockedT > 0) {
        // A bystander is in the line of fire: step sideways for a clear one.
        this.goal.x = m.x - uz * m.strafe * b.coverSide;
        this.goal.z = m.z + ux * m.strafe * b.coverSide;
      }
      const dx = this.goal.x - m.x;
      const dz = this.goal.z - m.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.35) {
        const sp = Math.min(b.runSpeed, d * 3);
        vx = (dx / d) * sp;
        vz = (dz / d) * sp;
      }
    }
    const hurting = m.hurt > 0;
    m.hurt = Math.max(0, m.hurt - dt);
    if (hurting) {
      vx *= b.hurtSpeedFactor;
      vz *= b.hurtSpeedFactor;
    }
    if (m.body) {
      m.body.move(dt, vx + (hurting ? m.pushX : 0), vz + (hurting ? m.pushZ : 0), false, 0);
      m.x = m.body.feet.x;
      m.y = m.body.feet.y;
      m.z = m.body.feet.z;
    }
    m.speed = Math.hypot(vx, vz);
    // Sidestepping into a wall: step the other way (and keep that way for a while).
    m.checkT -= dt;
    if (m.checkT <= 0) {
      if (m.speed > 1 && Math.hypot(m.x - m.checkX, m.z - m.checkZ) < b.stuckMinProgress) {
        m.strafe = -m.strafe;
        m.strafeT = Math.max(m.strafeT, 1.2);
      }
      m.checkX = m.x;
      m.checkZ = m.z;
      m.checkT = b.stuckCheckSeconds;
    }
    if (this.alerted) {
      const want = Math.atan2(-tx, -tz);
      let d = want - m.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      m.yaw += Math.sign(d) * Math.min(Math.abs(d), 7 * dt);
    }
    m.phase += ((m.speed * dt) / STRIDE) * Math.PI * 2;

    const shooting =
      this.alerted &&
      m.sees &&
      m.holdT <= 0 &&
      dist < b.shootRange &&
      !s.sanctuary &&
      !s.down &&
      this.clearOfZones(m, tx, tz, dist);
    if (!shooting) {
      m.fireIn = Math.max(m.fireIn, 0.5);
      return;
    }
    m.fireIn -= dt;
    if (m.fireIn > 0) return;
    const c = Math.cos(m.yaw);
    const sn = Math.sin(m.yaw);
    const muzzle = m.boss ? PISTOL_MUZZLE : RIFLE_MUZZLE;
    const mx = m.x + muzzle.right * c - muzzle.forward * sn;
    const my = m.y + muzzle.up;
    const mz = m.z - muzzle.right * sn - muzzle.forward * c;
    const hit = this.rnd() < crewHitChance(dist, s.speed, b);
    const to = { x: 0, y: 0, z: 0 };
    if (!placeShot(this.zones, this.lineBlocked, mx, my, mz, s, hit, this.rnd, to)) {
      // Someone (or a no-weapon zone) is in the way: hold fire and step sideways for a clear line.
      m.blockedT = b.blockedSidestep;
      m.strafe = -m.strafe;
      m.fireIn = 0.3;
      return;
    }
    m.fireIn = b.fireInterval * (0.8 + this.rnd() * 0.4);
    m.shotsLeft--;
    if (m.shotsLeft <= 0) this.startCover(m, true);
    shoot({ from: { x: mx, y: my, z: mz }, to, hit });
  }

  /** No zone covers the member and none lies on the line from the member to the suspect. */
  private clearOfZones(m: Member, tx: number, tz: number, dist: number): boolean {
    if (this.zones.length === 0) return true;
    if (dist < 0.01) return !insideZone(this.zones, m.x, m.z);
    return rayZoneEntry(this.zones, m.x, m.z, tx / dist, tz / dist, dist) >= dist;
  }

  private lineOfSight(m: Member, s: Suspect): boolean {
    const dx = s.x - m.x;
    const dy = s.y + 1.3 - (m.y + EYE);
    const dz = s.z - m.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1.2) return true;
    const dir = this.losDir;
    dir.x = dx / len;
    dir.y = dy / len;
    dir.z = dz / len;
    const start = this.losFrom;
    start.x = m.x + dir.x * 0.5;
    start.y = m.y + EYE + dir.y * 0.5;
    start.z = m.z + dir.z * 0.5;
    return this.physics.castRay(start, dir, len - 1.1) === null;
  }

  /** Nearest standing member hit by a ray. */
  hit(o: V3, dir: V3, maxDist: number): CrewHit | null {
    let best: CrewHit | null = null;
    let bestD = maxDist;
    this.members.forEach((m, index) => {
      if (m.dead >= 0) return;
      const d = rayCapsule(o, dir, bestD, m.x, m.y, m.z, HEIGHT, 0.28);
      if (d === null || d >= bestD) return;
      bestD = d;
      best = { index, distance: d, headshot: isHeadshot(o.y + dir.y * d, m.y, HEIGHT), x: m.x, z: m.z };
    });
    return best;
  }

  /** Damages a member (alerting the squad); at 0 health they fall away from (fromX, fromZ). */
  damage(
    index: number,
    amount: number,
    fromX: number,
    fromZ: number,
  ): { x: number; y: number; z: number; killed: boolean; boss: boolean } | null {
    const m = this.members[index];
    if (!m || m.dead >= 0) return null;
    this.alerted = true;
    m.health -= amount;
    m.sees = true;
    if (m.health > 0) {
      this.flinch(m, fromX, fromZ);
      return { x: m.x, y: m.y, z: m.z, killed: false, boss: m.boss };
    }
    m.dead = 0;
    const ko = knockOut(m.yaw, fromX - m.x, fromZ - m.z, this.rnd);
    m.fall = ko.kind;
    m.yaw = ko.yaw;
    m.body?.dispose();
    m.body = null;
    return { x: m.x, y: m.y, z: m.z, killed: true, boss: m.boss };
  }

  /** Non-lethal hit: a short stagger, a nudge away from the shooter, and the next shot comes later. */
  private flinch(m: Member, fromX: number, fromZ: number): void {
    const b = this.b;
    m.hurt = b.hurtSeconds;
    m.fireIn += b.hurtFireDelay;
    const dx = m.x - fromX;
    const dz = m.z - fromZ;
    const d = Math.hypot(dx, dz);
    const v = b.hurtPush / b.hurtSeconds;
    m.pushX = d > 0.001 ? (dx / d) * v : 0;
    m.pushZ = d > 0.001 ? (dz / d) * v : 0;
    m.hx = d > 0.001 ? dx / d : 0;
    m.hz = d > 0.001 ? dz / d : 0;
    if (m.coverT <= 0) this.startCover(m, false);
  }

  /** Standing members' positions (minimap / map blips). */
  positions(out: Array<{ x: number; z: number }>): void {
    out.length = 0;
    for (const m of this.members) if (m.dead < 0) out.push({ x: m.x, z: m.z });
  }

  /** Nearest standing member to (x, z), for probes. */
  nearest(x: number, z: number): { x: number; y: number; z: number; distance: number } | null {
    let best: { x: number; y: number; z: number; distance: number } | null = null;
    for (const m of this.members) {
      if (m.dead >= 0) continue;
      const d = Math.hypot(m.x - x, m.z - z);
      if (!best || d < best.distance) best = { x: m.x, y: m.y, z: m.z, distance: d };
    }
    return best;
  }

  /** Removes everyone (mission over, failed or retried). */
  clear(): void {
    for (let i = this.members.length - 1; i >= 0; i--) this.remove(i);
    this.alerted = false;
    this.squadSize = 0;
    this.draw(0);
  }

  private draw(dt: number): void {
    for (const m of this.members) {
      const batch = m.boss ? this.bossBatch : this.batch;
      if (m.dead >= 0) {
        const f = fallPose(m.fall, m.dead, this.fallScratch);
        // Sink away over the last second, below whatever lift the fall settled at.
        const sink = Math.max(0, m.dead - (this.b.bodySeconds - 1));
        batch.set(
          m.slot,
          m.x,
          m.y + f.lift - 0.5 * sink,
          m.z,
          m.yaw,
          1,
          m.phase,
          f.gait,
          f.roll !== 0 ? encodeRoll(f.roll) : f.pitch,
        );
        continue;
      }
      const amp = m.speed < 0.2 ? 0 : Math.min(1.3, 0.55 + m.speed * 0.12);
      m.aim = Math.max(0, Math.min(1, m.aim + (this.alerted ? dt : -dt) / AIM_BLEND_SECONDS));
      const pose = m.aim > 0 ? (m.boss ? 'oneHand' : 'twoHands') : 'none';
      let tilt = 0;
      if (m.hurt > 0) {
        flinchAxes(m.yaw, m.hx, m.hz, this.axes);
        const fl = flinchPose(
          m.hurt,
          this.b.hurtSeconds,
          this.b.hurtLean,
          this.b.hurtRoll,
          this.axes.fwd,
          this.axes.right,
          this.flinchScratch,
        );
        tilt = fl.roll !== 0 ? encodeRoll(fl.roll) : fl.pitch;
      }
      batch.set(m.slot, m.x, m.y, m.z, m.yaw, 1, m.phase, encodeGait(amp, pose, m.aim), tilt);
    }
    this.batch.commit();
    this.bossBatch.commit();
  }

  private remove(i: number): void {
    const m = this.members[i] as Member;
    m.body?.dispose();
    const batch = m.boss ? this.bossBatch : this.batch;
    const moved = batch.swapRemove(m.slot);
    if (moved >= 0) {
      const other = this.members.find((p) => p.boss === m.boss && p.slot === moved);
      if (other) other.slot = m.slot;
    }
    this.members[i] = this.members[this.members.length - 1] as Member;
    this.members.pop();
  }
}
