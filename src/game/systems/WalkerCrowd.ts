import { PointGrid, PointList } from '../../engine/core/PointGrid';
import { WalkKind, samplePolyline, type PathPose } from '../../engine/nav/NavData';
import type { NavWorld, WalkPath } from '../../engine/nav/NavWorld';
import type { CrowdBatch } from '../world/LodBatch';
import { CIVILIAN_BALANCE } from '../../content/combat';
import { CROWD_MOTION, CROWD_SCHEDULE, type CrowdSchedule } from '../../content/pedestrians';
import { hourCurve } from '../world/TimeOfDay';
import { isHeadshot, rayCapsule, type V3 } from '../combat/Ballistics';
import {
  AIM_BLEND_SECONDS,
  COLLAPSE_LEG,
  HIP_HEIGHT,
  SIT_DROP,
  encodeGait,
  encodeRoll,
  gaitAmp,
  gaitStride,
} from '../world/CrowdMaterial';

/** One drawable kind of walker (an outfit, a cat, a dog…). */
export interface WalkerKind {
  readonly batch: CrowdBatch;
  readonly colors: (rnd: () => number) => number[];
  readonly speed: readonly [number, number];
  readonly scale: readonly [number, number];
  /** Metres per full gait cycle (two steps). */
  readonly stride: number;
  /** Chance a newly spawned walker stands still (chatting, waiting, a cat sitting). */
  readonly idleChance: number;
  /** Max sideways offset from the path centre line (m). */
  readonly lateral: number;
  /** Flee speed when a car comes at it (m/s). */
  readonly fleeSpeed: number;
  /** Standing height at scale 1 (m), for bullet hit tests. */
  readonly height: number;
  /** Never takes damage; bullets pass through (children — CLAUDE.md §11). */
  readonly immune: boolean;
  /** Health of a newly spawned walker of this kind. */
  readonly health: number;
  /** Seconds a downed walker lies there before sinking away. */
  readonly bodySeconds: number;
  /** How it falls when downed: on its back (people) or on its side (four-legged animals). */
  readonly fall: 'back' | 'side';
  /** Adults of this kind may sit on a street stool during a long idle stop (see `WalkerCrowdOptions.stools`). */
  readonly canSit?: boolean;
  /** Rest pose of an animal standing still for a while: pose code, body lift (m at scale 1) and pitch (rad) at full weight. */
  readonly rest?: { readonly pose: 'animalSit' | 'animalLie'; readonly lift: number; readonly pitch: number };
}

/** A bullet hit on a walker (index valid until the next `update`). */
export interface WalkerHit {
  readonly index: number;
  readonly distance: number;
  readonly headshot: boolean;
}

/** Something walkers get out of the way of (the player's car, traffic). */
export interface Threat {
  readonly x: number;
  readonly z: number;
  readonly vx: number;
  readonly vz: number;
}

/**
 * The on-foot player as a person among the walkers (not a vehicle threat): they keep clear, step around to their
 * right, dodge a sprint and give a drawn gun a wide berth. The caller owns one object and mutates it each step.
 */
export interface PersonThreat {
  x: number;
  z: number;
  /** Real velocity (m/s), e.g. from the position delta. */
  vx: number;
  vz: number;
  /** A gun is drawn or aimed (not fists). */
  armed: boolean;
}

/** A person near the player as greetings see them (`WalkerCrowd.peopleNear`); the caller owns and reuses these. */
export interface NearPerson {
  uid: number;
  x: number;
  y: number;
  z: number;
  child: boolean;
  /** Walks behind a group leader (stopping one alone would split the group). */
  follower: boolean;
  /** Not fleeing, panicking, hurt, held up or seated. */
  calm: boolean;
  /** Panicking or held up (gunfire): no small talk at all. */
  scared: boolean;
  /** A shopkeeper standing at their shop front. */
  shop: boolean;
}

/** A place people stop at: an open food stall (buyers) or a shop front (a shopkeeper), refilled by the feature hub. */
export interface CrowdSpot {
  readonly x: number;
  readonly z: number;
  readonly open: boolean;
  readonly shop: boolean;
}

/**
 * Where the `slot`-th person at a spot stands, in path terms: the along-path offset (m, travel direction) from the
 * point beside the spot, alternating either side of it, and the lane offset toward the spot clamped to `edge`. The
 * clamp keeps everyone inside the walk path's corridor (the pavement), never in a stall, wall or shop.
 */
export function spotStand(slot: number, side: number, gap: number, edge: number): { along: number; lat: number } {
  const along = slot === 0 ? 0 : (slot % 2 === 1 ? 1 : -1) * Math.ceil(slot / 2) * gap;
  return { along, lat: Math.max(-edge, Math.min(edge, side)) };
}

/** The heading (dx, dz) pointing most along (awayX, awayZ): the way out for someone fleeing; -1 for none. */
export function mostAway(awayX: number, awayZ: number, headings: readonly (readonly [number, number])[]): number {
  let best = -1;
  let bestDot = -Infinity;
  headings.forEach(([dx, dz], i) => {
    const dot = dx * awayX + dz * awayZ;
    if (dot > bestDot) {
      bestDot = dot;
      best = i;
    }
  });
  return best;
}

/** Whether a panic at `dist` of `radius` only makes someone walk briskly away (calm flee) instead of running. */
export function calmFlee(dist: number, radius: number, share = CROWD_MOTION.calmFleeShare): boolean {
  return dist > radius * share;
}

interface Walker {
  kind: number;
  slot: number;
  walk: number;
  s: number;
  dir: 1 | -1;
  speed: number;
  scale: number;
  phase: number;
  lat: number;
  idle: number;
  fleeT: number;
  ox: number;
  oz: number;
  fvx: number;
  fvz: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  health: number;
  /** Seconds since knocked out, or −1 while up. */
  dead: number;
  /** Seconds of running away from gunfire left. */
  panic: number;
  /** Keep-right lane offset magnitude (m); `lat` is this times `dir`. */
  lane: number;
  /** Unit vector the lane offset is measured along: the path's right-hand normal, eased round corners. */
  nx: number;
  nz: number;
  /** Unit heading along the path in the travel direction (personal space looks ahead along it). */
  fx: number;
  fz: number;
  /** Smoothed real velocity (m/s): path motion plus dodges, separation and eases. */
  vx: number;
  vz: number;
  /** Seconds of hit flinch left, and the unit direction away from the shooter. */
  hurt: number;
  hx: number;
  hz: number;
  /** Idle sway: gait amplitude and phase speed (rad/s). */
  idleAmp: number;
  idleRate: number;
  /** Look-around while standing: offset from the path heading (rad) and seconds until the next one. */
  look: number;
  lookT: number;
  /** Index in this update's neighbour grid, or −1. */
  gridIndex: number;
  /** Speed factor from the last personal-space check (someone straight ahead slows the walk). */
  slow: number;
  /** Group walking: the walker this one follows (null for leaders and loners) and the one or two it leads. */
  leader: Walker | null;
  mate1: Walker | null;
  mate2: Walker | null;
  /** Non-zero id shared by the members of a group (excluded from each other's personal space). */
  group: number;
  /** Which side of the leader a follower walks on, in the walker's own right/left (+1 right). */
  side: 1 | -1;
  /** A standing loner this one is chatting with (mutual), or null. */
  chat: Walker | null;
  /** How this walker falls once knocked out (see `chooseFall`). */
  fall: FallKind;
  /** Seconds a gun has been aimed at it, and the grace left before that count resets (aim checks are throttled). */
  aimT: number;
  aimSeen: number;
  /** Seconds of hands-up left and the aimer's position (it faces them, then runs from them). */
  up: number;
  upX: number;
  upZ: number;
  /** Where the last scare came from: a fleeing walker at a path end heads away from it. */
  dangerX: number;
  dangerZ: number;
  /** Seated on a street stool (or about to be: turning to face the road); `sitW` is the lowering weight 0..1. */
  sitting: boolean;
  sitW: number;
  /** Seconds of sitting left, the heading it sits facing and the slot of its stool in the stool batch (−1: none). */
  sitT: number;
  sitYaw: number;
  /** Lane offset (m, along the lane normal) of the seat: the building side of the sidewalk. */
  sitLat: number;
  stool: number;
  /** Whether this idle stop has already been considered for a seat. */
  sitChecked: boolean;
  /** Animals: seconds standing still, and the rest-pose weight 0..1. */
  restT: number;
  restW: number;
  /** Seconds left of glancing at the passing player, and whether this pass already got its glance. */
  glance: number;
  glanced: boolean;
  /** Seconds left of a shopkeeper's greeting nod. */
  nod: number;
  /** Running from danger at a brisk walk only (it was far off). */
  brisk: boolean;
  /** Index of the idle spot claimed (−1: none), the path position and lane offset to stand at, the order there (0: first), whether there yet and the heading there. */
  spot: number;
  spotS: number;
  /** The walk path the claim was made on (a path change drops it). */
  spotWalk: number;
  spotLat: number;
  spotSlot: number;
  spotHere: boolean;
  spotYaw: number;
  /** Looking at a phone during this stop, and the pose weight 0..1. */
  phone: boolean;
  phoneW: number;
  /** Removed from the crowd (stale references check this). */
  gone: boolean;
  /** Stable id (indexes shift as walkers leave): greetings remember people by it. */
  uid: number;
}

/** Colour slots of a stool instance (the model uses fixed vertex colours). */
const STOOL_COLORS: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0];

/** Fall time (s) of an animal's knock-down animation, and how long a body takes to sink away at the end. */
const FALL_SECONDS = 0.55;
const SINK_SECONDS = 1.5;
/** Children run off and are gone after this long in a panic (CLAUDE.md §11: they flee and despawn). */
const CHILD_PANIC_DESPAWN = 3;
const TAU = Math.PI * 2;
const M = CROWD_MOTION;
/** Beyond this distance (m) the on-foot player cannot affect a walker. */
const PERSON_REACH = Math.max(M.armedRadius, M.personAheadDistance, M.personRunReach, M.animalRadius, M.personBody);

/** Signed lateral offset (m) of a walker in its keep-right lane: positive is the right of the path tangent. */
/** Crowd level at a clock hour: the share of the tier's pedestrian target out now and the group chance. */
export function crowdLevel(
  hour: number,
  core: boolean,
  schedule: CrowdSchedule = CROWD_SCHEDULE,
): { people: number; groups: number } {
  return { people: hourCurve(core ? schedule.core : schedule.city, hour), groups: hourCurve(schedule.groups, hour) };
}

export function laneOffset(lane: number, dir: 1 | -1): number {
  return lane * dir;
}

/** Rotates `yaw` toward `target` along the shortest arc by at most `maxStep` radians (result in (−π, π]). */
export function turnToward(yaw: number, target: number, maxStep: number): number {
  return rotateBy(yaw, angleDelta(yaw, target), maxStep);
}

