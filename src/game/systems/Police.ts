import type { Material, Object3D } from 'three/webgpu';
import { ARREST } from '../../content/arrest';
import { POLICE_CARS } from '../../content/policeCars';
import { CIVILIAN_BALANCE, POLICE_BALANCE, POLICE_LOOK } from '../../content/combat';
import { samplePolyline, type PathPose } from '../../engine/nav/NavData';
import type { NavWorld } from '../../engine/nav/NavWorld';
import { CharacterBody } from '../../engine/physics/CharacterBody';
import type { Physics } from '../../engine/physics/Physics';
import { InstanceBatch } from '../../engine/render/InstanceBatch';
import { isHeadshot, rayCapsule, type V3 } from '../combat/Ballistics';
import { rayZoneEntry, insideZone, type NoWeaponZone } from '../combat/noWeaponZones';
import { aimedMuzzle, createPedestrianGeometry } from '../factories/createPedestrianGeometry';
import { livePursuit } from '../features/policeCars';
import { liveStop, newStop, resetStop, stepStop } from '../features/policeStop';
import { lookColors } from '../player/OnFootPlayer';
import { AIM_BLEND_SECONDS, encodeGait, encodeRoll } from '../world/CrowdMaterial';
import { chooseFall, fallPose, flinchPose, isBehind, type FallKind, type FallPose } from './WalkerCrowd';

/**
 * The yaw a knocked-out person takes for `kind`, given the shooter at (dx, dz) from them: a fall onto the back faces
 * the shooter, a fall onto the front faces away, and a crumple keeps the current yaw. Pure.
 */
export function fallYaw(kind: FallKind, yaw: number, dx: number, dz: number): number {
  if (kind === 'back') return Math.atan2(-dx, -dz);
  if (kind === 'forward') return Math.atan2(dx, dz);
  return yaw;
}

/** Picks the knockout fall for a person facing `yaw` shot from (dx, dz) away, and the yaw they land with. */
export function knockOut(yaw: number, dx: number, dz: number, rnd: () => number): { kind: FallKind; yaw: number } {
  const kind = chooseFall(isBehind(yaw, dx, dz), rnd);
  return { kind, yaw: fallYaw(kind, yaw, dx, dz) };
}

/** The forward and right components (−1..1) of a flinch push direction (hx, hz) in the body's frame, into `out`. */
export function flinchAxes(yaw: number, hx: number, hz: number, out: { fwd: number; right: number }): void {
  out.fwd = -hx * Math.sin(yaw) - hz * Math.cos(yaw);
  out.right = hx * Math.cos(yaw) - hz * Math.sin(yaw);
}

const MUZZLE = aimedMuzzle('pistol');

interface Officer {
  slot: number;
  body: CharacterBody | null;
  x: number;
  y: number;
  z: number;
  yaw: number;
  health: number;
  /** Seconds since knocked out, or −1. */
  dead: number;
  phase: number;
  speed: number;
  fireIn: number;
  sightIn: number;
  sees: boolean;
  /** Arm aim blend weight, 0 (walking arms) to 1 (pistol raised). */
  aim: number;
  /** Sidestep direction (±1) and time left, to get round walls. */
  dodge: number;
  dodgeT: number;
  checkX: number;
  checkZ: number;
  checkT: number;
  /** Seconds spent making no progress toward the suspect while trying to move. */
  stuckT: number;
  /** Seconds of flinch left after a non-lethal hit, the push velocity it gives and its unit direction. */
  hurt: number;
  pushX: number;
  pushZ: number;
  hx: number;
  hz: number;
  /** How this officer went down, once knocked out. */
  fall: FallKind;
  /** Approach bearing around the suspect (rad), and the distance (m) the officer stops at. */
  bearing: number;
  engage: number;
  /** In position: stopped (strafing) and shooting. `travel` is true while heading for a goal point. */
  engaged: boolean;
  travel: boolean;
  goalX: number;
  goalZ: number;
  orbitT: number;
  /** Strafe direction (±1) and seconds until it flips. */
  strafe: number;
  strafeT: number;
  /** Shots left in this peek; seconds left repositioning, of which no-fire; seconds before aim can send to cover again. */
  shotsLeft: number;
  coverT: number;
  holdT: number;
  coverCool: number;
  /** Seconds left sidestepping because a bystander blocked the shot. */
  blockedT: number;
  searchX: number;
  searchZ: number;
  searchT: number;
}

/** The player as police see it. */
export interface Suspect {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly speed: number;
  readonly down: boolean;
  /** In a sacred or memorial place: officers follow but never fire there (CLAUDE.md §11). */
  readonly sanctuary: boolean;
  /** Horizontal unit view direction of the camera: a stuck officer behind the player is respawned unseen. */
  readonly lookX?: number | undefined;
  readonly lookZ?: number | undefined;
  /** Horizontal unit aim direction and whether the weapon is raised: officers sidestep out of the line of fire. */
  readonly aimX?: number | undefined;
  readonly aimZ?: number | undefined;
  readonly armed?: boolean | undefined;
}

