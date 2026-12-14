import { FOOT_ANIMATION, type FootAnimation } from '../../content/footAnimation';
import { HIP_HEIGHT, LEG_SWING, gaitAmp, gaitStride } from '../world/CrowdMaterial';

/** Bones the animator drives. "Right" is +X (the model faces −Z); positive X rotation swings a hanging limb forward. */
export const POSE_BONE_NAMES = [
  'root',
  'pelvis',
  'spine',
  'chest',
  'head',
  'upperArmL',
  'forearmL',
  'handL',
  'upperArmR',
  'forearmR',
  'handR',
  'thighL',
  'shinL',
  'footL',
  'thighR',
  'shinR',
  'footR',
  'hem',
] as const;
export type PoseBoneName = (typeof POSE_BONE_NAMES)[number];

/** Euler angles (rad, applied in Y-X-Z order) relative to the bone's parent. */
export interface BoneAngles {
  x: number;
  y: number;
  z: number;
}

/** One frame of output: per-bone angles plus the offsets of the pelvis and root from their rest positions (m). */
export interface FootPose {
  readonly bones: Record<PoseBoneName, BoneAngles>;
  pelvisY: number;
  pelvisZ: number;
  rootY: number;
  /** 0..1 how far the gun is shouldered and aimed (1) rather than carried (0). */
  gunAim: number;
  /** 0..1 how far the arms are lowered to the hip by a weapon swap (eased). */
  swap: number;
  /** Gait phase (rad) and the metres travelled per full cycle it is advancing at. */
  phase: number;
  stride: number;
  /** Leg swing amplitude (rad) currently applied. */
  legAmplitude: number;
}

export function createFootPose(): FootPose {
  const bones = {} as Record<PoseBoneName, BoneAngles>;
  for (const n of POSE_BONE_NAMES) bones[n] = { x: 0, y: 0, z: 0 };
  return { bones, pelvisY: 0, pelvisZ: 0, rootY: 0, gunAim: 0, swap: 0, phase: 0, stride: 1, legAmplitude: 0 };
}

/** Most thigh swing and swing-phase knee flex (rad) a body allows. */
export interface LegLimit {
  readonly thigh: number;
  readonly knee: number;
}

export const NO_LEG_LIMIT: LegLimit = { thigh: Infinity, knee: Infinity };

export type ArmPose = 'none' | 'oneHand' | 'twoHands';

/** What is in the hands: nothing, bare fists, a pistol or a long gun (smg, shotgun, rifle). */
export type WeaponHold = 'none' | 'fists' | 'pistol' | 'long';

/** What the solver needs each render frame (body frame: forward is where the body faces, right is its +X). */
export interface FootInput {
  speed: number;
  forwardSpeed: number;
  rightSpeed: number;
  /** Body yaw rate (rad/s), positive = turning left. */
  yawRate: number;
  grounded: boolean;
  verticalSpeed: number;
  /** Counts up with every landing; a change means a new landing with `landSpeed` (m/s, positive). */
  landings: number;
  landSpeed: number;
  crouched: boolean;
  sprinting: boolean;
  armPose: ArmPose;
  /** Aim pitch (rad), positive = up. */
  aimPitch: number;
  /** Seconds since knocked out, or −1. */
  downTime: number;
  hold: WeaponHold;
  /** Progress (0..1) of the current punch, or −1 when none is being thrown. */
  punch: number;
  /** Camera yaw minus body yaw, wrapped to ±π (rad, positive = camera to the left), and the view pitch (+ = up). */
  lookYaw: number;
  lookPitch: number;
  /** Progress (0..1) of stepping out of a car, or −1 when not. */
  exit: number;
  /** Weapon swap lowering (0 = ready, 1 = hands at the hip), or −1 when no swap is running. */
  swap: number;
}

/** Scratch vector for the arm kinematics. */
interface V3 {
  x: number;
  y: number;
  z: number;
}

/** Rotates `v` by the bone's Euler angles (Y·X·Z order, as the rig applies them). */
function rotateYXZ(v: V3, ax: number, ay: number, az: number): void {
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  const x1 = v.x * cz - v.y * sz;
  const y1 = v.x * sz + v.y * cz;
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const y2 = y1 * cx - v.z * sx;
  const z2 = y1 * sx + v.z * cx;
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  v.x = x1 * cy + z2 * sy;
  v.y = y2;
  v.z = -x1 * sy + z2 * cy;
}

const TAU = Math.PI * 2;
/** A hold's weight below this leaves the arms to the free swing. */
const HOLD_EPS = 0.002;
/** |sin| of the shoulder pitch above which the Euler angles are gimballed (roll folds into yaw). */
const GIMBAL = 0.9999;
const MAX_DT = 0.25;
/** Shortest stance as a share of the gait cycle: below it a planted foot would have to slide. */
const MIN_DUTY = 0.3;