/** Rotates `yaw` by the signed `delta`, limited to `maxStep` radians either way (result in (−π, π]). */
function rotateBy(yaw: number, delta: number, maxStep: number): number {
  const step = delta <= maxStep && delta >= -maxStep ? delta : delta > 0 ? maxStep : -maxStep;
  const next = yaw + step;
  return next - TAU * Math.round(next / TAU);
}

/** Shortest signed angle (rad) from `from` to `to`. */
export function angleDelta(from: number, to: number): number {
  return to - from - TAU * Math.round((to - from) / TAU);
}

/** Distance (m) a neighbour at `dist` inside `radius` is pushed apart this step: `(radius − dist) · gain · dt`. */
export function separationPush(dist: number, radius: number, gain: number, dt: number): number {
  return dist >= radius ? 0 : (radius - dist) * gain * dt;
}

/** Forward hunch (rad, negative tips the head forward) of a hit flinch with `hurt` of `total` seconds left. */
export function hurtPitch(hurt: number, total: number, amount: number): number {
  return hurt <= 0 ? 0 : -amount * Math.sin(Math.PI * (1 - hurt / total));
}

/** How a knocked-out person goes down: on the back, onto the front, or buckling at the knees then tipping sideways. */
export type FallKind = 'back' | 'forward' | 'crumpleLeft' | 'crumpleRight';

/** Is the shooter at (dx, dz) from the walker behind the walker's facing `yaw` (forward is −Z rotated by yaw)? */
export function isBehind(yaw: number, dx: number, dz: number): boolean {
  return -Math.sin(yaw) * dx - Math.cos(yaw) * dz < -0.2 * Math.hypot(dx, dz);
}

/**
 * Picks a fall for a knockout: a hit from behind sends the victim forward (or, rarely, crumpling); a hit from the
 * front mostly falls backwards, sometimes forwards or crumpling. `rnd` returns [0, 1). Pure, so police and crews can
 * reuse it.
 */
export function chooseFall(hitFromBehind: boolean, rnd: () => number): FallKind {
  const r = rnd();
  const crumple = (): FallKind => (rnd() < 0.5 ? 'crumpleLeft' : 'crumpleRight');
  if (hitFromBehind) return r < M.fallBehindCrumpleChance ? crumple() : 'forward';
  if (r < M.fallForwardChance) return 'forward';
  if (r < M.fallForwardChance + M.fallCrumpleChance) return crumple();
  return 'back';
}

/** A fall frame: body-origin lift (m at scale 1), pitch and roll (rad) and the encoded gait (limb pose). */
export interface FallPose {
  lift: number;
  pitch: number;
  roll: number;
  gait: number;
}

/** Clearance (m, scale 1) of a body lying on its back / front: half the chest depth, so it rests on the ground. */
const LIE_BACK = 0.12;
const LIE_FRONT = 0.14;