/** True when a bystander (children included) stands on the segment: nobody fires then. */
export type LineBlocked = (
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
) => boolean;

/** True when a shot from (mx, mz) to (tx, tz) starts and ends outside every zone and never crosses one. Pure. */
export function shotClearOfZones(
  zones: readonly NoWeaponZone[],
  mx: number,
  mz: number,
  tx: number,
  tz: number,
): boolean {
  if (zones.length === 0) return true;
  if (insideZone(zones, mx, mz) || insideZone(zones, tx, tz)) return false;
  const dx = tx - mx;
  const dz = tz - mz;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return true;
  return rayZoneEntry(zones, mx, mz, dx / d, dz / d, d) >= d;
}

/** Height (m) above the feet that police and crews aim at, and where a miss that must stay on the line goes. */
const CHEST = 1.2;
const OVER_HEAD = 2.3;

/**
 * Where an aimed shot from the muzzle (mx, my, mz) at the suspect lands, written into `to`: the chest on a hit, a
 * scattered point around the suspect on a miss — pulled back onto the suspect's line (over the head) when the
 * scatter would cross a no-weapon zone. Returns false when the shot must not be fired: the muzzle or the line is in
 * or across a zone, or a bystander stands on the aim line or the actual shot line (CLAUDE.md §11).
 */
export function placeShot(
  zones: readonly NoWeaponZone[],
  lineBlocked: LineBlocked | null,
  mx: number,
  my: number,
  mz: number,
  s: Suspect,
  hit: boolean,
  rnd: () => number,
  to: V3,
): boolean {
  const miss = hit ? 0 : 0.8 + rnd() * 1.6;
  const ang = rnd() * TWO_PI;
  const lift = hit ? 0 : rnd() - 0.3;
  to.x = s.x + Math.cos(ang) * miss;
  to.y = s.y + CHEST + lift;
  to.z = s.z + Math.sin(ang) * miss;
  if (!hit && !shotClearOfZones(zones, mx, mz, to.x, to.z)) {
    to.x = s.x;
    to.y = s.y + OVER_HEAD;
    to.z = s.z;
  }
  if (!shotClearOfZones(zones, mx, mz, to.x, to.z)) return false;
  if (!lineBlocked) return true;
  if (lineBlocked(mx, my, mz, s.x, s.y + CHEST, s.z)) return false;
  return hit || !lineBlocked(mx, my, mz, to.x, to.y, to.z);
}

const GOLDEN = 0.6180339887;
const TWO_PI = Math.PI * 2;

/** Wraps an angle difference into (−π, π]. */
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** What `PoliceSystem.hit` reports: officer index, ray distance, head hit, and where the officer stands. */
export interface OfficerHit {
  readonly index: number;
  readonly distance: number;
  readonly headshot: boolean;
  readonly x: number;
  readonly z: number;
}

/** An officer's shot: muzzle → aim point, and whether it hits the player. */
export interface PoliceShot {
  readonly from: V3;
  readonly to: V3;
  readonly hit: boolean;
}

const HEIGHT = 1.75;
const EYE = 1.6;
const MAX_OFFICERS = 12;
const STRIDE = 1.45;
/** Line-of-sight checks per officer per second. */
const SIGHT_INTERVAL = 0.25;

/**
 * Fictional city police on foot (GDD §6.5): spawn out of the way around the player as heat rises, run at them,
 * stop to shoot when they have a clear line of sight, and can be knocked down. Each officer is a character capsule
 * (so they collide with the city) drawn from one GPU-animated instance batch.
 */
export class PoliceSystem {
  private readonly officers: Officer[] = [];
  private readonly batch: InstanceBatch;
  private readonly colors = lookColors(POLICE_LOOK);
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly sep = { x: 0, z: 0 };
  private seed = 4242;
  /** Last known position of the suspect, shared over the radio by whoever saw them last. */
  private lkpX = 0;
  private lkpZ = 0;
  private hasLkp = false;
  private spawned = 0;
  private readonly mv = { x: 0, z: 0 };
  private readonly fallScratch: FallPose = { lift: 0, pitch: 0, roll: 0, gait: 0 };
  private readonly flinchScratch = { pitch: 0, roll: 0 };
  private readonly axes = { fwd: 0, right: 0 };
  private readonly losFrom: V3 = { x: 0, y: 0, z: 0 };
  private readonly losDir: V3 = { x: 0, y: 0, z: 0 };
  /** The level-one stop (G15) of this wanted spell. */
  private readonly stop = newStop();
  /** This step the officers are calling a stop: guns down, they walk up instead of flanking and firing. */
  private calm = false;
  /** Heat level the police ask to be raised to (a refused stop), read once by `takeEscalation`. */
  private escalation = 0;