const wrapPi = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Procedural pose solver for the player's skeleton. Pure and allocation-free: `update` writes into one reused
 * `FootPose`. Every change eases with `1 − exp(−k·dt)`, so the result does not depend on the frame rate.
 */
/** Frame-rate-independent blend factor for an exponential approach at `rate` (1/s) over `dt` seconds. */
function easeBy(dt: number, rate: number): number {
  return 1 - Math.exp(-rate * dt);
}

/**
 * Leg swing in −1..1 for a gait phase, matching `sin(phase)` at its turning points: +1 (forward) at π/2, −1 at
 * π/2 + 2π·duty. Over the stance (`duty` of the cycle) it falls linearly so, through `asin`, the foot travels back at a
 * constant speed and does not slide; the swing brings it forward again on a cosine ease.
 */
export function stanceWave(phase: number, duty: number): number {
  const u = ((((phase - Math.PI / 2) / TAU) % 1) + 1) % 1;
  if (u < duty) return 1 - (2 * u) / duty;
  return -Math.cos((Math.PI * (u - duty)) / (1 - duty));
}

/** 0..1 knee lift: 0 through the stance, a sine bump through the swing. */
function swingLift(phase: number, duty: number): number {
  const u = ((((phase - Math.PI / 2) / TAU) % 1) + 1) % 1;
  return u < duty ? 0 : Math.sin((Math.PI * (u - duty)) / (1 - duty));
}

const asinSafe = (v: number): number => Math.asin(clamp(v, -1, 1));

/** Moves a bone's angles a fraction `w` of the way to (x, y, z). */
function mixAngles(a: BoneAngles, x: number, y: number, z: number, w: number): void {
  a.x = lerp(a.x, x, w);
  a.y = lerp(a.y, y, w);
  a.z = lerp(a.z, z, w);
}

export class FootAnimator {
  readonly pose = createFootPose();
  private readonly t: FootAnimation;
  private started = false;
  private time = 0;
  private phase = 0;
  private speedSm = 0;
  /** Ground speed the stride and stance timing are sized for: slower than `speedSm`, so a capsule that stops for a frame
   * or two (a kerb edge, a bump) does not resize the stride mid-swing and snap the swinging leg (walk check, sprint). */
  private strideSpeed = 0;
  private gait = 0;
  private theta = 0;
  private turn = 0;
  private dirF = 1;
  private dirR = 0;
  private crouch = 0;
  private air = 0;
  private a1 = 0;
  private a2 = 0;
  private wGuard = 0;
  private wLow = 0;
  private wLong = 0;
  private wPistol = 0;
  private wSwap = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private readonly hand: V3 = { x: 0, y: 0, z: 0 };
  private readonly pole: V3 = { x: 0, y: 0, z: 0 };
  private readonly tmp: V3 = { x: 0, y: 0, z: 0 };
  private ikX = 0;
  private ikY = 0;
  private ikZ = 0;
  private ikElbow = 0;
  private slack = 0;
  private lean = 0;
  private bank = 0;
  private accel = 0;
  private prevForward = 0;
  private lastLandings = 0;
  private landT = 1e9;
  private landAmp = 0;

  /** Distance between the shoulder joints of the current body (the hands meet the gun relative to it). */
  shoulderGap: number;

  /** Leg limits of the current body (a long skirt shortens the step). */
  legLimit: LegLimit = NO_LEG_LIMIT;

  /** Distance (m) between the hip joints of the current body. */
  hipGap: number;

  constructor(tuning: FootAnimation = FOOT_ANIMATION) {
    this.t = tuning;
    this.shoulderGap = 2 * tuning.arm.shoulderX;
    this.hipGap = tuning.gait.stanceWidth;
  }

  /** Back to a standing rest (after a teleport or a mode change). */
  reset(): void {
    this.started = false;
    this.time = 0;
    this.phase = 0;
    this.speedSm = 0;
    this.strideSpeed = 0;
    this.gait = 0;
    this.theta = 0;
    this.turn = 0;
    this.dirF = 1;
    this.dirR = 0;
    this.crouch = 0;
    this.air = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.wGuard = 0;
    this.wLow = 0;
    this.wLong = 0;
    this.wPistol = 0;
    this.wSwap = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.slack = 0;
    this.lean = 0;
    this.bank = 0;
    this.accel = 0;
    this.landT = 1e9;
    this.landAmp = 0;
  }