function smooth(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

/** Height (m) of the folded foot above the ground when the legs are folded forward by `weight` of the collapse. */
function foldedFootHeight(weight: number): number {
  return HIP_HEIGHT * (1 - Math.cos(COLLAPSE_LEG * weight)) * 0.98;
}

/**
 * The knock-down animation `t` seconds after the hit. A short stagger (a lean away from the shot, or the knees
 * starting to give) leads into an ease-in fall and a small settle bounce. The lift keeps every part of the body on
 * or above the ground: a lying body rests on its back or front, a crumple lowers the hips only as far as the
 * folded legs allow and then lifts onto its side. `out` is filled and returned (no allocation).
 */
export function fallPose(kind: FallKind, t: number, out: FallPose = { lift: 0, pitch: 0, roll: 0, gait: 0 }): FallPose {
  const stagger = M.fallStagger;
  const fall = M.fallSeconds;
  const u = Math.max(0, Math.min(1, (t - stagger) / fall));
  const tau = Math.max(0, t - stagger - fall);
  const bounce =
    tau < M.fallSettle
      ? M.fallBounce * Math.abs(Math.sin((2 * Math.PI * tau) / M.fallSettle)) * (1 - tau / M.fallSettle)
      : 0;
  out.gait = 0;
  out.roll = 0;
  if (kind === 'back' || kind === 'forward') {
    const sign = kind === 'back' ? 1 : -1;
    const lean = M.fallStaggerLean * smooth(t / stagger);
    const angle = lean + (Math.PI / 2 - lean) * u * u;
    out.pitch = sign * angle;
    out.lift = (kind === 'back' ? LIE_BACK : LIE_FRONT) * Math.sin(angle) + bounce * u;
    return out;
  }
  const buckle = smooth(t / (stagger + fall * 0.3));
  const tip = u * u;
  const sink = Math.min(M.crumpleSink * buckle, foldedFootHeight(buckle));
  out.pitch = 0;
  out.roll = (kind === 'crumpleLeft' ? 1 : -1) * (Math.PI / 2) * tip;
  out.lift = -sink * (1 - tip) + M.crumpleSideLift * tip + bounce * u;
  out.gait = encodeGait(0, 'collapse', buckle);
  return out;
}

/**
 * The pitch / roll (rad) of a hit flinch with `hurt` of `total` seconds left. `fwd` and `right` are the components
 * (−1..1) of the push direction in the walker's frame (positive forward = hit from behind, positive right = hit from
 * the left). A hit from the side leans the walker away from it (a roll); one from the front hunches forward and one
 * from behind arches back (a pitch). `out` is filled and returned.
 */
export function flinchPose(
  hurt: number,
  total: number,
  amount: number,
  lean: number,
  fwd: number,
  right: number,
  out: { pitch: number; roll: number } = { pitch: 0, roll: 0 },
): { pitch: number; roll: number } {
  const p = hurt <= 0 ? 0 : Math.sin(Math.PI * (1 - hurt / total));
  out.pitch = 0;
  out.roll = 0;
  if (Math.abs(right) > Math.abs(fwd)) out.roll = -right * lean * p + 0;
  else out.pitch = (fwd >= 0 ? 0.6 : -1) * amount * p;
  return out;
}

export interface WalkerCrowdOptions {
  readonly spawnMin: number;
  readonly spawnMax: number;
  readonly despawn: number;
  /** Chooses a kind index for a spawn at (x, z). */
  readonly pickKind: (x: number, z: number, rnd: () => number) => number;
  /** Optional filter on which walk paths this crowd uses (e.g. animals avoid busy pedestrian streets). */
  readonly acceptWalk?: (walk: WalkPath, rnd: () => number) => boolean;
  /** Overrides `CROWD_MOTION.groupChance` (chance a spawned adult walks with companions). */
  readonly groupChance?: number;
  /** Batch of stool models (one slot per seated walker, owned by the caller). Without it nobody sits. */
  readonly stools?: CrowdBatch;
  /** Where sitting is allowed (the old core); everywhere when absent. */
  readonly sitHere?: (x: number, z: number) => boolean;
}

/** Pedestrians / animals walking the nav walk paths around the player (handoff §6.7, ADR-014). */
export class WalkerCrowd {
  private readonly walkers: Walker[] = [];
  private readonly bySlot: Walker[][];
  private readonly pose: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  private readonly seatPose: PathPose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 };
  /** Walker owning each slot of the stool batch. */
  private readonly stoolOwners: Walker[] = [];
  private readonly fallScratch: FallPose = { lift: 0, pitch: 0, roll: 0, gait: 0 };
  private readonly flinchScratch = { pitch: 0, roll: 0 };
  private seed: number;
  target = 0;
  /** This step's threats fast enough to dodge: position, unit heading, speed and reach (see `dodge`). */
  private moving = new Float64Array(6 * 64);
  private movingCount = 0;
  /** Personal-space grid over this update's standing people (rebuilt once per update, allocation-free). */
  private readonly spaceList = new PointList(512);
  private readonly spaceGrid = new PointGrid(1.7, 1024);
  /** Update counter: each walker checks its personal space every other update (pushes use the doubled step). */
  private tick = 0;
  /** Walker at each index of `spaceList`, to find a neighbour's state from a grid query. */
  private readonly spaceWalkers: Walker[] = [];
  /** Kind indexes that are children (immune people), and whether each kind is one. */
  private readonly childKinds: number[];
  private readonly isChild: boolean[];
  private readonly kinds: WalkerKind[];
  /** Children picked for solo spawns and owed to the next families instead (see `familyChildCredit`). */
  private childCredit = 0;
  private nextGroup = 1;
  /** This update's on-foot player: position, speed, unit heading, gun drawn (see `PersonThreat`). */
  private hasPerson = false;
  private px = 0;
  private pz = 0;
  private psp = 0;
  private pux = 0;
  private puz = 0;
  private parmed = false;
  /** Scratch for the group facing maths. */
  private fsx = 0;
  private fsz = 0;
  private fn = 0;
  private faceYaw = 0;

  constructor(
    private readonly nav: NavWorld,
    kinds: readonly WalkerKind[],
    private readonly opts: WalkerCrowdOptions,
    seed = 1,
  ) {
    this.kinds = [];
    this.bySlot = [];
    this.isChild = [];
    this.childKinds = [];
    this.addKinds(kinds);
    this.seed = seed >>> 0 || 1;
    this.groupChance = opts.groupChance ?? M.groupChance;
  }

  /** Appends kinds at runtime (the realistic cast streams in after play starts); `pickKind` may return their indexes. */
  addKinds(added: readonly WalkerKind[]): void {
    for (const kind of added) {
      const child = kind.immune && kind.height > 1 && kind.fall === 'back';
      if (child) this.childKinds.push(this.kinds.length);
      this.kinds.push(kind);
      this.bySlot.push([]);
      this.isChild.push(child);
    }
  }

  private uidSeq = 0;
  /** Kind indexes whose walkers `recycleBehind` may swap for newly added kinds (the procedural twins of the cast). */
  private readonly recyclable = new Set<number>();
  private static readonly RECYCLE_PER_CALL = 1;

  /** Only walkers that exist now (uid up to this) are swapped, so recycling ends once they are gone. */
  private recycleUpToUid = 0;

  /** Marks procedural kinds that now have realistic stand-ins; the walkers alive now are swapped out of view. */
  setRecyclable(kinds: readonly number[]): void {
    for (const k of kinds) this.recyclable.add(k);
    this.recycleUpToUid = this.uidSeq;
  }

  /**
   * Removes a few idle recyclable walkers that are at least `minDist` from (fx, fz) and outside the view cone (unit
   * forward (dx, dz), `minDot` = cos of the half angle, margin included), so spawn refills them from the new mix without
   * anyone vanishing in sight or beside the player.
   */
  recycleBehind(fx: number, fz: number, dx: number, dz: number, minDist: number, minDot: number): number {
    let removed = 0;
    // A removal while the crowd is below target would only deepen the gap: swap one at a time while it is full.
    if (this.walkers.length < this.target) return 0;
    for (let i = this.walkers.length - 1; i >= 0 && removed < WalkerCrowd.RECYCLE_PER_CALL; i--) {
      const w = this.walkers[i] as Walker;
      if (
        w.uid > this.recycleUpToUid ||
        !this.recyclable.has(w.kind) ||
        w.dead >= 0 ||
        w.leader ||
        w.mate1 ||
        w.sitting
      )
        continue;
      if (w.panic > 0 || w.fleeT > 0 || w.hurt > 0) continue;
      const ex = w.x - fx;
      const ez = w.z - fz;
      const d = Math.hypot(ex, ez);
      if (d < minDist || (ex * dx + ez * dz) / d > minDot) continue;
      this.remove(i);
      removed++;
    }
    return removed;
  }

  /** Chance a spawned adult walks with companions (the crowd schedule moves it through the day). */
  groupChance: number;
  /** Idle spots (stable order; the caller refills it in place). */
  spots: readonly CrowdSpot[] = [];

  /** People (not animals) within `radius` of (x, z), written into `out` up to its length; returns how many. */
  peopleNear(x: number, z: number, radius: number, out: readonly NearPerson[]): number {
    let n = 0;
    for (const w of this.walkers) {
      const o = out[n];
      if (!o) break;
      const kind = this.kinds[w.kind] as WalkerKind;
      if (w.dead >= 0 || w.gone || kind.fall !== 'back') continue;
      if ((w.x - x) ** 2 + (w.z - z) ** 2 > radius * radius) continue;
      o.uid = w.uid;
      o.x = w.x;
      o.y = w.y;
      o.z = w.z;
      o.child = kind.immune || this.isChild[w.kind] === true;
      o.follower = w.leader !== null;
      o.scared = w.panic > 0 || w.up > 0;
      o.calm = !o.scared && w.fleeT <= 0 && w.hurt <= 0 && !w.sitting && w.sitW <= 0;
      o.shop = w.spotHere && this.spots[w.spot]?.shop === true;
      n++;
    }
    return n;
  }

  /** Person `uid` stops for `seconds` and looks at the player (a greeting); false when they are gone. */
  greet(uid: number, seconds: number): boolean {
    for (const w of this.walkers) {
      if (w.uid !== uid || w.dead >= 0) continue;
      w.idle = Math.max(w.idle, seconds);
      if (this.keeper(w)) {
        w.nod = M.nodSeconds;
        return true;
      }
      w.glance = Math.max(w.glance, seconds);
      w.glanced = true;
      return true;
    }
    return false;
  }

  /** Feet of person `uid` into `out` (a speech bubble follows them); false when they are gone. */
  personAt(uid: number, out: { x: number; y: number; z: number }): boolean {
    for (const w of this.walkers) {
      if (w.uid !== uid || w.gone) continue;
      out.x = w.x;
      out.y = w.y;
      out.z = w.z;
      return true;
    }
    return false;
  }

  /** The shopkeeper at their shop front: they mind the shop facing the street. */
  private keeper(w: Walker): boolean {
    return w.spotHere && w.spotSlot === 0 && this.spots[w.spot]?.shop === true;
  }

  /** People standing at spot `i`, arrived or on the way (probes / tests). */
  spotPeople(i: number): number {
    let n = 0;
    for (const w of this.walkers) if (w.spot === i) n++;
    return n;
  }

  /** Walkers standing at their spot (probes / tests). */
  spotStanders(): { spot: number; x: number; z: number; lat: number }[] {
    return this.walkers.filter((w) => w.spotHere).map((w) => ({ spot: w.spot, x: w.x, z: w.z, lat: w.lat }));
  }

  get count(): number {
    return this.walkers.length;
  }

  /** Current walker positions and real velocities (traffic anticipates people stepping out into the road). */
  positions(out: PointList): void {
    const walkers = this.walkers;
    for (let i = 0; i < walkers.length; i++) {
      const w = walkers[i] as Walker;
      out.push(w.x, w.z, w.vx, w.vz);
    }
  }

  /**
   * Nearest walker hit by a ray (unit dir) within maxDist; immune and knocked-out walkers are skipped unless
   * `includeImmune` (aim checks: a child being aimed at still runs, it just never takes damage).
   */
  hit(o: V3, dir: V3, maxDist: number, includeImmune = false): WalkerHit | null {
    let best: WalkerHit | null = null;
    let bestD = maxDist;
    this.walkers.forEach((w, index) => {
      const kind = this.kinds[w.kind] as WalkerKind;
      if ((kind.immune && !includeImmune) || w.dead >= 0) return;
      const h = (kind.height - SIT_DROP * w.sitW) * w.scale;
      const d = rayCapsule(o, dir, bestD, w.x, w.y, w.z, h, 0.26 * w.scale);
      if (d === null || d >= bestD) return;
      bestD = d;
      best = { index, distance: d, headshot: isHeadshot(o.y + dir.y * d, w.y, h) };
    });
    return best;
  }

  /**
   * Damages a walker; at 0 health it is knocked out and falls away from (fromX, fromZ). Returns where it was and
   * whether this hit knocked it out (null for an invalid or immune target).
   */
  damage(
    index: number,
    amount: number,
    fromX: number,
    fromZ: number,
  ): { x: number; y: number; z: number; killed: boolean } | null {
    const w = this.walkers[index];
    if (!w || w.dead >= 0 || (this.kinds[w.kind] as WalkerKind).immune) return null;
    w.health -= amount;
    if (w.health > 0) {
      w.panic = Math.max(w.panic, CIVILIAN_BALANCE.panicSeconds);
      w.brisk = false;
      w.hurt = M.hurtSeconds;
      const ax = w.x - fromX;
      const az = w.z - fromZ;
      const al = Math.sqrt(ax * ax + az * az);
      w.hx = al > 1e-6 ? ax / al : 0;
      w.hz = al > 1e-6 ? az / al : 0;
      return { x: w.x, y: w.y, z: w.z, killed: false };
    }
    w.dead = 0;
    w.panic = 0;
    w.up = 0;
    // A body doesn't move: traffic must not predict it walking into the lane.
    w.vx = 0;
    w.vz = 0;
    this.standUp(w, false);
    this.detach(w);
    this.breakChat(w);
    const toX = fromX - w.x;
    const toZ = fromZ - w.z;
    if ((this.kinds[w.kind] as WalkerKind).fall === 'back') {
      w.fall = chooseFall(isBehind(w.yaw, toX, toZ), this.rnd);
      // Back falls face the shooter (pitch about X tips the head to +Z, away from them); forward falls face away.
      if (w.fall === 'forward') w.yaw = Math.atan2(toX, toZ);
      else if (w.fall === 'back') w.yaw = Math.atan2(-toX, -toZ);
    } else {
      w.yaw = Math.atan2(-toX, -toZ);
    }
    return { x: w.x, y: w.y, z: w.z, killed: true };
  }

  /** Everyone within `radius` of (x, z) runs away from it along their path for `seconds`. */
  panicAt(x: number, z: number, radius: number, seconds: number): void {
    for (const w of this.walkers) {
      const d = Math.hypot(w.x - x, w.z - z);
      if (w.dead >= 0 || d > radius) continue;
      this.fleeFrom(w, x, z, seconds, calmFlee(d, radius));
    }
  }

  /** Sends `w` running (or, `brisk`, walking fast) away from (x, z) along its path for `seconds`. */
  private fleeFrom(w: Walker, x: number, z: number, seconds: number, brisk = false): void {
    // Closer danger upgrades a brisk walk to a run, never the other way round.
    w.brisk = w.panic > 0 ? w.brisk && brisk : brisk;
    const walk = this.nav.walks.get(w.walk);
    if (walk) {
      // Pick the path direction that takes them away from the danger.
      samplePolyline(walk.points, 0, walk.lengths, w.s, this.pose);
      const away = (w.x - x) * this.pose.dx + (w.z - z) * this.pose.dz;
      const dir = away >= 0 ? 1 : -1;
      if (dir !== w.dir) this.flipLane(w, dir);
    }
    w.panic = Math.max(w.panic, seconds);
    w.idle = 0;
    w.dangerX = x;
    w.dangerZ = z;
  }

  /**
   * A gun is aimed at walker `index` from (fromX, fromZ); `dt` seconds of aiming accumulate (aim checks are
   * throttled, so a walker keeps its count for a short grace between them). A standing adult who has been covered long
   * enough stops, raises their hands and, when they come down, runs; people within the scare radius run at once. A
   * child or an animal just flees (a child despawns, CLAUDE.md §11) and never raises its hands.
   */
  threaten(index: number, fromX: number, fromZ: number, dt: number): void {
    const w = this.walkers[index];
    if (!w || w.dead >= 0) return;
    const kind = this.kinds[w.kind] as WalkerKind;
    if (kind.immune || kind.fall !== 'back') {
      this.fleeFrom(w, fromX, fromZ, CIVILIAN_BALANCE.panicSeconds);
      return;
    }
    if (w.up > 0 || w.panic > 0) return;
    w.aimSeen = CIVILIAN_BALANCE.aimScanInterval * 1.75;
    w.aimT += dt;
    if (w.aimT < CIVILIAN_BALANCE.aimSeconds) return;
    w.aimT = 0;
    w.up = CIVILIAN_BALANCE.handsUpSeconds;
    w.upX = fromX;
    w.upZ = fromZ;
    w.fleeT = 0;
    this.breakChat(w);
    this.detach(w);
    const r = CIVILIAN_BALANCE.scareRadius;
    for (const o of this.walkers) {
      if (o === w || o.dead >= 0 || o.up > 0 || Math.hypot(o.x - w.x, o.z - w.z) > r) continue;
      this.fleeFrom(o, fromX, fromZ, CIVILIAN_BALANCE.panicSeconds);
    }
  }

  /** Is walker `index` standing with its hands up (probes / tests)? */
  handsUp(index: number): boolean {
    const w = this.walkers[index];
    return w !== undefined && w.dead < 0 && w.up > 0;
  }

  /** Nearest standing walker that can be hit (never a child) at least `minDist` from (x, z). */
  nearestTarget(
    x: number,
    z: number,
    minDist: number,
  ): { x: number; y: number; z: number; distance: number; index: number } | null {
    let best: { x: number; y: number; z: number; distance: number; index: number } | null = null;
    for (let index = 0; index < this.walkers.length; index++) {
      const w = this.walkers[index];
      if (!w || w.dead >= 0 || (this.kinds[w.kind] as WalkerKind).immune) continue;
      const d = Math.hypot(w.x - x, w.z - z);
      if (d >= minDist && (!best || d < best.distance)) best = { x: w.x, y: w.y, z: w.z, distance: d, index };
    }
    return best;
  }

  /** Where walker `index` stands and faces, or null once it is knocked out or gone (probes). */
  standingAt(index: number): { x: number; y: number; z: number; yaw: number } | null {
    const w = this.walkers[index];
    return w && w.dead < 0 ? { x: w.x, y: w.y, z: w.z, yaw: w.yaw } : null;
  }

  /** The path, travel direction and signed lane offset of walker `index` (probes / tests). */
  laneAt(index: number): { walk: number; dir: 1 | -1; lat: number } | null {
    const w = this.walkers[index];
    return w ? { walk: w.walk, dir: w.dir, lat: w.lat } : null;
  }

  /**
   * The group walker `index` belongs to (id shared by its members, whether it follows, whether it is a child), or
   * null (probes / tests).
   */
  groupOf(index: number): { id: number; follower: boolean; child: boolean } | null {
    const w = this.walkers[index];
    return w && w.group !== 0
      ? { id: w.group, follower: w.leader !== null, child: this.isChild[w.kind] === true }
      : null;
  }

  /** Index of the walker `index` is standing chatting with, or −1 (probes / tests). */
  chatWith(index: number): number {
    const other = this.walkers[index]?.chat;
    return other ? this.walkers.indexOf(other) : -1;
  }

  /** Walkers on a stool or rising from one (probes / tests: always equal to `stoolCount`). */
  get seatedCount(): number {
    return this.walkers.filter((w) => w.stool >= 0).length;
  }

  get stoolCount(): number {
    return this.opts.stools?.count ?? 0;
  }

  /** Lowering weight and heading of walker `index` when it is sitting (lowered at all), else null (probes / tests). */
  seatedAt(index: number): { weight: number; yaw: number } | null {
    const w = this.walkers[index];
    return w && w.sitW > 0 ? { weight: w.sitW, yaw: w.yaw } : null;
  }

  /** Walkers knocked out and still lying there (probes / tests). */
  get downCount(): number {
    return this.walkers.filter((w) => w.dead >= 0).length;
  }

  /**
   * Checks the crowd's bookkeeping (tests / probes): live walkers only, slot maps and batch counts in step, group and
   * chat links pointing at live members both ways, finite positions. Returns the first problem found, or null.
   */
  integrityError(): string | null {
    let total = 0;
    for (let k = 0; k < this.kinds.length; k++) {
      const kind = this.kinds[k] as WalkerKind;
      total += kind.batch.count;
      if ((this.bySlot[k] as Walker[]).length !== kind.batch.count) return `kind ${k}: slot map length != batch count`;
    }
    if (total !== this.walkers.length) return `batch counts ${total} != walkers ${this.walkers.length}`;
    const stools = this.opts.stools;
    if (stools) {
      const owners = this.walkers.filter((w) => w.stool >= 0);
      if (stools.count !== owners.length) return `stool count ${stools.count} != seated walkers ${owners.length}`;
      if (this.stoolOwners.length !== stools.count) return 'stool owner map length != stool count';
      for (const w of owners) if (this.stoolOwners[w.stool] !== w) return 'stool owner map mismatch';
    }
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i] as Walker;
      if (w.gone) return `walker ${i} is marked removed`;
      if ((this.bySlot[w.kind] as Walker[])[w.slot] !== w) return `walker ${i}: slot map mismatch`;
      if (!Number.isFinite(w.x + w.z + w.ox + w.oz + w.lat + w.yaw + w.vx + w.vz)) return `walker ${i}: not finite`;
      const lead = w.leader;
      if (lead) {
        if (lead.gone || !this.walkers.includes(lead)) return `walker ${i}: leader not live`;
        if (lead.leader) return `walker ${i}: leader is itself a follower`;
        if (lead.mate1 !== w && lead.mate2 !== w) return `walker ${i}: leader does not list it`;
        if (w.group === 0 || w.group !== lead.group) return `walker ${i}: group id differs from leader`;
        if ((this.kinds[lead.kind] as WalkerKind).immune) return `walker ${i}: led by a child`;
      }
      for (const m of [w.mate1, w.mate2]) {
        if (m && (m.gone || m.leader !== w)) return `walker ${i}: mate does not follow it`;
      }
      if (w.mate2 && !w.mate1) return `walker ${i}: mate2 without mate1`;
      if (w.chat && (w.chat.gone || w.chat.chat !== w)) return `walker ${i}: chat not mutual`;
    }
    return null;
  }

  /** Any standing walker (immune ones count: children are witnesses too) within `radius`, except `exclude`. */
  anyWithin(x: number, z: number, radius: number, exclude = -1): boolean {
    return this.walkers.some((w, i) => i !== exclude && w.dead < 0 && Math.hypot(w.x - x, w.z - z) <= radius);
  }

  /**
   * Adds a walker at (x, z) already running away from (fromX, fromZ) — a driver pulled out of a car. It joins the
   * nearest walk path; the gap eases out as an offset. Returns false when no path is near.
   */
  spawnFleeing(x: number, z: number, fromX: number, fromZ: number): boolean {
    const end = this.nav.nearestWalkEnd(x, z, 40, -1, this.rnd());
    const walk = end ? this.nav.walks.get(end.walk) : undefined;
    if (!end || !walk) return false;
    let kindIndex = this.opts.pickKind(x, z, this.rnd);
    for (let tries = 0; tries < 8 && (this.kinds[kindIndex] as WalkerKind).immune; tries++) {
      kindIndex = this.opts.pickKind(x, z, this.rnd);
    }
    const kind = this.kinds[kindIndex];
    if (!kind || kind.immune || kind.batch.full) return false;
    const slot = kind.batch.add(kind.colors(this.rnd));
    if (slot < 0) return false;
    const s = end.atStart ? 0 : walk.length;
    samplePolyline(walk.points, 0, walk.lengths, s, this.pose);
    const w = this.makeWalker(kindIndex, slot, walk, s, kind);
    w.ox = x - w.x;
    w.oz = z - w.z;
    w.x = x;
    w.z = z;
    this.walkers.push(w);
    (this.bySlot[kindIndex] as Walker[])[slot] = w;
    // Only the pulled-out driver runs (bystanders react to gunfire through the alarm, which respects the zones).
    this.fleeFrom(w, fromX, fromZ, CIVILIAN_BALANCE.panicSeconds);
    return true;
  }

  private readonly rnd = (): number => {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  };

  /**
   * Steps the crowd around (fx, fz). `threats` are vehicles to dodge; `person` is the on-foot player (null when
   * driving or off foot), whose position, velocity and drawn gun make walkers step around, dodge or keep away.
   */
  update(dt: number, fx: number, fz: number, threats: PointList, person: PersonThreat | null = null): void {
    const stools = this.opts.stools;
    this.hasPerson = person !== null;
    if (person) {
      this.px = person.x;
      this.pz = person.z;
      this.psp = Math.sqrt(person.vx * person.vx + person.vz * person.vz);
      this.pux = this.psp > 1e-6 ? person.vx / this.psp : 0;
      this.puz = this.psp > 1e-6 ? person.vz / this.psp : 0;
      this.parmed = person.armed;
    }
    this.spawn(fx, fz);
    this.prepareThreats(threats);
    this.buildSpaceGrid();
    this.tick++;
    const despawn2 = this.opts.despawn * this.opts.despawn;
    for (let i = this.walkers.length - 1; i >= 0; i--) {
      const w = this.walkers[i] as Walker;
      const walk = this.nav.walks.get(w.walk);
      if (!walk || (w.x - fx) ** 2 + (w.z - fz) ** 2 > despawn2) {
        this.remove(i);
        continue;
      }
      const kind = this.kinds[w.kind] as WalkerKind;
      if (w.dead >= 0) {
        w.dead += dt;
        if (w.dead > kind.bodySeconds + SINK_SECONDS) {
          this.remove(i);
          continue;
        }
        const sink = Math.max(0, w.dead - kind.bodySeconds) / SINK_SECONDS;
        if (kind.fall === 'side') {
          // Animals roll onto their side, lifted so the flank rests on the ground.
          const t = Math.min(1, w.dead / FALL_SECONDS);
          const lift = 0.1 * w.scale * t - 0.3 * sink;
          kind.batch.set(w.slot, w.x, w.y + lift, w.z, w.yaw, w.scale, w.phase, 0, encodeRoll(t * t * (Math.PI / 2)));
          continue;
        }
        const f = fallPose(w.fall, w.dead, this.fallScratch);
        const lift = f.lift * w.scale - 0.5 * sink;
        const tilt = f.roll !== 0 ? encodeRoll(f.roll) : f.pitch;
        kind.batch.set(w.slot, w.x, w.y + lift, w.z, w.yaw, w.scale, w.phase, f.gait, tilt);
        continue;
      }
      // Children (immune humans) run off and are gone a few seconds into a panic.
      if (
        kind.immune &&
        kind.height > 1 &&
        w.panic > 0 &&
        w.panic < CIVILIAN_BALANCE.panicSeconds - CHILD_PANIC_DESPAWN
      ) {
        this.remove(i);
        continue;
      }
      this.step(w, walk, dt);
    }
    for (const k of this.kinds) k.batch.commit();
    stools?.commit();
  }

  /** Keeps only threats moving fast enough to dodge (most traffic is slow or stopped), with their speed precomputed. */
  private prepareThreats(threats: PointList): void {
    if (this.moving.length < threats.count * 6) this.moving = new Float64Array(threats.count * 12);
    let n = 0;
    for (let i = 0; i < threats.count; i++) {
      const vx = threats.vx[i] ?? 0;
      const vz = threats.vz[i] ?? 0;
      const sp = Math.sqrt(vx * vx + vz * vz);
      if (sp < 1.5) continue;
      const m = this.moving;
      m[n] = threats.x[i] ?? 0;
      m[n + 1] = threats.z[i] ?? 0;
      m[n + 2] = vx / sp;
      m[n + 3] = vz / sp;
      m[n + 4] = sp;
      m[n + 5] = 9 + sp * 0.4;
      n += 6;
    }
    this.movingCount = n / 6;
  }

  private spawn(fx: number, fz: number): void {
    const walks = this.nav.walkList();
    if (walks.length === 0) return;
    // Fill quickly (and closer) when far below target, e.g. after a teleport; otherwise trickle in at the ring edge.
    const filling = this.walkers.length < this.target * 0.5;
    let budget = filling ? 80 : 6;
    const minDist = filling ? 8 : this.opts.spawnMin;
    for (
      let attempt = 0;
      attempt < (filling ? 600 : 80) && this.walkers.length < this.target && budget > 0;
      attempt++
    ) {
      const walk = walks[Math.floor(this.rnd() * walks.length)];
      if (!walk || walk.length < 4) continue;
      if (this.rnd() * 255 > walk.density) continue;
      if (this.opts.acceptWalk && !this.opts.acceptWalk(walk, this.rnd)) continue;
      const s = this.rnd() * walk.length;
      samplePolyline(walk.points, 0, walk.lengths, s, this.pose);
      const ex = this.pose.x - fx;
      const ez = this.pose.z - fz;
      const d2 = ex * ex + ez * ez;
      if (d2 < minDist * minDist || d2 > this.opts.spawnMax * this.opts.spawnMax) continue;
      let kindIndex = this.opts.pickKind(this.pose.x, this.pose.z, this.rnd);
      if (this.isChild[kindIndex] && this.childCredit < M.familyChildCredit) {
        // Family children come out of the same share: this child is owed to the next family, an adult walks here.
        const adult = this.pickAdult();
        if (adult >= 0) {
          this.childCredit++;
          kindIndex = adult;
        }
      }
      const kind = this.kinds[kindIndex];
      if (!kind || kind.batch.full) continue;
      const slot = kind.batch.add(kind.colors(this.rnd));
      if (slot < 0) continue;
      const w = this.makeWalker(kindIndex, slot, walk, s, kind);
      (this.bySlot[kindIndex] as Walker[])[slot] = w;
      this.walkers.push(w);
      budget--;
      if (kind.fall === 'back' && !kind.immune) this.spawnCompanions(w, walk, s);
    }
  }

  /** With the group chance, gives an adult one or two companions beside it (friends, a couple, or a child). */
  private spawnCompanions(leader: Walker, walk: WalkPath, s: number): void {
    if (this.rnd() >= this.groupChance) return;
    const count = this.rnd() < M.groupTrioChance ? 2 : 1;
    const firstSide: 1 | -1 = this.rnd() < 0.5 ? 1 : -1;
    for (let k = 0; k < count && this.walkers.length < this.target; k++) {
      const kindIndex = this.companionKind(leader);
      const kind = this.kinds[kindIndex];
      if (!kind || kind.batch.full) return;
      const slot = kind.batch.add(kind.colors(this.rnd));
      if (slot < 0) return;
      const w = this.makeWalker(kindIndex, slot, walk, s, kind, leader.dir);
      w.side = count === 1 ? firstSide : k === 0 ? 1 : -1;
      w.lane = leader.lane;
      w.lat = leader.lat + w.side * leader.dir * M.groupGap;
      w.x = this.pose.x - this.pose.dz * w.lat;
      w.z = this.pose.z + this.pose.dx * w.lat;
      w.idle = 0;
      if (leader.group === 0) leader.group = this.nextGroup++;
      w.group = leader.group;
      w.leader = leader;
      if (leader.mate1) leader.mate2 = w;
      else leader.mate1 = w;
      (this.bySlot[kindIndex] as Walker[])[slot] = w;
      this.walkers.push(w);
    }
  }

  /** A child (a family, when one is owed) or an adult for a companion of `leader`. */
  private companionKind(leader: Walker): number {
    if (this.childCredit >= 1 && this.childKinds.length > 0 && this.rnd() < M.groupFamilyChance) {
      this.childCredit--;
      return this.childKinds[Math.floor(this.rnd() * this.childKinds.length) % this.childKinds.length] as number;
    }
    // Otherwise a draw from the mix like anyone else (a child drawn here walks with its family directly).
    for (let tries = 0; tries < 6; tries++) {
      const k = this.opts.pickKind(this.pose.x, this.pose.z, this.rnd);
      const kind = this.kinds[k];
      if (kind && kind.fall === 'back' && (!kind.immune || this.isChild[k])) return k;
    }
    return leader.kind;
  }

  /** An adult person kind from the area's mix at the current pose, or −1 if a few picks find none. */
  private pickAdult(): number {
    for (let tries = 0; tries < 6; tries++) {
      const k = this.opts.pickKind(this.pose.x, this.pose.z, this.rnd);
      const kind = this.kinds[k];
      if (kind && !kind.immune && kind.fall === 'back') return k;
    }
    return -1;
  }

  private makeWalker(
    kindIndex: number,
    slot: number,
    walk: WalkPath,
    s: number,
    kind: WalkerKind,
    forceDir?: 1 | -1,
  ): Walker {
    const lerp = (r: readonly [number, number]): number => r[0] + (r[1] - r[0]) * this.rnd();
    const roll = this.rnd();
    const dir: 1 | -1 = forceDir ?? (roll < 0.5 ? 1 : -1);
    const lane = Math.min(kind.lateral, lerp([M.laneMin, M.laneMax]));
    const lat = laneOffset(lane, dir);
    const x = this.pose.x - this.pose.dz * lat;
    const z = this.pose.z + this.pose.dx * lat;
    const idle = this.rnd() < kind.idleChance ? 15 + this.rnd() * 45 : 0;
    return {
      kind: kindIndex,
      slot,
      walk: walk.id,
      s,
      dir,
      speed: lerp(kind.speed),
      scale: lerp(kind.scale),
      phase: this.rnd() * Math.PI * 2,
      lat,
      idle,
      fleeT: 0,
      ox: 0,
      oz: 0,
      fvx: 0,
      fvz: 0,
      x,
      y: this.pose.y,
      z,
      yaw: Math.atan2(-this.pose.dx * dir, -this.pose.dz * dir),
      health: kind.health,
      dead: -1,
      panic: 0,
      lane,
      nx: -this.pose.dz,
      nz: this.pose.dx,
      fx: this.pose.dx * dir,
      fz: this.pose.dz * dir,
      vx: 0,
      vz: 0,
      hurt: 0,
      hx: 0,
      hz: 0,
      idleAmp: lerp(M.idleAmp),
      idleRate: lerp(M.idleRate),
      look: 0,
      lookT: lerp(M.lookInterval),
      gridIndex: -1,
      slow: 1,
      leader: null,
      mate1: null,
      mate2: null,
      group: 0,
      side: 1,
      chat: null,
      fall: 'back',
      aimT: 0,
      aimSeen: 0,
      up: 0,
      upX: 0,
      upZ: 0,
      dangerX: 0,
      dangerZ: 0,
      sitting: false,
      sitW: 0,
      sitT: 0,
      sitYaw: 0,
      sitLat: 0,
      stool: -1,
      sitChecked: false,
      restT: 0,
      restW: 0,
      glance: 0,
      glanced: false,
      nod: 0,
      brisk: false,
      spot: -1,
      spotS: 0,
      spotWalk: -1,
      spotLat: 0,
      spotSlot: 0,
      spotHere: false,
      spotYaw: 0,
      phone: false,
      phoneW: 0,
      gone: false,
      uid: ++this.uidSeq,
    };
  }

  private remove(i: number): void {
    const w = this.walkers[i] as Walker;
    // detach() moves mate2 up into mate1, so detach mate1 until none is left (a trio's second follower too).
    while (w.mate1) this.detach(w.mate1);
    this.detach(w);
    this.breakChat(w);
    this.dropStool(w);
    w.spot = -1;
    w.gone = true;
    const kind = this.kinds[w.kind] as WalkerKind;
    const slots = this.bySlot[w.kind] as Walker[];
    const moved = kind.batch.swapRemove(w.slot);
    if (moved >= 0) {
      const other = slots[moved];
      if (other) {
        other.slot = w.slot;
        slots[w.slot] = other;
      }
    }
    slots.length = kind.batch.count;
    this.walkers[i] = this.walkers[this.walkers.length - 1] as Walker;
    this.walkers.pop();
  }

  /** Indexes this update's standing people so each can keep its distance from the others. */
  private buildSpaceGrid(): void {
    const list = this.spaceList;
    list.clear();
    const walkers = this.walkers;
    for (let i = 0; i < walkers.length; i++) {
      const w = walkers[i] as Walker;
      w.gridIndex = -1;
      if (w.dead >= 0 || (this.kinds[w.kind] as WalkerKind).fall !== 'back') continue;
      w.gridIndex = list.count;
      this.spaceWalkers[list.count] = w;
      list.push(w.x, w.z, w.group, 0);
    }
    this.spaceGrid.build(list);
  }

  /**
   * Personal space: pushes `w` off neighbours closer than `personalSpace`. With `steps`, someone straight ahead also
   * slows it (the returned speed factor) and makes it step around them to its own right.
   */
  private keepApart(w: Walker, dt: number, steps: boolean): number {
    const list = this.spaceList;
    const grid = this.spaceGrid;
    const reach = Math.max(M.personalSpace, M.aheadDistance);
    const n = grid.query(w.x - reach, w.z - reach, w.x + reach, w.z + reach);
    const fx = w.fx;
    const fz = w.fz;
    let slow = 1;
    for (let k = 0; k < n; k++) {
      const j = grid.result[k] ?? -1;
      if (j === w.gridIndex || j < 0) continue;
      const mate = w.group !== 0 && list.vx[j] === w.group;
      const dx = w.x - (list.x[j] ?? 0);
      const dz = w.z - (list.z[j] ?? 0);
      const d2 = dx * dx + dz * dz;
      if (d2 > reach * reach) continue;
      const d = Math.sqrt(d2);
      if (d < 1e-4) {
        // Exactly on top of each other: split sideways, the higher index to the right.
        const side = j > w.gridIndex ? 1 : -1;
        const push = separationPush(0, M.personalSpace, M.separationGain, dt) * side;
        w.ox -= fz * push;
        w.oz += fx * push;
      } else if (d < M.personalSpace) {
        const push = separationPush(d, M.personalSpace, M.separationGain, dt) / d;
        w.ox += dx * push;
        w.oz += dz * push;
      }
      if (!steps || mate) continue;
      const along = -(dx * fx + dz * fz);
      if (along <= 0 || along >= M.aheadDistance) continue;
      const lateral = dx * fz - dz * fx;
      if (lateral >= M.aheadHalfWidth || lateral <= -M.aheadHalfWidth) continue;
      slow = M.aheadSlow;
      const side = lateral > 0 ? -1 : 1;
      w.ox -= fz * side * M.sidestepSpeed * dt;
      w.oz += fx * side * M.sidestepSpeed * dt;
    }
    return slow;
  }

  /** Frees `w` from its group: it keeps its path and direction and walks on alone (lane jump eases out). */
  private detach(w: Walker): void {
    const lead = w.leader;
    if (!lead) return;
    w.leader = null;
    w.group = 0;
    // Keep the remaining member in `mate1` (a leader is one exactly when `mate1` is set).
    if (lead.mate1 === w) {
      lead.mate1 = lead.mate2;
      lead.mate2 = null;
    } else if (lead.mate2 === w) lead.mate2 = null;
    if (!lead.mate1) lead.group = 0;
    this.flipLane(w, w.dir);
  }

  private breakChat(w: Walker): void {
    const other = w.chat;
    if (!other) return;
    other.chat = null;
    w.chat = null;
  }

  /** Keeps a follower beside its leader: same path, direction and position along it, eased to its side. */
  private followLeader(w: Walker, lead: Walker, dt: number): void {
    if (w.walk === lead.walk && w.dir === lead.dir) {
      w.s = lead.s;
      w.lane = lead.lane;
      const target = lead.lat + w.side * lead.dir * M.groupGap;
      w.lat += (target - w.lat) * Math.min(1, dt * M.groupEase);
      return;
    }
    const walk = this.nav.walks.get(lead.walk);
    if (!walk) {
      // The leader's path just unloaded (it goes this update): walk on alone rather than read a missing path.
      this.detach(w);
      return;
    }
    w.walk = lead.walk;
    w.dir = lead.dir;
    w.s = lead.s;
    w.lane = lead.lane;
    samplePolyline(walk.points, 0, walk.lengths, w.s, this.pose);
    // Keep the side it is on in the world (a U-turn or corner mirrors the lanes: swapping would cross the leader).
    const across = -(w.x - lead.x) * this.pose.dz + (w.z - lead.z) * this.pose.dx;
    if (Math.abs(across) > 0.1) w.side = across * lead.dir > 0 ? 1 : -1;
    // A handover or turn: carry the jump as an offset that eases back, so nobody teleports.
    w.lat = lead.lat + w.side * lead.dir * M.groupGap;
    w.ox = w.x - (this.pose.x + w.nx * w.lat);
    w.oz = w.z - (this.pose.z + w.nz * w.lat);
  }

  private addFace(m: Walker | null, self: Walker): void {
    if (!m || m === self || m.dead >= 0) return;
    this.fsx += m.x;
    this.fsz += m.z;
    this.fn++;
  }

  /** Sets `faceYaw` to look at the rest of `w`'s group (their centroid); false for a loner. */
  private faceOthers(w: Walker): boolean {
    const lead = w.leader ?? w;
    this.fsx = 0;
    this.fsz = 0;
    this.fn = 0;
    this.addFace(lead, w);
    this.addFace(lead.mate1, w);
    this.addFace(lead.mate2, w);
    if (this.fn === 0) return false;
    const dx = this.fsx / this.fn - w.x;
    const dz = this.fsz / this.fn - w.z;
    if (dx * dx + dz * dz < 1e-4) return false;
    this.faceYaw = Math.atan2(-dx, -dz);
    return true;
  }

  /** A loner starting to stand may pair up with another standing loner close by (they turn to face each other). */
  private tryChat(w: Walker): void {
    if (w.leader || w.mate1 || w.chat || w.gridIndex < 0 || this.rnd() >= M.chatChance) return;
    const r = M.chatRadius;
    const grid = this.spaceGrid;
    const n = grid.query(w.x - r, w.z - r, w.x + r, w.z + r);
    for (let k = 0; k < n; k++) {
      const j = grid.result[k] ?? -1;
      const o = this.spaceWalkers[j];
      if (j === w.gridIndex || j < 0 || !o || o === w || o.gone) continue;
      if (
        o.idle <= 0 ||
        o.fleeT > 0 ||
        o.panic > 0 ||
        o.dead >= 0 ||
        o.leader ||
        o.mate1 ||
        o.chat ||
        o.sitting ||
        o.stool >= 0
      )
        continue;
      if ((o.x - w.x) ** 2 + (o.z - w.z) ** 2 > r * r) continue;
      w.chat = o;
      o.chat = w;
      return;
    }
  }

  /**
   * The on-foot player as a person in `w`'s way. Everyone is pushed clear of their body; people also slow and step
   * to their right when the player is in the corridor ahead (`walking`), dodge a sprint, and keep away from a drawn
   * gun (`soft`: not panicking or dodging a car). Animals just back off. Returns the speed factor.
   */
  private avoidPerson(w: Walker, human: boolean, dt: number, soft: boolean, walking: boolean): number {
    const dx = w.x - this.px;
    const dz = w.z - this.pz;
    const d2 = dx * dx + dz * dz;
    if (d2 > PERSON_REACH * PERSON_REACH) return 1;
    const d = Math.sqrt(d2);
    if (w.sitting || w.stool >= 0) {
      // A sitter is not shoved along with its stool: bumped into, or a gun drawn close by, it gets up first.
      if (d < M.personBody || (this.parmed && d < M.armedRadius)) this.standUp(w, true);
      return 1;
    }
    if (d < M.personBody) {
      if (d > 1e-4) {
        const push = (M.personBody - d) / d;
        w.ox += dx * push;
        w.oz += dz * push;
      } else {
        w.ox += w.nx * M.personBody;
        w.oz += w.nz * M.personBody;
      }
    }
    if (!human) {
      if (d < M.animalRadius && d > 1e-4) {
        w.restT = 0;
        const push = ((1 - d / M.animalRadius) * M.animalPush * dt) / d;
        w.ox += dx * push;
        w.oz += dz * push;
      }
      return 1;
    }
    if (!soft) return 1;
    if (this.parmed && d < M.armedRadius && d > 1e-4) {
      const push = ((1 - d / M.armedRadius) * M.armedPush * dt) / d;
      w.ox += dx * push;
      w.oz += dz * push;
    }
    if (this.psp >= M.personRunSpeed) {
      const along = dx * this.pux + dz * this.puz;
      const lateral = dx * this.puz - dz * this.pux;
      if (along > 0 && along < M.personRunReach && lateral < M.personRunHalfWidth && lateral > -M.personRunHalfWidth) {
        const sgn = lateral >= 0 ? 1 : -1;
        const push = (1 - along / M.personRunReach) * M.personRunSidestep * dt * sgn;
        w.ox += this.puz * push;
        w.oz -= this.pux * push;
      }
    }
    if (!walking) return 1;
    const ahead = -(dx * w.fx + dz * w.fz);
    if (ahead <= 0 || ahead >= M.personAheadDistance) return 1;
    const across = dx * w.fz - dz * w.fx;
    if (across >= M.personAheadHalfWidth || across <= -M.personAheadHalfWidth) return 1;
    const side = across > 0 ? -1 : 1;
    w.ox -= w.fz * side * M.personSidestepSpeed * dt;
    w.oz += w.fx * side * M.personSidestepSpeed * dt;
    return M.personAheadSlow;
  }

  /** Moves the lane normal toward the path's right-hand normal at a bounded speed (pose must be sampled at `w.s`). */
  private swingNormal(w: Walker, dt: number): void {
    const ex = -this.pose.dz - w.nx;
    const ez = this.pose.dx - w.nz;
    const len = Math.sqrt(ex * ex + ez * ez);
    if (len < 1e-6) return;
    const f = Math.min(1, (M.laneTurnRate * dt) / len);
    const x = w.nx + ex * f;
    const z = w.nz + ez * f;
    const norm = Math.sqrt(x * x + z * z);
    if (norm < 1e-3) {
      w.nx = -this.pose.dz;
      w.nz = this.pose.dx;
      return;
    }
    w.nx = x / norm;
    w.nz = z / norm;
  }

  /** Stands `w` still for `seconds`, looking around every few seconds. */
  private beginIdle(w: Walker, seconds: number): void {
    w.idle = seconds;
    w.phone = this.rnd() < M.phoneChance;
    w.look = 0;
    w.lookT = M.lookInterval[0] + (M.lookInterval[1] - M.lookInterval[0]) * this.rnd();
  }

  /** Reverses `w` to `dir` keeping its world position: the lane flips side and the jump eases out as an offset. */
  private flipLane(w: Walker, dir: 1 | -1): void {
    const before = w.lat;
    w.dir = dir;
    w.lat = laneOffset(w.lane, dir);
    const jump = before - w.lat;
    w.ox += w.nx * jump;
    w.oz += w.nz * jump;
  }

  private step(w: Walker, walk: WalkPath, dt: number): void {
    const kind = this.kinds[w.kind] as WalkerKind;
    const human = kind.fall === 'back';
    // Get out of the way of approaching vehicles (never targets; they always try to dodge).
    const m = this.moving;
    for (let k = 0; k < this.movingCount * 6; k += 6) {
      const rx = w.x - (m[k] ?? 0);
      const rz = w.z - (m[k + 1] ?? 0);
      const reach = m[k + 5] ?? 0;
      if (rx > reach || rx < -reach || rz > reach || rz < -reach || rx * rx + rz * rz > reach * reach) continue;
      const ux = m[k + 2] ?? 0;
      const uz = m[k + 3] ?? 0;
      const along = rx * ux + rz * uz;
      if (along < -1) continue;
      const side = rx * uz - rz * ux;
      if (Math.abs(side) > 3) continue;
      const sgn = side >= 0 ? 1 : -1;
      w.fvx = uz * sgn * kind.fleeSpeed;
      w.fvz = -ux * sgn * kind.fleeSpeed;
      w.fleeT = 1.2;
      w.idle = 0;
    }

    let amp = 1;
    if (w.fleeT > 0) {
      w.fleeT -= dt;
      w.ox += w.fvx * dt;
      w.oz += w.fvz * dt;
      amp = 1.35;
    } else if (w.stool < 0) {
      // Drift back to the path after dodging (a sitter stays exactly where its stool is).
      const off = Math.sqrt(w.ox * w.ox + w.oz * w.oz);
      if (off > 1e-6) {
        const step = Math.min(off * Math.min(1, dt * 0.8), M.driftBackSpeed * dt);
        w.ox -= (w.ox / off) * step;
        w.oz -= (w.oz / off) * step;
      }
    }

    const panicking = w.panic > 0;
    if (panicking) {
      w.panic -= dt;
      w.idle = 0;
      amp = 1.45;
    }
    let hurtFactor = 1;
    if (w.hurt > 0) {
      w.hurt = Math.max(0, w.hurt - dt);
      hurtFactor = M.hurtSpeed;
      const push = (M.hurtPush / M.hurtSeconds) * dt;
      w.ox += w.hx * push;
      w.oz += w.hz * push;
    }
    // Group followers mirror the leader's stops and walk its path; any panic or a fallen leader frees them.
    const lead = w.leader;
    if (lead) {
      if (w.fleeT > 0 || w.panic > 0 || lead.dead >= 0 || lead.panic > 0 || lead.fleeT > 0) {
        // A child whose adult falls or runs from gunfire runs off too (and despawns, CLAUDE.md §11).
        if (this.isChild[w.kind] && (lead.dead >= 0 || lead.panic > 0)) {
          w.panic = Math.max(w.panic, CIVILIAN_BALANCE.panicSeconds);
        }
        this.detach(w);
      } else {
        w.idle = lead.idle;
        this.followLeader(w, lead, dt);
      }
    }
    if (w.aimSeen > 0) w.aimSeen -= dt;
    else w.aimT = 0;
    if (w.up > 0) {
      if (w.panic > 0) {
        w.up = 0;
      } else if (w.fleeT > 0) {
        // A car coming at them beats the gun: they dodge it (never frozen in its path), then run from the aimer.
        w.up = 0;
        w.panic = Math.max(w.panic, CIVILIAN_BALANCE.panicSeconds);
      } else {
        w.up -= dt;
        w.idle = Math.max(w.idle, w.up + 0.05);
        w.fleeT = 0;
        if (w.up <= 0) {
          this.fleeFrom(w, w.upX, w.upZ, CIVILIAN_BALANCE.panicSeconds);
          w.idle = 0;
        }
      }
    }
    if (w.spot >= 0) {
      const spot = this.spots[w.spot];
      const done = w.spotHere && w.idle <= 0;
      if (done || !spot?.open || w.walk !== w.spotWalk || w.panic > 0 || w.fleeT > 0 || w.up > 0 || w.hurt > 0)
        this.leaveSpot(w);
    }
    const standing = w.idle > 0 && w.fleeT <= 0;
    if (w.chat && (!standing || w.chat.gone)) this.breakChat(w);
    if (human) this.updateSeat(w, kind, standing, dt);
    let slow = 1;
    if (human && !w.sitting && w.stool < 0) {
      if (((this.tick + w.gridIndex) & 1) === 0)
        w.slow = this.keepApart(w, dt * 2, !panicking && !standing && w.fleeT <= 0);
      slow = w.slow;
    }
    if (this.hasPerson) {
      const soft = !panicking && w.fleeT <= 0;
      slow = Math.min(slow, this.avoidPerson(w, human, dt, soft, soft && !standing));
    }
    const run = panicking ? (w.brisk ? w.speed * M.briskSpeed : kind.fleeSpeed * 1.25) : w.speed;
    if (panicking && w.brisk) amp = 1.15;
    const pace = run * hurtFactor * slow;
    if (standing) {
      w.idle -= dt;
      amp = 0;
      if (w.spotHere && !w.sitting && w.stool < 0) {
        const gap = w.spotLat - w.lat;
        const most = M.sitShuffleSpeed * dt;
        w.lat += gap > most ? most : gap < -most ? -most : gap;
      }
    } else if (w.fleeT <= 0 && !w.leader) {
      w.s += w.dir * pace * dt;
      if (w.spot >= 0 && (w.s - w.spotS) * w.dir >= 0) this.arriveAtSpot(w);
      else if (w.s < 0 || w.s > walk.length) this.turn(w, walk);
      else if (
        human &&
        !panicking &&
        w.spot < 0 &&
        !w.mate1 &&
        !kind.immune &&
        this.spots.length > 0 &&
        this.rnd() < dt * M.spotTryRate
      )
        this.tryClaimSpot(w, walk);
      if (!panicking && w.spot < 0 && this.rnd() < dt * 0.015) {
        this.beginIdle(w, 2 + this.rnd() * 8);
        if (human) this.tryChat(w);
      }
    }

    const current = this.nav.walks.get(w.walk) ?? walk;
    samplePolyline(current.points, 0, current.lengths, w.s, this.pose);
    // The lane offset swings round path corners at a bounded rate instead of jumping sideways.
    this.swingNormal(w, dt);
    w.fx = this.pose.dx * w.dir;
    w.fz = this.pose.dz * w.dir;
    const nx = this.pose.x + w.nx * w.lat + w.ox;
    const nz = this.pose.z + w.nz * w.lat + w.oz;
    if (dt > 1e-6) {
      const blend = Math.min(1, dt * 10);
      w.vx += ((nx - w.x) / dt - w.vx) * blend;
      w.vz += ((nz - w.z) / dt - w.vz) * blend;
    }
    w.x = nx;
    w.z = nz;
    w.y = this.pose.y;

    // Heading: turn toward the path direction (or the dodge / look-around heading) at a bounded rate.
    let target: number;
    let rate = panicking ? M.turnRateFlee : M.turnRateWalk;
    if (w.fleeT > 0) {
      target = Math.atan2(-w.fvx, -w.fvz);
      rate = M.turnRateFlee;
    } else {
      target = Math.atan2(-this.pose.dx * w.dir, -this.pose.dz * w.dir);
      if (standing && human) {
        w.lookT -= dt;
        if (w.lookT <= 0) {
          w.look = (this.rnd() * 2 - 1) * ((M.lookRangeDeg * Math.PI) / 180);
          w.lookT = M.lookInterval[0] + (M.lookInterval[1] - M.lookInterval[0]) * this.rnd();
        }
        let look = w.look;
        if (this.hasPerson && !w.sitting && w.up <= 0) this.glanceAtPerson(w, dt);
        if (w.glance > 0) {
          target = Math.atan2(-(this.px - w.x), -(this.pz - w.z));
          look = 0;
        } else if (this.faceOthers(w)) {
          target = this.faceYaw;
          look *= 0.3;
        } else if (w.chat) {
          target = Math.atan2(-(w.chat.x - w.x), -(w.chat.z - w.z));
          look *= 0.3;
        }
        if (w.spotHere && (w.glance <= 0 || this.keeper(w))) {
          target = w.spotYaw;
          look *= 0.3;
        }
        if (w.phone && w.glance <= 0) look = 0;
        target += look;
        if (w.up > 0) target = Math.atan2(-(w.upX - w.x), -(w.upZ - w.z));
        else if (w.sitting || w.sitW > 0) target = w.sitYaw;
      }
    }
    const delta = angleDelta(w.yaw, target);
    w.yaw = rotateBy(w.yaw, delta, rate * dt);

    let gait = amp;
    let pitch = 0;
    let lift = 0;
    if (human) {
      // Gait follows the real speed: the leg swing and the cycle length are matched so planted feet do not slide.
      const v = Math.sqrt(w.vx * w.vx + w.vz * w.vz);
      const walkAmp = gaitAmp(v);
      const moving = Math.max(0, Math.min(1, (v - M.standSpeed) / M.standBlend));
      gait = w.idleAmp + (walkAmp - w.idleAmp) * moving;
      const hip = ((HIP_HEIGHT * kind.stride) / 1.4) * w.scale;
      const stride = Math.max(M.minStride, gaitStride(walkAmp, hip));
      w.phase += ((v * dt) / stride) * TAU + w.idleRate * dt * (1 - moving);
      if (moving === 0 && Math.abs(delta) > M.turnInPlaceAngle) {
        gait = Math.max(gait, M.turnInPlaceAmp);
        w.phase += M.turnInPlaceRate * dt;
      }
      w.phase %= TAU;
      const phoning = w.phone && w.idle > 0 && !w.chat && w.glance <= 0 && w.group === 0 && !this.isChild[w.kind];
      w.phoneW = phoning
        ? Math.min(1, w.phoneW + dt / M.sitLowerSeconds)
        : Math.max(0, w.phoneW - dt / M.sitRiseSeconds);
      const upWeight = w.up > 0 ? Math.min(1, (CIVILIAN_BALANCE.handsUpSeconds - w.up) / AIM_BLEND_SECONDS) : 0;
      gait =
        w.up > 0
          ? encodeGait(gait, 'handsUp', upWeight)
          : w.sitW > 0
            ? encodeGait(gait, 'sit', w.sitW)
            : w.phoneW > 0
              ? encodeGait(gait, 'twoHands', w.phoneW * M.phoneWeight)
              : encodeGait(gait, 'none');
      if (w.hurt > 0) {
        const fwd = -w.hx * Math.sin(w.yaw) - w.hz * Math.cos(w.yaw);
        const right = w.hx * Math.cos(w.yaw) - w.hz * Math.sin(w.yaw);
        const fl = flinchPose(w.hurt, M.hurtSeconds, M.hurtPitch, M.hurtLean, fwd, right, this.flinchScratch);
        pitch = fl.roll !== 0 ? encodeRoll(fl.roll) : fl.pitch;
      } else if (w.nod > 0) {
        // Negative pitch leans the body forward: a small bow.
        w.nod = Math.max(0, w.nod - dt);
        pitch = -M.nodPitch * Math.sin(Math.PI * (1 - w.nod / M.nodSeconds));
      }
    } else {
      if (amp > 0) {
        const speed = w.fleeT > 0 ? kind.fleeSpeed : pace;
        w.phase += ((speed * dt) / kind.stride) * TAU;
      }
      const rest = kind.rest;
      if (rest) {
        w.restT = standing && !panicking ? w.restT + dt : 0;
        const down = w.restT >= M.restDelay;
        w.restW = down ? Math.min(1, w.restW + dt / M.restLowerSeconds) : Math.max(0, w.restW - dt / M.restRiseSeconds);
        if (w.restW > 0) {
          gait = encodeGait(0, rest.pose, w.restW);
          pitch = rest.pitch * w.restW;
          lift = rest.lift * w.restW * w.scale;
        }
      }
    }
    if (w.sitW > 0) lift = -SIT_DROP * w.sitW * w.scale;
    if (w.stool >= 0) {
      const stools = this.opts.stools as CrowdBatch;
      stools.set(w.stool, w.x + Math.sin(w.sitYaw) * 0.04, w.y, w.z + Math.cos(w.sitYaw) * 0.04, w.sitYaw, 1, 0, 0, 0);
    }
    kind.batch.set(w.slot, w.x, w.y + lift, w.z, w.yaw, w.scale, w.phase, gait, pitch);
  }

  /**
   * Street stool life cycle of a person: a long idle stop of an allowed adult in the allowed area may turn to face the
   * road and sit (a stool appears under them once turned, the body lowers onto it), for `sitSeconds`; then they rise.
   * Any panic, hit, hands-up, group or chat, or leaving the stop, stands them up at once and removes the stool.
   */
  private updateSeat(w: Walker, kind: WalkerKind, standing: boolean, dt: number): void {
    // Also while rising from the stool: someone dodging a car or fleeing never moves in the sit pose or drags it along.
    const seated = w.sitting || w.stool >= 0;
    if (seated && (!standing || w.hurt > 0 || w.up > 0 || w.panic > 0 || w.leader !== null || w.chat !== null)) {
      this.standUp(w, false);
    }
    if (!standing) w.sitChecked = false;
    else if (!w.sitting && !w.sitChecked && w.sitW === 0) {
      w.sitChecked = true;
      this.tryStartSit(w, kind);
    }
    if (w.sitting && w.stool < 0) {
      // Sidestep to the seat on the building side while turning to face the road; the stool appears once there.
      // Any leftover offset (a dodge, being jostled) goes too, so the seat is exactly at the building edge.
      const gap = w.sitLat - w.lat;
      const most = M.sitShuffleSpeed * dt;
      w.lat += gap > most ? most : gap < -most ? -most : gap;
      const off = Math.sqrt(w.ox * w.ox + w.oz * w.oz);
      const keep = off > most ? 1 - most / off : 0;
      w.ox *= keep;
      w.oz *= keep;
      const there = Math.abs(w.sitLat - w.lat) < 1e-3 && keep === 0;
      if (there && Math.abs(angleDelta(w.yaw, w.sitYaw)) < M.sitTurnTolerance) {
        this.addStool(w);
        if (w.stool < 0) this.standUp(w, false);
      }
    }
    if (w.sitting) {
      w.sitT -= dt;
      if (w.sitT <= 0) this.standUp(w, true);
    }
    if (w.sitting && w.stool >= 0) {
      w.sitW = Math.min(1, w.sitW + dt / M.sitLowerSeconds);
    } else {
      if (w.sitW > 0) w.sitW = Math.max(0, w.sitW - dt / M.sitRiseSeconds);
      if (w.sitW <= 0 && w.stool >= 0) {
        this.dropStool(w);
        this.flipLane(w, w.dir);
      }
    }
  }

  private tryStartSit(w: Walker, kind: WalkerKind): void {
    const stools = this.opts.stools;
    if (!stools || !kind.canSit || kind.immune || this.isChild[w.kind] === true) return;
    if (w.leader || w.mate1 || w.chat || w.up > 0 || w.panic > 0 || w.hurt > 0 || w.idle < M.sitMinIdle) return;
    // A shopkeeper stands at the shop front.
    if (this.keeper(w)) return;
    if (stools.full || (this.opts.sitHere && !this.opts.sitHere(w.x, w.z))) return;
    // Sidewalks only: a crosswalk or footpath stop must never put a stool in the road or the middle of a path.
    if (this.nav.walks.get(w.walk)?.kind !== WalkKind.sidewalk) return;
    if (this.rnd() >= M.sitChance) return;
    const road = this.nav.nearestEdge(w.x, w.z);
    if (!road || road.distance > M.sitRoadRange) return;
    samplePolyline(road.edge.points, 0, road.edge.lengths, road.s, this.seatPose);
    const side = (this.seatPose.x - w.x) * w.nx + (this.seatPose.z - w.z) * w.nz >= 0 ? 1 : -1;
    w.sitYaw = Math.atan2(-w.nx * side, -w.nz * side);
    w.sitLat = -side * M.sitEdgeOffset;
    w.sitT = M.sitSeconds[0] + (M.sitSeconds[1] - M.sitSeconds[0]) * this.rnd();
    w.idle = Math.max(w.idle, w.sitT + M.sitLowerSeconds + 1);
    w.sitting = true;
  }

  /**
   * Ends a seat: `gentle` lets them rise over `sitRiseSeconds` and keep the stool till then; otherwise (or when still on
   * the way to the seat, with no stool yet) at once. Either way the long stop that was booked for the seat is over.
   */
  private standUp(w: Walker, gentle: boolean): void {
    if (!w.sitting && w.sitW === 0 && w.stool < 0) return;
    w.sitting = false;
    w.idle = Math.min(w.idle, M.sitRiseSeconds + 0.1);
    if (gentle && w.stool >= 0) return;
    w.sitW = 0;
    this.dropStool(w);
    // Back to the walking lane; the sidestep eases out as an offset.
    this.flipLane(w, w.dir);
  }

  private addStool(w: Walker): void {
    const stools = this.opts.stools;
    if (!stools || w.stool >= 0) return;
    const slot = stools.add(STOOL_COLORS);
    if (slot < 0) return;
    w.stool = slot;
    this.stoolOwners[slot] = w;
  }

  private dropStool(w: Walker): void {
    const stools = this.opts.stools;
    if (!stools || w.stool < 0) return;
    const moved = stools.swapRemove(w.stool);
    if (moved >= 0) {
      const other = this.stoolOwners[moved];
      if (other) {
        other.stool = w.stool;
        this.stoolOwners[w.stool] = other;
      }
    }
    this.stoolOwners.length = stools.count;
    w.stool = -1;
  }

  /**
   * A loner walking past an open spot just ahead on its own pavement stops there if it has room: it walks on to its
   * place beside the spot (`spotStand`) and stands facing it (a shopkeeper faces the street) for a while.
   */
  private tryClaimSpot(w: Walker, walk: WalkPath): void {
    samplePolyline(walk.points, 0, walk.lengths, w.s, this.seatPose);
    const tx = this.seatPose.dx;
    const tz = this.seatPose.dz;
    for (let i = 0; i < this.spots.length; i++) {
      const spot = this.spots[i] as CrowdSpot;
      if (!spot.open) continue;
      const rx = spot.x - this.seatPose.x;
      const rz = spot.z - this.seatPose.z;
      const ahead = (rx * tx + rz * tz) * w.dir;
      const side = -rx * tz + rz * tx;
      if (ahead <= 0 || ahead > M.spotAhead || Math.abs(side) > M.spotSide) continue;
      const slot = this.spotPeople(i);
      if (slot >= (spot.shop ? M.shopPeople : M.stallPeople)) continue;
      const stand = spotStand(slot, side, M.spotGap, M.sitEdgeOffset);
      const s = w.s + (ahead + stand.along) * w.dir;
      if (s < 0 || s > walk.length) continue;
      w.spot = i;
      w.spotS = s;
      w.spotLat = stand.lat;
      w.spotSlot = slot;
      w.spotHere = false;
      w.spotWalk = w.walk;
      this.breakChat(w);
      return;
    }
  }

  private arriveAtSpot(w: Walker): void {
    const spot = this.spots[w.spot];
    if (!spot) return;
    w.s = w.spotS;
    w.spotHere = true;
    const r = this.rnd();
    const keeper = spot.shop && w.spotSlot === 0;
    const span = keeper ? M.keeperSeconds : M.buyerSeconds;
    this.beginIdle(w, span[0] + (span[1] - span[0]) * r);
    // A shopkeeper minds the shop, not a phone.
    if (keeper) w.phone = false;
    const walk = this.nav.walks.get(w.walk);
    if (!walk) return;
    samplePolyline(walk.points, 0, walk.lengths, w.s, this.seatPose);
    const nx = -this.seatPose.dz;
    const nz = this.seatPose.dx;
    const sgn = w.spotLat >= 0 ? 1 : -1;
    // Buyers face the stall; the shopkeeper stands with the shop behind them, facing the street.
    w.spotYaw = keeper
      ? Math.atan2(nx * sgn, nz * sgn)
      : Math.atan2(-(spot.x - this.seatPose.x), -(spot.z - this.seatPose.z));
  }

  /** Leaves a spot (done, closed, or something happened): back to the walking lane, the sidestep easing out. */
  private leaveSpot(w: Walker): void {
    const here = w.spotHere;
    w.spot = -1;
    w.spotHere = false;
    if (!here) return;
    w.idle = Math.min(w.idle, 0.3);
    this.flipLane(w, w.dir);
  }

  /** Whether a moving vehicle will be at the crossing from (ax, az) to (bx, bz) within `crossWaitSeconds`. */
  private carComing(ax: number, az: number, bx: number, bz: number): boolean {
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    const half = Math.hypot(bx - ax, bz - az) / 2 + 2;
    const m = this.moving;
    for (let i = 0; i < this.movingCount * 6; i += 6) {
      const rx = mx - (m[i] ?? 0);
      const rz = mz - (m[i + 1] ?? 0);
      const ux = m[i + 2] ?? 0;
      const uz = m[i + 3] ?? 0;
      const along = rx * ux + rz * uz;
      // Up to a car length past the crossing still counts: its tail has not cleared it yet.
      if (along < -half || along > (m[i + 4] ?? 0) * M.crossWaitSeconds + half) continue;
      if (Math.abs(rx * uz - rz * ux) < half) return true;
    }
    return false;
  }

  /** At a path end: continue onto a nearby path (crossing the street / turning the corner) or stop, turn and walk back. */
  /** A brief look at the player walking past: once per pass, ending early once they are out of range. */
  private glanceAtPerson(w: Walker, dt: number): void {
    const d2 = (this.px - w.x) ** 2 + (this.pz - w.z) ** 2;
    const r = M.glanceRadius;
    if (d2 > r * r * 2.25) {
      w.glanced = false;
      w.glance = 0;
    } else if (d2 < r * r && !w.glanced) {
      w.glanced = true;
      w.glance = M.glanceSeconds;
    } else if (w.glance > 0) {
      w.glance -= dt;
    }
  }

  /**
   * A panicked walker's way on at a path end: the joining path (not across a road) or the way back, whichever heads
   * most away from the danger; null means turn back.
   */
  private fleeEnd(w: Walker, walk: WalkPath, x: number, z: number, atEnd: boolean) {
    const ends = this.nav
      .walkEndsNear(x, z, 16, walk.id)
      .filter((e) => Math.hypot(e.x - x, e.z - z) <= M.crossMinGap && this.nav.walks.has(e.walk));
    const headings = ends.map((e): [number, number] => {
      const p = this.nav.walks.get(e.walk) as WalkPath;
      samplePolyline(p.points, 0, p.lengths, e.atStart ? 0 : p.length, this.pose);
      return e.atStart ? [this.pose.dx, this.pose.dz] : [-this.pose.dx, -this.pose.dz];
    });
    samplePolyline(walk.points, 0, walk.lengths, atEnd ? walk.length : 0, this.pose);
    headings.push(atEnd ? [-this.pose.dx, -this.pose.dz] : [this.pose.dx, this.pose.dz]);
    return ends[mostAway(x - w.dangerX, z - w.dangerZ, headings)] ?? null;
  }

  private turn(w: Walker, walk: WalkPath): void {
    const atEnd = w.s > walk.length;
    const i = atEnd ? walk.lengths.length - 1 : 0;
    const x = walk.points[i * 3] ?? 0;
    const z = walk.points[i * 3 + 2] ?? 0;
    const next =
      w.panic > 0
        ? this.fleeEnd(w, walk, x, z, atEnd)
        : this.rnd() < 0.85
          ? this.nav.nearestWalkEnd(x, z, 16, walk.id, this.rnd())
          : null;
    const nextWalk = next ? this.nav.walks.get(next.walk) : undefined;
    const j = next && nextWalk ? (next.atStart ? 0 : nextWalk.lengths.length - 1) : 0;
    const ex = nextWalk?.points[j * 3] ?? x;
    const ez = nextWalk?.points[j * 3 + 2] ?? z;
    const crossing = Math.hypot(ex - x, ez - z) > M.crossMinGap;
    // Someone running from danger never runs across a road: they turn back along the pavement instead.
    if (next && nextWalk && !(crossing && w.panic > 0)) {
      if (crossing && this.carComing(x, z, ex, ez)) {
        w.s = Math.max(0, Math.min(walk.length, w.s));
        this.beginIdle(w, M.crossWaitStep);
        return;
      }
      w.walk = nextWalk.id;
      w.s = next.atStart ? 0 : nextWalk.length;
      w.dir = next.atStart ? 1 : -1;
      w.lat = laneOffset(w.lane, w.dir);
      // Keep the world position continuous: carry the jump as an offset that eases back.
      samplePolyline(nextWalk.points, 0, nextWalk.lengths, w.s, this.pose);
      w.ox = w.x - (this.pose.x + w.nx * w.lat);
      w.oz = w.z - (this.pose.z + w.nz * w.lat);
    } else {
      w.s = Math.max(0, Math.min(walk.length, w.s));
      samplePolyline(walk.points, 0, walk.lengths, w.s, this.pose);
      this.flipLane(w, w.dir === 1 ? -1 : 1);
      if (w.panic > 0) return;
      this.beginIdle(w, M.deadEndIdleBase + this.rnd() * M.deadEndIdleSpread);
      w.lookT = w.idle + 1;
    }
  }
}