  constructor(
    private readonly physics: Physics,
    private readonly nav: NavWorld,
    root: Object3D,
    material: Material,
    private readonly zones: readonly NoWeaponZone[] = [],
    private readonly lineBlocked: LineBlocked | null = null,
  ) {
    this.batch = new InstanceBatch(
      createPedestrianGeometry(POLICE_LOOK.outfit, {}, { weapon: 'pistol' }),
      material,
      MAX_OFFICERS,
    );
    this.batch.mesh.name = 'police';
    root.add(this.batch.mesh);
  }

  private readonly rnd = (): number => {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  };

  get count(): number {
    let n = 0;
    for (const o of this.officers) if (o.dead < 0) n++;
    return n;
  }

  /**
   * Steps every officer. `level` is the heat level; `shoot` is called for each shot fired. Returns whether any
   * officer currently sees the suspect.
   */
  update(dt: number, level: number, suspect: Suspect, shoot: (shot: PoliceShot) => void): boolean {
    const b = POLICE_BALANCE;
    if (level === 0) resetStop(this.stop);
    const stopCall = liveStop.enabled && level === ARREST.level && !suspect.down && this.stop.phase !== 'refused';
    // A stop that ended with the fine: the officers stand down and nobody watches until the heat is gone.
    const standDown = stopCall && this.stop.phase === 'complied';
    this.calm = stopCall && !standDown;
    const want = level > 0 && !suspect.down && !standDown ? (b.officers[level] ?? 0) : 0;
    // Patrol cars (G14, `TrafficSystem`) answer the same heat; a stop that ended with the fine sends them off too.
    livePursuit.level = want > 0 ? level : 0;
    livePursuit.y = suspect.y;
    if (livePursuit.rammed) {
      livePursuit.rammed = false;
      if (level > 0) this.escalation = Math.max(this.escalation, ARREST.refusedLevel);
    }
    if (want === 0) livePursuit.doors = 0;
    if (want === 0) this.hasLkp = false;
    else if (!this.hasLkp) this.setLkp(suspect.x, suspect.z);
    if (this.count < want) this.spawn(suspect);
    let seen = livePursuit.carsSee && want > 0;
    let nearestSeeing = Infinity;
    let officerNear = false;
    for (let i = this.officers.length - 1; i >= 0; i--) {
      const o = this.officers[i] as Officer;
      const dist = Math.hypot(suspect.x - o.x, suspect.z - o.z);
      if (o.dead >= 0) {
        o.dead += dt;
        if (o.dead > CIVILIAN_BALANCE.bodySeconds * 0.5 || dist > b.despawn) this.remove(i);
        continue;
      }
      // Heat gone: they give up and leave; out of range: gone.
      if (dist > b.despawn || (want === 0 && dist > 40)) {
        this.remove(i);
        continue;
      }
      if (dist < POLICE_CARS.officerNearby) officerNear = true;
      o.sightIn -= dt;
      if (o.sightIn <= 0) {
        o.sightIn = SIGHT_INTERVAL;
        o.sees = !suspect.down && dist < b.sightRange && this.lineOfSight(o, suspect);
        // Only a fresh sighting updates the radio'd position; a stale flag must not leak where the suspect is now.
        if (o.sees && want > 0) this.setLkp(suspect.x, suspect.z);
      }
      if (o.sees && want > 0) {
        seen = true;
        nearestSeeing = Math.min(nearestSeeing, dist);
      }
      this.act(o, dt, dist, want > 0, suspect, shoot);
      if (want > 0 && o.stuckT >= b.stuckSeconds && this.offscreen(o, dist, suspect)) {
        this.remove(i);
        this.spawn(suspect, true);
      }
    }
    livePursuit.officerNear = officerNear;
    // A patrol car's sighting is radioed too, so officers on foot and cars share one last seen spot.
    if (livePursuit.carsSee && want > 0) this.setLkp(suspect.x, suspect.z);
    livePursuit.searching = want > 0 && !seen;
    livePursuit.lkpX = this.lkpX;
    livePursuit.lkpZ = this.lkpZ;
    if (this.calm) {
      const phase = stepStop(
        this.stop,
        dt,
        {
          officerDistance: nearestSeeing,
          armed: suspect.armed === true,
          speed: suspect.speed,
          inCar: liveStop.inCar,
          quiet: liveStop.quiet || suspect.sanctuary,
        },
        ARREST,
      );
      if (phase === 'refused') this.escalation = Math.max(this.escalation, ARREST.refusedLevel);
    }
    liveStop.phase = this.stop.phase;
    liveStop.progress = this.calm ? Math.min(1, this.stop.waited / ARREST.holdSeconds) : 0;
    this.draw(dt);
    return seen && !standDown;
  }