  update(input: FootInput, dt: number): FootPose {
    const t = this.t;
    const g = t.gait;
    const r = t.rates;
    const d = clamp(fin(dt), 0, MAX_DT);
    const speed = Math.max(0, fin(input.speed));
    const fwd = fin(input.forwardSpeed);
    const rgt = fin(input.rightSpeed);
    const yawRate = fin(input.yawRate);
    const vy = fin(input.verticalSpeed);
    const grounded = input.grounded;
    const down = input.downTime >= 0;
    if (!this.started) {
      this.started = true;
      this.lastLandings = input.landings;
      this.prevForward = fwd;
    }
    this.time += d;

    if (input.landings !== this.lastLandings) {
      this.lastLandings = input.landings;
      this.landAmp = Math.min(t.land.dipMax, Math.max(0, fin(input.landSpeed)) * t.land.dipPerSpeed);
      this.landT = 0;
    } else {
      this.landT += d;
    }
    const dip =
      this.landT < t.land.attack
        ? (this.landAmp * this.landT) / t.land.attack
        : this.landAmp * Math.exp(-(this.landT - t.land.attack) / t.land.recover);

    // Smoothed state.
    this.speedSm += (speed - this.speedSm) * easeBy(d, r.speed);
    this.strideSpeed += (speed - this.strideSpeed) * easeBy(d, r.stride);
    const runBlend = smooth(g.runBlendFrom, g.runBlendTo, this.speedSm);
    this.gait += ((grounded && speed > g.minGaitSpeed ? 1 : 0) - this.gait) * easeBy(d, r.gaitFade);
    this.crouch += ((input.crouched ? 1 : 0) - this.crouch) * easeBy(d, r.pose);
    this.air += ((grounded ? 0 : 1) - this.air) * easeBy(d, r.pose);
    const hold = input.hold;
    const armed = input.armPose !== 'none';
    const jabbing = input.punch >= 0 && input.punch <= 1;
    this.a1 += ((hold === 'none' && input.armPose === 'oneHand' ? 1 : 0) - this.a1) * easeBy(d, r.aim);
    this.a2 += ((hold === 'none' && input.armPose === 'twoHands' ? 1 : 0) - this.a2) * easeBy(d, r.aim);
    const easeHold = easeBy(d, r.hold);
    this.wGuard += ((hold === 'fists' && (armed || jabbing) ? 1 : 0) - this.wGuard) * easeHold;
    this.wLow += ((hold === 'long' && !armed ? 1 : 0) - this.wLow) * easeHold;
    this.wLong += ((hold === 'long' && armed ? 1 : 0) - this.wLong) * easeHold;
    this.wPistol += ((hold === 'pistol' && armed ? 1 : 0) - this.wPistol) * easeHold;
    const swapTarget = down ? 0 : clamp(fin(input.swap), 0, 1);
    this.wSwap += (swapTarget - this.wSwap) * easeBy(d, t.swap.follow);
    this.slack += ((down ? 1 : 0) - this.slack) * easeBy(d, r.pose);
    const hMove = Math.hypot(fwd, rgt);
    if (hMove > 0.1) {
      this.dirF += (fwd / hMove - this.dirF) * easeBy(d, r.direction);
      this.dirR += (rgt / hMove - this.dirR) * easeBy(d, r.direction);
    }
    if (d > 1e-4) {
      const raw = clamp((fwd - this.prevForward) / d, -30, 30);
      this.accel += (raw - this.accel) * easeBy(d, r.accel);
    }
    this.prevForward = fwd;

    // Gait cycle: the phase advances with the ground covered per cycle, so planted feet do not slide.
    const ampRaw = gaitAmp(this.strideSpeed);
    const crouch = Math.max(this.crouch, this.wGuard * t.fists.crouch);
    const swing = Math.min(g.thighMax, this.legLimit.thigh, LEG_SWING * ampRaw);
    // Walking: the stride the swing sweeps (planted feet don't slide). Running: capped cadence, longer flight.
    const cadence = lerp(
      g.cadenceRun,
      g.cadenceSprint,
      smooth(g.cadenceSpeedRun, g.cadenceSpeedSprint, this.strideSpeed),
    );
    const planted = gaitStride(swing / LEG_SWING, HIP_HEIGHT);
    // A shortened step (long skirt) quickens instead: a longer stride would shorten the stance until the foot slides.
    // Walking keeps a double-support stance (duty 0.5); running may shorten it to MIN_DUTY.
    const quickest = swing < g.thighMax ? planted / (2 * lerp(0.5, MIN_DUTY, runBlend)) : Infinity;
    const stride =
      Math.max(g.minStride, planted, Math.min(this.strideSpeed / cadence, quickest)) *
      lerp(1, t.crouch.strideScale, crouch);
    if (grounded) this.phase += (TAU * speed * d) / stride;
    this.theta += (swing - this.theta) * easeBy(d, r.amplitude);
    const gait = this.gait;
    const legSwing = this.theta * gait * lerp(1, t.crouch.gaitScale, crouch);
    const turnTarget = grounded && speed < 0.5 ? smooth(t.turn.minYawRate, t.turn.fullYawRate, Math.abs(yawRate)) : 0;
    this.turn += (turnTarget - this.turn) * easeBy(d, r.gaitFade);
    const turnW = this.turn * (1 - gait);
    this.phase += Math.abs(yawRate) * t.turn.cyclesPerRad * TAU * d * turnW;
    const phase = this.phase;

    const aim = Math.min(1, this.a1 + this.a2 + this.wLong + this.wPistol);
    const jab = jabbing ? this.jabExtension(input.punch) : 0;
    const look = t.look;
    const rel = wrapPi(fin(input.lookYaw));
    const lookFade = (1 - smooth(look.fadeFrom, look.fadeTo, Math.abs(rel))) * (1 - aim);
    this.lookYaw += (clamp(rel, -look.headMax, look.headMax) * lookFade - this.lookYaw) * easeBy(d, r.look);
    const pitchTarget = clamp(fin(input.lookPitch) * look.pitchShare, -look.pitchMax, look.pitchMax);
    this.lookPitch += (pitchTarget * lookFade - this.lookPitch) * easeBy(d, r.look);
    const airW = this.air * (1 - this.slack);
    const rise = airW * clamp(vy / 3, 0, 1);
    const fall = airW * smooth(1.5, t.air.fallArmsSpeed, -vy);

    // Torso lean and bank.
    const leanTarget =
      g.leanPerSpeed * this.speedSm * this.dirF + clamp(g.accelLean * this.accel, -g.accelLeanMax, g.accelLeanMax);
    this.lean += (leanTarget - this.lean) * easeBy(d, r.lean);
    const bankTarget = clamp(g.bankGain * yawRate * this.speedSm, -g.bankMax, g.bankMax);
    this.bank += (bankTarget - this.bank) * easeBy(d, r.lean);
    const lean = this.lean + crouch * t.crouch.lean + dip * t.land.leanPerDip + this.wGuard * t.fists.lean;

    const p = this.pose;
    const b = p.bones;
    const sinP = Math.sin(phase);

    // Pelvis and torso.
    const twistKeep = lerp(1, t.aim.twistKeep, aim);
    const twistP = lerp(g.pelvisTwistWalk, g.pelvisTwistRun, runBlend) * gait * twistKeep;
    const twistC = lerp(g.chestTwistWalk, g.chestTwistRun, runBlend) * gait * twistKeep;
    const shift = Math.sin(TAU * t.idle.shiftHz * this.time) * t.idle.shiftRoll * (1 - gait);
    const breath = Math.sin(TAU * t.idle.breathHz * this.time) * t.idle.breathAmp * (1 - 0.7 * gait);
    const ap = clamp(fin(input.aimPitch), -1.4, 1.4);

    b.root.x = 0;
    b.root.y = 0;
    b.root.z = 0;
    b.pelvis.x = -0.2 * lean;
    b.pelvis.y = twistP * sinP + jab * this.wGuard * t.fists.pelvisTwist;
    b.pelvis.z = shift;
    b.spine.x = -0.4 * lean;
    b.spine.y = -0.5 * (twistP + twistC) * sinP;
    b.spine.z = this.bank - shift * 0.8;
    b.chest.x = -0.4 * lean + breath + ap * t.aim.chestShare * aim;
    b.chest.y = b.spine.y + look.chestShare * this.lookYaw + jab * this.wGuard * t.fists.chestTwist;
    b.chest.z = 0;
    const torsoPitch = b.pelvis.x + b.spine.x + b.chest.x;
    b.head.x = -torsoPitch * 0.55 + ap * t.aim.headShare * aim + this.lookPitch;
    b.head.y = g.headCounter * twistC * sinP + (1 - look.chestShare) * this.lookYaw;
    b.head.z = -this.bank * 0.5;

    const bob = lerp(g.bobWalk, g.bobRun, runBlend) * gait * Math.cos(2 * phase);
    const kneeLand = dip * t.land.kneePerDip;
    p.pelvisY = bob - dip - crouch * t.crouch.drop;
    p.pelvisZ = crouch * t.crouch.pelvisBack;
    p.rootY = 0;
    p.gunAim = aim * (1 - this.wSwap);
    p.swap = this.wSwap;
    p.legAmplitude = legSwing;
    p.phase = phase;
    p.stride = stride;

    // Legs. The planted foot sweeps its contact length while the body covers `duty` of a stride: 0.5 when walking,
    // shorter (a flight phase) once the stride outgrows the planted sweep.
    const duty = clamp((0.5 * planted) / stride, MIN_DUTY, 0.5);
    const kneeSwing = Math.min(this.legLimit.knee, lerp(g.kneeSwingWalk, g.kneeSwingRun, runBlend));
    // Sideways, each ankle sits half the step width from the centre line; a crouch keeps the standing width.
    const stepHalf = 0.5 * lerp(g.stanceWidth, lerp(g.stepWidthWalk, g.stepWidthRun, runBlend), gait * (1 - crouch));
    const legLen = g.thighLen + g.shinLen;
    // Planted foot's rise above a straight-down stance leg: the pelvis drops by it so the foot stays on the ground. In a
    // flight phase (no foot planted) the lower foot sets it, so neither swinging foot dips through the ground.
    let plantedRise = Infinity;
    let lowestRise = Infinity;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const thigh = side > 0 ? b.thighR : b.thighL;
      const shin = side > 0 ? b.shinR : b.shinL;
      const foot = side > 0 ? b.footR : b.footL;
      const ph = side > 0 ? phase : phase + Math.PI;
      const sw = stanceWave(ph, duty);
      const fw = swingLift(ph, duty) ** 1.3;
      // Half the stance knee bend leans the thigh forward, so the ankle stays under the hip and a front and a back foot
      // at the same swing sit at the same height.
      const half = 0.5 * g.kneeStance * gait;
      const gaitThigh = asinSafe(sw * Math.sin(legSwing * this.dirF)) + half;
      const gaitKnee = (g.kneeStance + kneeSwing * fw) * gait;
      const footUp =
        g.thighLen * (Math.cos(half) - Math.cos(gaitThigh)) +
        g.shinLen * (Math.cos(half) - Math.cos(gaitThigh - gaitKnee));
      lowestRise = Math.min(lowestRise, footUp);
      if (fw === 0) plantedRise = Math.min(plantedRise, footUp);
      thigh.x =
        gaitThigh +
        sw * t.turn.thighAmp * turnW +
        (crouch * t.crouch.thigh + rise * (t.air.riseThigh + 0.15 * side) + kneeLand * 0.5) -
        b.pelvis.x;
      // The legs keep facing the way the body goes while the pelvis twists: a twisting swing plane would carry the
      // planted foot sideways across the centre line and short of the ground it has to sweep.
      thigh.y = -b.pelvis.y;
      // The leg (straight down in the bind pose) rolls onto the line from the hip to that ankle spot (+ = outward).
      const ankleX = stepHalf + g.swingClear * fw * gait;
      const roll = Math.atan2(ankleX - 0.5 * this.hipGap, legLen);
      thigh.z = sw * legSwing * this.dirR + side * roll;
      const knee =
        (g.kneeStance + kneeSwing * fw) * gait * lerp(1, t.crouch.gaitScale, crouch) +
        t.turn.kneeAmp * turnW * fw +
        crouch * t.crouch.knee +
        rise * t.air.riseKnee +
        fall * t.air.fallKnee +
        kneeLand;
      shin.x = -knee;
      shin.y = 0;
      shin.z = 0;
      foot.x = -(b.pelvis.x + thigh.x + shin.x) * g.footFlat;
      foot.y = 0;
      // Undo the leg's roll so the sole stays flat on the ground.
      foot.z = -thigh.z;
    }

    const footRise = plantedRise < Infinity ? plantedRise : lowestRise;
    p.pelvisY -= footRise * g.plantPelvis * (1 - runBlend) * (1 - this.air);

    // Arms.
    const armSwing =
      lerp(g.armSwingWalk, g.armSwingRun, runBlend) *
      lerp(g.armSwingFloor, 1, clamp(this.speedSm / 1.6, 0, 1)) *
      gait *
      lerp(1, 0.6, crouch);
    const gaitElbow = lerp(g.elbowWalk, g.elbowRun, runBlend);
    const gunArm = Math.PI / 2 + ap - torsoPitch;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const upper = side > 0 ? b.upperArmR : b.upperArmL;
      const fore = side > 0 ? b.forearmR : b.forearmL;
      const hand = side > 0 ? b.handR : b.handL;
      const s = -Math.sin(side > 0 ? phase : phase + Math.PI);
      const swingScale = side < 0 ? 1 - 0.7 * this.a1 : 1;
      let pitch = armSwing * this.dirF * s * swingScale;
      let roll = armSwing * 0.3 * this.dirR * s;
      let yaw = 0;
      let elbow = lerp(g.idleElbow, gaitElbow + g.elbowSwing * runBlend * (0.5 + 0.5 * s), gait);
      roll += side * g.armSplay * (1 - aim);
      const free = 1 - aim;
      pitch += free * (rise * t.air.riseArmPitch + fall * t.air.fallArmPitch);
      roll += free * side * (rise * t.air.riseArmRoll + fall * t.air.fallArmRoll);
      const hold = side > 0 ? this.a1 + this.a2 : this.a2;
      if (hold > 0) {
        const raised = side > 0 ? gunArm : gunArm - t.aim.supportDrop;
        const holdElbow = side > 0 ? this.a1 * t.aim.elbowOne + this.a2 * t.aim.elbowTwo : t.aim.elbowTwo * 2;
        pitch = lerp(pitch, raised, hold);
        roll = lerp(roll, 0, hold);
        elbow = lerp(elbow, holdElbow, hold);
        yaw = side < 0 ? t.aim.supportYaw * this.a2 : 0;
      }
      upper.x = pitch;
      upper.y = yaw;
      upper.z = roll;
      fore.x = elbow;
      fore.y = 0;
      fore.z = 0;
      hand.x = 0;
      hand.y = 0;
      hand.z = 0;
    }

    if (Math.max(this.wGuard, this.wLow, this.wLong, this.wPistol, this.wSwap) > HOLD_EPS) {
      const reach = armSwing * this.dirF * -sinP * t.longGun.swingKeep;
      this.holdArms(ap, torsoPitch, b.pelvis.y + b.spine.y + b.chest.y, jab, reach);
    }

    b.hem.x = g.hemSwing * gait * sinP + crouch * 0.5;
    b.hem.y = 0;
    b.hem.z = 0;

    if (input.exit >= 0 && !down) this.applyExit(clamp(fin(input.exit), 0, 1));
    if (this.slack > 0.001) this.applySlack(this.slack);
    if (down) {
      const tip = Math.min(1, input.downTime / t.down.tipTime) ** 2;
      b.root.x = tip * (Math.PI / 2);
      p.rootY = tip * t.down.rootLift;
    }
    return p;
  }

  /**
   * Blends the seated pose into the pose already solved: the leading (left, door side) leg swings out first, the
   * trailing leg follows, then the torso straightens. At progress 1 every weight is zero and the pose is untouched.
   */
  private applyExit(p: number): void {
    const x = this.t.exit;
    const b = this.pose.bones;
    const wLead = 1 - smooth(0, x.leadDone, p);
    const wTrail = 1 - smooth(x.leadDone * 0.5, x.trailDone, p);
    const wBody = 1 - smooth(x.leadDone * 0.5, x.standDone, p);
    const splay = Math.sin(Math.PI * clamp(p / Math.max(x.trailDone, 1e-3), 0, 1));
    mixAngles(b.thighL, x.seatedThigh, 0, 0, wLead);
    mixAngles(b.shinL, -x.seatedKnee, 0, 0, wLead);
    mixAngles(b.footL, 0, 0, 0, wLead);
    mixAngles(b.thighR, x.seatedThigh, 0, 0, wTrail);
    mixAngles(b.shinR, -x.seatedKnee, 0, 0, wTrail);
    mixAngles(b.footR, 0, 0, 0, wTrail);
    b.thighL.z -= x.legSplay * splay;
    const lean = x.lean * Math.sin(Math.PI * smooth(0, x.standDone, p));
    b.spine.x -= lean * 0.5;
    b.chest.x -= lean * 0.5;
    mixAngles(b.upperArmL, x.armPitch, 0, 0.1, wBody);
    mixAngles(b.upperArmR, x.armPitch, 0, -0.1, wBody);
    mixAngles(b.forearmL, x.armElbow, 0, 0, wBody);
    mixAngles(b.forearmR, x.armElbow, 0, 0, wBody);
    this.pose.pelvisY -= x.seatDrop * wBody;
  }

  /** Jab profile (0..1) at progress `p` of the punch: quick extension, slower return. */
  private jabExtension(p: number): number {
    const x = clamp(this.t.fists.punchExtend / this.t.fists.punchDuration, 0.05, 0.95);
    return p < x ? smooth(0, x, p) : 1 - smooth(x, 1, p);
  }

  /** Writes a body-frame vector turned into the chest bone's frame (undoing its yaw, then its pitch). */
  private toChest(out: V3, x: number, y: number, z: number, torsoPitch: number, torsoYaw: number): void {
    const cy = Math.cos(torsoYaw);
    const sy = Math.sin(torsoYaw);
    const x1 = x * cy - z * sy;
    const z1 = x * sy + z * cy;
    const cp = Math.cos(torsoPitch);
    const sp = Math.sin(torsoPitch);
    out.x = x1;
    out.y = y * cp + z1 * sp;
    out.z = -y * sp + z1 * cp;
  }

  /**
   * Weapon holds. Each hold names where the hands go (body frame, relative to the shoulder); those positions are
   * blended with where the free-swinging arm's hand already is, and a two-bone solve turns the result into joint
   * angles, so entering and leaving a hold never pops.
   */
  private holdArms(ap: number, torsoPitch: number, torsoYaw: number, jab: number, reach: number): void {
    const t = this.t;
    const b = this.pose.bones;
    const gap = this.shoulderGap;
    const cap = Math.cos(ap);
    const sap = Math.sin(ap);
    const hand = this.hand;
    const pole = this.pole;
    const tmp = this.tmp;
    const rest = t.arm.restPoleRight;
    const g = t.fists;
    const lg = t.longGun;
    const pg = t.pistol;
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? 1 : -1;
      const upper = side > 0 ? b.upperArmR : b.upperArmL;
      const fore = side > 0 ? b.forearmR : b.forearmL;
      // Where the free arm's hand is now (shoulder-relative, chest frame).
      hand.x = 0;
      hand.y = -t.arm.upper;
      hand.z = 0;
      rotateYXZ(hand, upper.x, upper.y, upper.z);
      tmp.x = 0;
      tmp.y = -t.arm.fore * Math.cos(fore.x);
      tmp.z = -t.arm.fore * Math.sin(fore.x);
      rotateYXZ(tmp, upper.x, upper.y, upper.z);
      hand.x += tmp.x;
      hand.y += tmp.y;
      hand.z += tmp.z;
      this.toChest(pole, rest[0] * side, rest[1], rest[2], torsoPitch, torsoYaw);

      if (this.wGuard > HOLD_EPS) {
        const j = side > 0 ? jab : 0;
        const x = g.guardHand[0] * side + j * (g.jabHand[0] - g.guardHand[0]);
        const y = g.guardHand[1] + j * (g.jabHand[1] - g.guardHand[1]);
        const z = g.guardHand[2] + j * (g.jabHand[2] - g.guardHand[2]);
        this.blendHold(
          this.wGuard,
          x,
          y,
          z,
          g.guardPole[0] * side,
          g.guardPole[1],
          g.guardPole[2],
          torsoPitch,
          torsoYaw,
        );
      }
      if (this.wLow > HOLD_EPS) {
        const v = side > 0 ? lg.lowRight : lg.lowLeft;
        const pl = side > 0 ? lg.lowPoleRight : lg.lowPoleLeft;
        this.blendHold(this.wLow, v[0], v[1], v[2] + reach, pl[0], pl[1], pl[2], torsoPitch, torsoYaw);
      }
      if (this.wLong > HOLD_EPS) {
        const a = lg.aimRight;
        let x = a[0];
        let y = a[1] * cap - a[2] * sap;
        let z = a[1] * sap + a[2] * cap;
        if (side < 0) {
          x += gap;
          y += sap * lg.foregripReach - lg.foregripDrop;
          z -= cap * lg.foregripReach;
        }
        const pl = side > 0 ? lg.aimPoleRight : lg.aimPoleLeft;
        this.blendHold(this.wLong, x, y, z, pl[0], pl[1], pl[2], torsoPitch, torsoYaw);
      }
      if (this.wPistol > HOLD_EPS) {
        const a = pg.aimRight;
        let x = a[0];
        let y = a[1] * cap - a[2] * sap;
        let z = a[1] * sap + a[2] * cap;
        if (side < 0) {
          const o = pg.supportOffset;
          x += gap + o[0];
          y += o[1] * cap - o[2] * sap;
          z += o[1] * sap + o[2] * cap;
        }
        const pl = side > 0 ? pg.poleRight : pg.poleLeft;
        this.blendHold(this.wPistol, x, y, z, pl[0], pl[1], pl[2], torsoPitch, torsoYaw);
      }
      if (this.wSwap > HOLD_EPS) {
        // Weapon swap: the hands drop to the hip. A long gun's left hand stays on its low-ready foregrip.
        const sw = this.t.swap;
        const keep = side > 0 ? 0 : Math.min(1, this.wLong + this.wLow);
        this.blendHold(
          this.wSwap * (1 - keep),
          sw.lowHand[0] * side,
          sw.lowHand[1],
          sw.lowHand[2],
          sw.lowPole[0] * side,
          sw.lowPole[1],
          sw.lowPole[2],
          torsoPitch,
          torsoYaw,
        );
      }
      this.solveArm();
      upper.x = this.ikX;
      upper.y = this.ikY;
      upper.z = this.ikZ;
      fore.x = this.ikElbow;
      fore.y = 0;
      fore.z = 0;
    }
  }

  /** Eases the working hand position and elbow hint towards a hold's target (given in the body frame). */
  private blendHold(
    w: number,
    x: number,
    y: number,
    z: number,
    px: number,
    py: number,
    pz: number,
    torsoPitch: number,
    torsoYaw: number,
  ): void {
    const hand = this.hand;
    const pole = this.pole;
    const tmp = this.tmp;
    const k = clamp(w, 0, 1);
    this.toChest(tmp, x, y, z, torsoPitch, torsoYaw);
    hand.x = lerp(hand.x, tmp.x, k);
    hand.y = lerp(hand.y, tmp.y, k);
    hand.z = lerp(hand.z, tmp.z, k);
    this.toChest(tmp, px, py, pz, torsoPitch, torsoYaw);
    pole.x = lerp(pole.x, tmp.x, k);
    pole.y = lerp(pole.y, tmp.y, k);
    pole.z = lerp(pole.z, tmp.z, k);
  }

  /**
   * Two-bone solve for one arm: the hand at `this.hand` (relative to the shoulder, chest frame) with the elbow
   * towards `this.pole`. Writes the shoulder's Euler angles and the elbow flexion to `ikX/ikY/ikZ/ikElbow`.
   */
  private solveArm(): void {
    const l1 = this.t.arm.upper;
    const l2 = this.t.arm.fore;
    const h = this.hand;
    const p = this.pole;
    const dist = Math.hypot(h.x, h.y, h.z);
    const dc = clamp(dist, Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.995);
    let nx = 0;
    let ny = 0;
    let nz = -1;
    if (dist > 1e-6) {
      nx = h.x / dist;
      ny = h.y / dist;
      nz = h.z / dist;
    }
    // The elbow hint without its component along the arm.
    const dot = p.x * nx + p.y * ny + p.z * nz;
    let qx = p.x - dot * nx;
    let qy = p.y - dot * ny;
    let qz = p.z - dot * nz;
    let ql = Math.hypot(qx, qy, qz);
    if (ql < 1e-5) {
      // Hint parallel to the arm (or missing): use "behind" instead.
      qx = -nz * nx;
      qy = -nz * ny;
      qz = 1 - nz * nz;
      ql = Math.hypot(qx, qy, qz);
    }
    if (ql < 1e-5) {
      qx = 0;
      qy = 1;
      qz = 0;
      ql = 1;
    }
    qx /= ql;
    qy /= ql;
    qz /= ql;
    const cosA = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    const cosI = clamp((l1 * l1 + l2 * l2 - dc * dc) / (2 * l1 * l2), -1, 1);
    this.ikElbow = Math.PI - Math.acos(cosI);
    // Upper-arm direction d, and the direction m the forearm bends towards.
    const dx = cosA * nx + sinA * qx;
    const dy = cosA * ny + sinA * qy;
    const dz = cosA * nz + sinA * qz;
    let mx = -cosA * qx + sinA * nx;
    let my = -cosA * qy + sinA * ny;
    let mz = -cosA * qz + sinA * nz;
    const ml = Math.hypot(mx, my, mz) || 1;
    mx /= ml;
    my /= ml;
    mz /= ml;
    // The shoulder's rotation has columns a = d × m, −d and −m.
    const ax = dy * mz - dz * my;
    const ay = dz * mx - dx * mz;
    const az = dx * my - dy * mx;
    this.ikX = Math.asin(clamp(my, -1, 1));
    if (Math.abs(my) < GIMBAL) {
      this.ikY = Math.atan2(-mx, -mz);
      this.ikZ = Math.atan2(ay, -dy);
    } else {
      this.ikY = Math.atan2(-az, ax);
      this.ikZ = 0;
    }
  }

  /** Limbs go limp: every bone eases towards a relaxed lying pose. */
  private applySlack(w: number): void {
    const d = this.t.down;
    const b = this.pose.bones;
    mixAngles(b.pelvis, 0, 0, 0, w);
    mixAngles(b.spine, 0, 0, 0, w);
    mixAngles(b.chest, 0, 0, 0, w);
    mixAngles(b.head, 0.1, 0, d.headRoll, w);
    mixAngles(b.upperArmL, d.armPitch, 0, -d.armRoll, w);
    mixAngles(b.upperArmR, d.armPitch, 0, d.armRoll, w);
    mixAngles(b.forearmL, 0.3, 0, 0, w);
    mixAngles(b.forearmR, 0.3, 0, 0, w);
    mixAngles(b.thighL, 0.1, 0, -d.legRoll, w);
    mixAngles(b.thighR, 0.1, 0, d.legRoll, w);
    mixAngles(b.shinL, -d.knee, 0, 0, w);
    mixAngles(b.shinR, -d.knee, 0, 0, w);
    mixAngles(b.footL, 0.2, 0, 0, w);
    mixAngles(b.footR, 0.2, 0, 0, w);
    this.pose.pelvisY *= 1 - w;
    this.pose.pelvisZ *= 1 - w;
  }
}