  /** The heat level the police ask for (a refused stop), once; 0 when nothing happened since the last call. */
  takeEscalation(): number {
    const level = this.escalation;
    this.escalation = 0;
    return level;
  }

  private setLkp(x: number, z: number): void {
    this.lkpX = x;
    this.lkpZ = z;
    this.hasLkp = true;
  }

  private startCover(o: Officer, hold: boolean): void {
    const b = POLICE_BALANCE;
    o.coverT = b.coverMin + this.rnd() * (b.coverMax - b.coverMin);
    o.holdT = hold ? o.coverT : 0;
    o.strafe = this.rnd() < 0.5 ? -1 : 1;
    o.shotsLeft = b.burstMin + Math.floor(this.rnd() * (b.burstMax - b.burstMin + 1));
  }

  /** Puts the point (x, z) into `mv`, moved out of any no-weapon zone it falls in. */
  private outsideZones(x: number, z: number): void {
    this.mv.x = x;
    this.mv.z = z;
    for (let i = 0; i < this.zones.length; i++) {
      const zn = this.zones[i] as NoWeaponZone;
      const r = zn.r + POLICE_BALANCE.zonePadding;
      const dx = this.mv.x - zn.x;
      const dz = this.mv.z - zn.z;
      const d = Math.hypot(dx, dz);
      if (d >= r) continue;
      if (d < 0.01) {
        this.mv.x = zn.x + r;
      } else {
        this.mv.x = zn.x + (dx / d) * r;
        this.mv.z = zn.z + (dz / d) * r;
      }
    }
  }

  /** Velocity (into `mv`) running at `speed` toward (gx, gz) with the sidestep when stuck; sets `travel`. */
  private steer(o: Officer, dt: number, gx: number, gz: number, speed: number): void {
    const b = POLICE_BALANCE;
    const dx = gx - o.x;
    const dz = gz - o.z;
    const d = Math.hypot(dx, dz);
    o.goalX = gx;
    o.goalZ = gz;
    if (d < 1) {
      this.mv.x = 0;
      this.mv.z = 0;
      o.travel = false;
      return;
    }
    o.travel = true;
    const ux = dx / d;
    const uz = dz / d;
    let vx = ux * speed;
    let vz = uz * speed;
    if (o.dodgeT > 0) {
      o.dodgeT -= dt;
      vx = (vx + -uz * o.dodge * b.runSpeed) * 0.7;
      vz = (vz + ux * o.dodge * b.runSpeed) * 0.7;
    }
    this.mv.x = vx;
    this.mv.z = vz;
  }

  private act(
    o: Officer,
    dt: number,
    dist: number,
    hunting: boolean,
    s: Suspect,
    shoot: (shot: PoliceShot) => void,
  ): void {
    const b = POLICE_BALANCE;
    const tx = s.x - o.x;
    const tz = s.z - o.z;
    const ux = tx / Math.max(dist, 0.01);
    const uz = tz / Math.max(dist, 0.01);
    const hurting = o.hurt > 0;
    o.hurt = Math.max(0, o.hurt - dt);
    o.coverT = Math.max(0, o.coverT - dt);
    o.holdT = Math.max(0, o.holdT - dt);
    o.coverCool = Math.max(0, o.coverCool - dt);
    o.blockedT = Math.max(0, o.blockedT - dt);
    const sees = hunting && o.sees && !s.down;
    let vx = 0;
    let vz = 0;
    o.engaged = false;
    o.travel = false;
    let lookX = tx;
    let lookZ = tz;
    if (!hunting) {
      vx = -ux * b.runSpeed * 0.5;
      vz = -uz * b.runSpeed * 0.5;
    } else if (sees && this.calm) {
      this.approach(o, dt, dist, ux, uz, s);
      vx = this.mv.x;
      vz = this.mv.z;
    } else if (sees) {
      // Bearing of the officer around the suspect, and how far it still is from its approach slot.
      const aOff = Math.atan2(-tz, -tx);
      const diff = wrapAngle(o.bearing - aOff);
      const inRing = dist <= o.engage * b.engageSlack;
      const placed = Math.abs(diff) < b.slotTolerance || o.orbitT > b.orbitSeconds;
      if ((inRing && placed) || o.coverT > 0) {
        o.engaged = true;
        this.engagedMove(o, dt, dist, ux, uz, s);
      } else {
        if (inRing) o.orbitT += dt;
        const fade = 1 - Math.max(0, Math.min(1, (dist - o.engage * b.engageSlack) / b.flankFade));
        const step = Math.max(-b.flankStep, Math.min(b.flankStep, diff)) * fade;
        const r = Math.max(o.engage, dist - b.flankLead);
        this.outsideZones(s.x + Math.cos(aOff + step) * r, s.z + Math.sin(aOff + step) * r);
        this.steer(o, dt, this.mv.x, this.mv.z, b.runSpeed);
      }
      vx = this.mv.x;
      vz = this.mv.z;
    } else if (this.hasLkp) {
      // No sight: only the last known position is known, never the live one.
      const lx = this.lkpX - o.x;
      const lz = this.lkpZ - o.z;
      lookX = lx;
      lookZ = lz;
      if (Math.hypot(lx, lz) > b.lkpReach) {
        this.steer(o, dt, this.lkpX, this.lkpZ, b.runSpeed);
      } else {
        o.searchT -= dt;
        if (o.searchT <= 0) {
          o.searchT = b.searchInterval * (0.7 + this.rnd() * 0.6);
          const a = this.rnd() * TWO_PI;
          const r = Math.sqrt(this.rnd()) * b.searchRadius;
          o.searchX = this.lkpX + Math.cos(a) * r;
          o.searchZ = this.lkpZ + Math.sin(a) * r;
        }
        this.steer(o, dt, o.searchX, o.searchZ, b.runSpeed * 0.5);
        o.travel = false;
      }
      vx = this.mv.x;
      vz = this.mv.z;
    }
    if (hurting) {
      vx *= b.hurtSpeedFactor;
      vz *= b.hurtSpeedFactor;
    }
    if (o.body) {
      this.separate(o);
      o.body.move(dt, vx + this.sep.x + (hurting ? o.pushX : 0), vz + this.sep.z + (hurting ? o.pushZ : 0), false, 0);
      o.x = o.body.feet.x;
      o.y = o.body.feet.y;
      o.z = o.body.feet.z;
    }
    o.speed = Math.hypot(vx, vz);
    // Stuck against a wall: sidestep for a moment. Progress is measured toward the goal point, so sliding along a
    // wall keeps the stuck clock running until the officer really gets through.
    o.checkT -= dt;
    if (o.checkT <= 0) {
      const gx = o.goalX - o.x;
      const gz = o.goalZ - o.z;
      const toward = ((o.x - o.checkX) * gx + (o.z - o.checkZ) * gz) / Math.max(Math.hypot(gx, gz), 0.01);
      const blocked = hunting && o.travel && o.speed > 1 && toward < b.stuckMinProgress;
      if (blocked && o.dodgeT <= 0) {
        o.dodge = this.rnd() < 0.5 ? -1 : 1;
        o.dodgeT = 1.4;
      }
      o.stuckT = blocked ? o.stuckT + b.stuckCheckSeconds : 0;
      // Strafing or backing off into a wall: strafe the other way (and keep that way for a while).
      if (o.engaged && o.speed > 1 && Math.hypot(o.x - o.checkX, o.z - o.checkZ) < b.stuckMinProgress) {
        o.strafe = -o.strafe;
        o.strafeT = Math.max(o.strafeT, b.strafeMin);
      }
      o.checkX = o.x;
      o.checkZ = o.z;
      o.checkT = b.stuckCheckSeconds;
    }
    const face = o.engaged || o.speed < 0.2 ? Math.atan2(-lookX, -lookZ) : Math.atan2(-vx, -vz);
    let d = face - o.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    o.yaw += Math.sign(d) * Math.min(Math.abs(d), 8 * dt);
    o.phase += ((o.speed * dt) / STRIDE) * Math.PI * 2;

    const shooting =
      hunting &&
      sees &&
      !this.calm &&
      dist < b.shootRange &&
      !s.sanctuary &&
      o.holdT <= 0 &&
      this.clearOfZones(o, tx, tz, dist);
    if (!shooting) {
      o.fireIn = Math.max(o.fireIn, 0.4);
      return;
    }
    o.fireIn -= dt;
    if (o.fireIn > 0) return;
    const c = Math.cos(o.yaw);
    const sn = Math.sin(o.yaw);
    // Pistol muzzle, right arm raised forward (the ped faces −Z).
    const mx = o.x + MUZZLE.right * c - MUZZLE.forward * sn;
    const my = o.y + MUZZLE.up;
    const mz = o.z - MUZZLE.right * sn - MUZZLE.forward * c;
    const t = Math.min(1, dist / b.shootRange);
    let chance = b.hitChanceNear + (b.hitChanceFar - b.hitChanceNear) * t;
    if (s.speed > 2) chance *= b.movingTargetFactor;
    const hit = this.rnd() < chance;
    const to = { x: 0, y: 0, z: 0 };
    if (!placeShot(this.zones, this.lineBlocked, mx, my, mz, s, hit, this.rnd, to)) {
      // Someone (or a no-weapon zone) is in the way: hold fire and sidestep for a clear line.
      o.blockedT = b.blockedSidestep;
      o.strafe = -o.strafe;
      o.fireIn = 0.3;
      return;
    }
    o.fireIn = b.fireInterval * (0.8 + this.rnd() * 0.4);
    o.shotsLeft--;
    if (o.shotsLeft <= 0) this.startCover(o, true);
    shoot({ from: { x: mx, y: my, z: mz }, to, hit });
  }

  /**
   * Calling a stop: walk straight up to the suspect (running while far) and wait a step away, beside a car's door when
   * they drive; the goal is kept out of no-weapon zones, so officers wait at a zone's edge. Velocity → `mv`.
   */
  private approach(o: Officer, dt: number, dist: number, ux: number, uz: number, s: Suspect): void {
    const stand = liveStop.inCar ? ARREST.approachCar : ARREST.approachFoot;
    if (dist <= stand) {
      this.mv.x = 0;
      this.mv.z = 0;
      o.travel = false;
      return;
    }
    this.outsideZones(s.x - ux * stand, s.z - uz * stand);
    this.steer(o, dt, this.mv.x, this.mv.z, dist < ARREST.walkWithin ? ARREST.walkSpeed : POLICE_BALANCE.runSpeed);
  }

  /**
   * In position: hold the engage distance, strafe a little between shots, and break line (sidestep and back off) when
   * the burst is spent, after a hit, when the suspect's gun points here, or to get round a bystander. Velocity → `mv`.
   */
  private engagedMove(o: Officer, dt: number, dist: number, ux: number, uz: number, s: Suspect): void {
    const b = POLICE_BALANCE;
    if (
      o.coverT <= 0 &&
      o.coverCool <= 0 &&
      s.armed === true &&
      s.aimX !== undefined &&
      s.aimZ !== undefined &&
      dist < b.aimWatchRange &&
      -(s.aimX * ux + s.aimZ * uz) > b.aimWatchDot
    ) {
      this.startCover(o, true);
      o.coverCool = b.coverCooldown;
    }
    o.strafeT -= dt;
    if (o.strafeT <= 0) {
      o.strafe = -o.strafe;
      o.strafeT = b.strafeMin + this.rnd() * (b.strafeMax - b.strafeMin);
    }
    let radial = Math.max(-2, Math.min(2, dist - o.engage)) * 0.8;
    let tang = o.strafe * b.strafeSpeed;
    if (o.coverT > 0) {
      radial = -b.coverBackoff;
      tang = o.strafe * b.runSpeed * 0.8;
    } else if (o.blockedT > 0) {
      radial = 0;
      tang = o.strafe * b.runSpeed * 0.7;
    }
    this.mv.x = ux * radial - uz * tang;
    this.mv.z = uz * radial + ux * tang;
  }

  /** No zone covers the officer and none lies on the line from the officer to the suspect. */
  private clearOfZones(o: Officer, tx: number, tz: number, dist: number): boolean {
    if (this.zones.length === 0) return true;
    if (dist < 0.01) return !insideZone(this.zones, o.x, o.z);
    return rayZoneEntry(this.zones, o.x, o.z, tx / dist, tz / dist, dist) >= dist;
  }

  /** Velocity (into `sep`) that pushes `o` away from officers closer than the separation radius. */
  private separate(o: Officer): void {
    const b = POLICE_BALANCE;
    this.sep.x = 0;
    this.sep.z = 0;
    for (const p of this.officers) {
      if (p === o || p.dead >= 0) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d >= b.separationRadius) continue;
      const push = b.separationSpeed * (1 - d / b.separationRadius);
      if (d < 0.001) {
        const a = o.slot * 2.4;
        this.sep.x += Math.cos(a) * push;
        this.sep.z += Math.sin(a) * push;
      } else {
        this.sep.x += (dx / d) * push;
        this.sep.z += (dz / d) * push;
      }
    }
  }

  /** True when the player cannot see this officer: far away, out of line of sight, or behind the camera. */
  private offscreen(o: Officer, dist: number, s: Suspect): boolean {
    const b = POLICE_BALANCE;
    if (dist > b.offscreenDistance || !o.sees) return true;
    if (s.lookX === undefined || s.lookZ === undefined || dist < 0.01) return false;
    return ((o.x - s.x) * s.lookX + (o.z - s.z) * s.lookZ) / dist < b.viewConeCos;
  }

  private lineOfSight(o: { x: number; y: number; z: number }, s: Suspect): boolean {
    const dx = s.x - o.x;
    const dy = s.y + 1.3 - (o.y + EYE);
    const dz = s.z - o.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1.2) return true;
    const dir = this.losDir;
    dir.x = dx / len;
    dir.y = dy / len;
    dir.z = dz / len;
    // Start outside the officer's own capsule and stop short of the suspect's.
    const start = this.losFrom;
    start.x = o.x + dir.x * 0.5;
    start.y = o.y + EYE + dir.y * 0.5;
    start.z = o.z + dir.z * 0.5;
    return this.physics.castRay(start, dir, len - 1.1) === null;
  }

  /**
   * Adds an officer on a walk path in the spawn ring. A respawn (of a stuck officer) uses the closer ring, needs a
   * clear line of sight to the suspect and, while it can, picks a spot outside the camera's view.
   */
  private spawn(s: Suspect, respawn = false): void {
    if (!respawn && livePursuit.doors > 0 && this.officers.length < MAX_OFFICERS) {
      livePursuit.doors--;
      this.pose.x = livePursuit.doorX;
      this.pose.y = livePursuit.doorY;
      this.pose.z = livePursuit.doorZ;
      this.addOfficer(s);
      return;
    }
    const walks = this.nav.walkList();
    if (walks.length === 0 || this.officers.length >= MAX_OFFICERS) return;
    const b = POLICE_BALANCE;
    const min = respawn ? b.respawnMin : b.spawnMin;
    const max = respawn ? b.respawnMax : b.spawnMax;
    const attempts = respawn ? 60 : 30;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const walk = walks[Math.floor(this.rnd() * walks.length)];
      if (!walk) continue;
      samplePolyline(walk.points, 0, walk.lengths, this.rnd() * walk.length, this.pose);
      const d = Math.hypot(this.pose.x - s.x, this.pose.z - s.z);
      if (d < min || d > max) continue;
      // Nobody pops up in sight: a spot inside the camera's cone is only taken when a wall hides it, and a respawn
      // (which needs a clear line to the suspect) never takes one. No spot this step: the next step tries again.
      const inCone =
        s.lookX !== undefined &&
        s.lookZ !== undefined &&
        ((this.pose.x - s.x) * s.lookX + (this.pose.z - s.z) * s.lookZ) / d >= b.viewConeCos;
      const clear = this.lineOfSight(this.pose, s);
      if (respawn ? !clear || inCone : inCone && clear) continue;
      this.addOfficer(s);
      return;
    }
  }

  /** An officer standing at `this.pose`, facing the suspect. */
  private addOfficer(s: Suspect): void {
    const b = POLICE_BALANCE;
    const slot = this.batch.add(this.colors);
    if (slot < 0) return;
    // Spread approach bearings (golden-ratio sequence) over the side the officer spawned on.
    const flank = ((this.spawned++ * GOLDEN) % 1) - 0.5;
    const body = new CharacterBody(this.physics, this.pose.x, this.pose.y + 0.05, this.pose.z);
    this.officers.push({
      slot,
      body,
      x: this.pose.x,
      y: this.pose.y,
      z: this.pose.z,
      yaw: Math.atan2(-(s.x - this.pose.x), -(s.z - this.pose.z)),
      health: b.health,
      dead: -1,
      phase: this.rnd() * 6,
      speed: 0,
      fireIn: 1 + this.rnd(),
      sightIn: this.rnd() * SIGHT_INTERVAL,
      sees: false,
      aim: 0,
      dodge: 1,
      dodgeT: 0,
      checkX: this.pose.x,
      checkZ: this.pose.z,
      checkT: b.stuckCheckSeconds,
      stuckT: 0,
      hurt: 0,
      pushX: 0,
      pushZ: 0,
      hx: 0,
      hz: 0,
      fall: 'back',
      bearing: Math.atan2(this.pose.z - s.z, this.pose.x - s.x) + flank * 2 * b.flankSpread,
      engage: b.engageMin + this.rnd() * Math.max(0, b.engageMax - b.engageMin),
      engaged: false,
      travel: false,
      goalX: this.lkpX,
      goalZ: this.lkpZ,
      orbitT: 0,
      strafe: this.rnd() < 0.5 ? -1 : 1,
      strafeT: this.rnd() * b.strafeMax,
      shotsLeft: b.burstMin + Math.floor(this.rnd() * (b.burstMax - b.burstMin + 1)),
      coverT: 0,
      holdT: 0,
      coverCool: 0,
      blockedT: 0,
      searchX: this.lkpX,
      searchZ: this.lkpZ,
      searchT: 0,
    });
  }

  /** Nearest standing officer hit by a ray. */
  hit(o: V3, dir: V3, maxDist: number): OfficerHit | null {
    let best: OfficerHit | null = null;
    let bestD = maxDist;
    this.officers.forEach((p, index) => {
      if (p.dead >= 0) return;
      const d = rayCapsule(o, dir, bestD, p.x, p.y, p.z, HEIGHT, 0.28);
      if (d === null || d >= bestD) return;
      bestD = d;
      best = { index, distance: d, headshot: isHeadshot(o.y + dir.y * d, p.y, HEIGHT), x: p.x, z: p.z };
    });
    return best;
  }

  damage(
    index: number,
    amount: number,
    fromX: number,
    fromZ: number,
  ): { x: number; y: number; z: number; killed: boolean } | null {
    const o = this.officers[index];
    if (!o || o.dead >= 0) return null;
    o.health -= amount;
    // Being shot at means they know where you are.
    o.sees = true;
    this.setLkp(fromX, fromZ);
    if (o.health > 0) {
      this.flinch(o, fromX, fromZ);
      return { x: o.x, y: o.y, z: o.z, killed: false };
    }
    o.dead = 0;
    const ko = knockOut(o.yaw, fromX - o.x, fromZ - o.z, this.rnd);
    o.fall = ko.kind;
    o.yaw = ko.yaw;
    o.body?.dispose();
    o.body = null;
    return { x: o.x, y: o.y, z: o.z, killed: true };
  }

  /** Non-lethal hit: a short stagger, a nudge away from the shooter, and the next shot comes later. */
  private flinch(o: Officer, fromX: number, fromZ: number): void {
    const b = POLICE_BALANCE;
    o.hurt = b.hurtSeconds;
    o.fireIn += b.hurtFireDelay;
    const dx = o.x - fromX;
    const dz = o.z - fromZ;
    const d = Math.hypot(dx, dz);
    const v = b.hurtPush / b.hurtSeconds;
    o.pushX = d > 0.001 ? (dx / d) * v : 0;
    o.pushZ = d > 0.001 ? (dz / d) * v : 0;
    o.hx = d > 0.001 ? dx / d : 0;
    o.hz = d > 0.001 ? dz / d : 0;
    if (o.engaged && o.coverT <= 0) this.startCover(o, false);
  }

  /** Standing officers' positions (probes, tests). */
  positions(out: Array<{ x: number; z: number }>): void {
    out.length = 0;
    for (const o of this.officers) if (o.dead < 0) out.push({ x: o.x, z: o.z });
  }

  anyWithin(x: number, z: number, radius: number): boolean {
    return this.officers.some((o) => o.dead < 0 && Math.hypot(o.x - x, o.z - z) <= radius);
  }

  /** Removes every officer (after the player is knocked out). */
  clear(): void {
    resetStop(this.stop);
    this.escalation = 0;
    for (let i = this.officers.length - 1; i >= 0; i--) this.remove(i);
    this.batch.commit();
  }

  private draw(dt: number): void {
    for (const o of this.officers) {
      if (o.dead >= 0) {
        const f = fallPose(o.fall, o.dead, this.fallScratch);
        this.batch.set(
          o.slot,
          o.x,
          o.y + f.lift,
          o.z,
          o.yaw,
          1,
          o.phase,
          f.gait,
          f.roll !== 0 ? encodeRoll(f.roll) : f.pitch,
        );
        continue;
      }
      const aiming = o.sees && !this.calm && (o.speed < 0.5 || o.engaged);
      o.aim = Math.max(0, Math.min(1, o.aim + (aiming ? dt : -dt) / AIM_BLEND_SECONDS));
      const amp = o.speed < 0.2 ? 0 : Math.min(1.3, 0.55 + o.speed * 0.12);
      let tilt = 0;
      if (o.hurt > 0) {
        flinchAxes(o.yaw, o.hx, o.hz, this.axes);
        const b = POLICE_BALANCE;
        const fl = flinchPose(
          o.hurt,
          b.hurtSeconds,
          b.hurtLean,
          b.hurtRoll,
          this.axes.fwd,
          this.axes.right,
          this.flinchScratch,
        );
        tilt = fl.roll !== 0 ? encodeRoll(fl.roll) : fl.pitch;
      }
      this.batch.set(
        o.slot,
        o.x,
        o.y,
        o.z,
        o.yaw,
        1,
        o.phase,
        encodeGait(amp, o.aim > 0 ? 'oneHand' : 'none', o.aim),
        tilt,
      );
    }
    this.batch.commit();
  }

  private remove(i: number): void {
    const o = this.officers[i] as Officer;
    o.body?.dispose();
    const moved = this.batch.swapRemove(o.slot);
    if (moved >= 0) {
      const other = this.officers.find((p) => p.slot === moved);
      if (other) other.slot = o.slot;
    }
    this.officers[i] = this.officers[this.officers.length - 1] as Officer;
    this.officers.pop();
  }
}
