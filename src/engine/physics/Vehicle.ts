import type * as RAPIER from '@dimforge/rapier3d';
import { WHEEL_QUERY, type Physics } from './Physics';

/** Handling data for one vehicle class (content/vehicles.ts validates and supplies it). */
export interface VehicleSpec {
  readonly mass: number;
  /** Chassis collider half extents (x = half width, y = half height, z = half length). */
  readonly halfExtents: readonly [number, number, number];
  /** Collider centre relative to the body origin. */
  readonly colliderOffsetY: number;
  /** Rounded chassis edge radius (m); the outer size stays `halfExtents`. */
  readonly chassisBevel: number;
  /** Centre of mass relative to the body origin (negative = lower, more stable). */
  readonly centerOfMassY: number;
  readonly wheelBase: number;
  readonly trackWidth: number;
  /** Wheel attachment height relative to the body origin. */
  readonly wheelMountY: number;
  readonly wheelRadius: number;
  readonly suspensionRestLength: number;
  readonly suspensionStiffness: number;
  readonly suspensionCompression: number;
  readonly suspensionRelaxation: number;
  readonly maxSuspensionTravel: number;
  readonly frictionSlip: number;
  readonly sideFrictionStiffness: number;
  readonly drive: 'fwd' | 'rwd' | 'awd';
  readonly peakTorqueNm: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly gearRatios: readonly number[];
  readonly reverseRatio: number;
  readonly finalDrive: number;
  readonly brakeForce: number;
  /** Share of the service brake applied at the front axle (0.5 = even); the rear gets the rest. */
  readonly brakeBiasFront: number;
  readonly handbrakeForce: number;
  /** Rear tyre grip multiplier while the handbrake is held (1 = unchanged). */
  readonly handbrakeGripFactor: number;
  /** Rear lateral grip multiplier while the handbrake is held. */
  readonly handbrakeSideFactor: number;
  /** Seconds the rear grip takes to come back after the handbrake is released. */
  readonly handbrakeRecoverSeconds: number;
  /** Reverse speed cap (m/s); drive force fades to zero one m/s above it. */
  readonly maxReverseSpeed: number;
  /** Engine braking when coasting in gear, scaled by rpm / redline (wheel brake units). */
  readonly engineBrake: number;
  /** Seconds a car may lie stuck on its side/roof before it is put back on its wheels. */
  readonly flipRecoverSeconds: number;
  readonly maxSteer: number;
  /** Steering limit at high speed (rad), reached at `steerFadeSpeed` m/s. */
  readonly minSteerAtSpeed: number;
  readonly steerFadeSpeed: number;
  /**
   * Lateral grip (g) the steering limit aims for above the fade: past it the front tyres only scrub (understeer), so
   * the lock shrinks with 1/v² to hold this. Absent: the linear fade alone.
   */
  readonly steerGripG?: number | undefined;
  readonly steerRate: number;
  /** Steering rate (rad/s) while the wheels swing back toward centre (or across it): faster, so a car settles. */
  readonly steerReturnRate: number;
  readonly dragCoefficient: number;
  readonly rollingResistance: number;
  readonly downforce: number;
}

export interface VehicleInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  /** Nobody at the wheel: full brakes and handbrake, never engages reverse (the brake pedal alone would). */
  park?: boolean;
  /** Share of the engine's pull a damaged car still has (0..1, default 1). */
  powerScale?: number;
  /** Forward speed (m/s) above which the drive force fades out, as the reverse cap does (a limping car). */
  speedCap?: number | undefined;
  /** The engine is dead: no drive at all, and the revs wind down to nothing (the stall is heard). */
  engineOff?: boolean;
}

export interface VehicleTelemetry {
  readonly speed: number;
  readonly rpm: number;
  readonly gear: number;
  /** Drive pedal as the engine sees it (cut back for a moment during a gear change). */
  readonly throttle: number;
  readonly load: number;
  readonly slip: number;
  readonly grounded: boolean;
  readonly impact: number;
  /**
   * Horizontal speed (m/s) lost or gained in the last step beyond what the car's own forces explain: a crash. Kerbs
   * and landings (vertical) do not count, so only hitting something costs the car condition.
   */
  readonly crashSpeed: number;
  /** Brake pedal actually applied to the wheels (0..1); in reverse this is the throttle input. */
  readonly brake: number;
  readonly reversing: boolean;
  /** Filtered lateral acceleration in g (+ = toward the car's right, i.e. turning right). */
  readonly latG: number;
  /** Filtered longitudinal acceleration in g (+ = speeding up, − = braking). */
  readonly longG: number;
}

/**
 * Tyre skid model tunables (audio squeal, skid marks, smoke). The physics lives in src/engine, which cannot import
 * src/content, so the numbers sit here.
 */
export const SKID_TUNING = {
  /** Lateral g where cornering starts to scrub, and where it is fully sliding (this car grips ~1.2–1.4 g). */
  latStartG: 0.9,
  latFullG: 1.35,
  /**
   * Skid from grip-limited cornering alone: squeal and marks, but below the smoke threshold — a tyre at its limit
   * scrubs, it only smokes once the car actually slides (slip angle) or the wheels lock / spin.
   */
  latSkid: 0.6,
  /** Body slip angle (deg) where a slide starts to show and where it is a full slide. */
  slideStartDeg: 5,
  slideFullDeg: 18,
  /** Speed (m/s) below which slip angles are geometry (tight low-speed turns), not sliding. */
  slideMinSpeed: 8,
  /** Brake pedal above which the (ABS-less) wheels lock and skid, and the speed it needs. */
  lockPedal: 0.7,
  lockMinSpeed: 6,
  /** Skid of locked wheels at full pedal: marks and squeal, but under the smoke threshold (keyboard brakes are
   *  digital, so every hard stop locks). */
  lockSkid: 0.6,
  /** Launch wheelspin: drive pedal and the speed (m/s) under which first gear spins the driven wheels. */
  spinPedal: 0.85,
  spinMaxSpeed: 7,
  /** Skid of a spinning driven wheel at a standstill (fades to 0 at `spinMaxSpeed`). */
  spinSkid: 0.62,
  /** Rear-wheel skid while the handbrake is pulled above this speed (m/s). */
  handbrakeMinSpeed: 3,
  handbrakeSkid: 0.85,
  /** Low-pass rate (1/s) on the measured accelerations. */
  accelFilter: 10,
} as const;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface SkidInputs {
  /** Ground speed (m/s), sideways sliding included; its sign is ignored. */
  speed: number;
  latG: number;
  slipDeg: number;
  brake: number;
  drive: number;
  firstGear: boolean;
  handbrake: boolean;
}

/** Skid intensity 0..1 of one wheel (pure; drives the squeal, skid marks and tyre smoke). */
export function wheelSkid(k: SkidInputs, rear: boolean, driven: boolean): number {
  const T = SKID_TUNING;
  const speed = Math.abs(k.speed);
  // The rear axle of this front-heavy car carries less of the cornering load.
  const lateral = T.latSkid * smoothstep(T.latStartG, T.latFullG, Math.abs(k.latG)) * (rear ? 0.75 : 1);
  const slide = speed > T.slideMinSpeed ? smoothstep(T.slideStartDeg, T.slideFullDeg, k.slipDeg) : 0;
  const lock =
    k.brake > T.lockPedal && speed > T.lockMinSpeed
      ? T.lockSkid * (0.75 + 0.25 * smoothstep(T.lockPedal, 1, k.brake))
      : 0;
  const spin =
    driven && k.firstGear && k.drive > T.spinPedal && speed < T.spinMaxSpeed
      ? T.spinSkid * (1 - speed / T.spinMaxSpeed)
      : 0;
  const hb = rear && k.handbrake && speed > T.handbrakeMinSpeed ? T.handbrakeSkid : 0;
  return Math.min(1, Math.max(lateral, slide, lock, spin, hb));
}

/** Self-righting torque per kg (N·m/kg); strong enough to lift the car past its tipping point. */
const SELF_RIGHT_GAIN = 16;
/** Roll rate (rad/s) above which the self-righting torque stops pushing, so the car does not tumble over. */
const SELF_RIGHT_MAX_RATE = 2.5;
/** Uprightness below which a slow car counts as stuck; wider than the torque band so a car resting on the edge still gets reset. */
const STUCK_UP_Y = 0.5;

/** Normalised engine torque curve: 86 % at idle, 100 % at 40 % of the rev range, ~69 % at the redline. */
export function torqueCurve(rpm: number, idle: number, redline: number): number {
  const t = Math.max(0, Math.min(1, (rpm - idle) / (redline - idle)));
  return Math.max(0.25, 0.86 + 0.7 * t - 0.875 * t * t);
}

/** Rate (1/s) at which a dead engine's revs run down. */
const STALL_RATE = 2.5;

/** Forward speed (m/s) under which the gearbox is forced back to 1st. */
const STANDSTILL_SPEED = 2;

/** Simple automatic gearbox: up above 88 % of redline, down below 35 %. */
export function autoShift(gear: number, rpm: number, redline: number, gearCount: number): number {
  if (rpm > redline * 0.88 && gear < gearCount) return gear + 1;
  if (rpm < redline * 0.35 && gear > 1) return gear - 1;
  return gear;
}

/**
 * Rapier raycast vehicle (ADR-006): 4 suspension rays, engine + auto gearbox, speed-sensitive steering,
 * handbrake drift (rear grip drops), aero drag + downforce, and an anti-flip assist. Forward is −Z.
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  private gear = 1;
  private reversing = false;
  private steer = 0;
  private rpm: number;
  private shiftCooldown = 0;
  private readonly lastVel = { x: 0, y: 0, z: 0 };
  private latG = 0;
  private longG = 0;
  private readonly skids = new Float32Array(4);
  /** Reused every step (no per-step garbage). */
  private readonly skidIn: SkidInputs = {
    speed: 0,
    latG: 0,
    slipDeg: 0,
    brake: 0,
    drive: 0,
    firstGear: true,
    handbrake: false,
  };
  private flipTimer = 0;
  private hbBlend = 0;
  private telemetry: VehicleTelemetry;
  private readonly frontWheels = [0, 1];
  private readonly rearWheels = [2, 3];

  constructor(
    private readonly physics: Physics,
    readonly spec: VehicleSpec,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ) {
    const R = physics.rapier;
    const [hx, hy, hz] = spec.halfExtents;
    const bevel = Math.min(spec.chassisBevel, hx / 2, hy / 2, hz / 2);
    const inertia = {
      x: (spec.mass / 12) * ((2 * hy) ** 2 + (2 * hz) ** 2),
      y: (spec.mass / 12) * ((2 * hx) ** 2 + (2 * hz) ** 2),
      z: (spec.mass / 12) * ((2 * hx) ** 2 + (2 * hy) ** 2) * 1.6,
    };
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setRotation(q)
        .setAdditionalMassProperties(spec.mass, { x: 0, y: spec.centerOfMassY, z: 0 }, inertia, {
          x: 0,
          y: 0,
          z: 0,
          w: 1,
        })
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAngularDamping(0.6)
        .setLinearDamping(0),
    );
    const shell = physics.world.createCollider(
      R.ColliderDesc.roundCuboid(hx - bevel, hy - bevel, hz - bevel, bevel)
        .setTranslation(0, spec.colliderOffsetY, 0)
        .setDensity(0)
        .setFriction(0.4)
        .setRestitution(0.1)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS),
      this.body,
    );
    physics.metal.add(shell.handle);
    this.controller = physics.world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    const halfTrack = spec.trackWidth / 2;
    const halfBase = spec.wheelBase / 2;
    const mounts: Array<[number, number]> = [
      [-halfTrack, -halfBase],
      [halfTrack, -halfBase],
      [-halfTrack, halfBase],
      [halfTrack, halfBase],
    ];
    for (const [wx, wz] of mounts) {
      this.controller.addWheel(
        { x: wx, y: spec.wheelMountY, z: wz },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        spec.suspensionRestLength,
        spec.wheelRadius,
      );
    }
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelSuspensionStiffness(i, spec.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(i, spec.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(i, spec.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionTravel(i, spec.maxSuspensionTravel);
      this.controller.setWheelMaxSuspensionForce(i, spec.mass * 40);
      this.controller.setWheelFrictionSlip(i, spec.frictionSlip);
      this.controller.setWheelSideFrictionStiffness(i, spec.sideFrictionStiffness);
    }
    this.rpm = spec.idleRpm;
    this.telemetry = {
      speed: 0,
      rpm: this.rpm,
      gear: 1,
      throttle: 0,
      load: 0,
      slip: 0,
      grounded: false,
      impact: 0,
      crashSpeed: 0,
      brake: 0,
      reversing: false,
      latG: 0,
      longG: 0,
    };
  }

  get state(): VehicleTelemetry {
    return this.telemetry;
  }

  /** Signed forward speed in m/s (forward = −Z in body space). */
  forwardSpeed(): number {
    const v = this.body.linvel();
    const r = this.body.rotation();
    // Rotate local −Z by the body quaternion.
    const fx = -(2 * (r.x * r.z + r.w * r.y));
    const fy = -(2 * (r.y * r.z - r.w * r.x));
    const fz = -(1 - 2 * (r.x * r.x + r.y * r.y));
    return v.x * fx + v.y * fy + v.z * fz;
  }

  step(dt: number, input: VehicleInput): void {
    const s = this.spec;
    const speed = this.forwardSpeed();
    const absSpeed = Math.abs(speed);

    // Brake pedal reverses once (almost) stopped; throttle cancels reverse. A parked car just holds still.
    const wasReversing = this.reversing;
    if (input.park) this.reversing = false;
    else if (input.brake > 0.1 && speed < 0.8 && input.throttle < 0.1) this.reversing = true;
    if (input.throttle > 0.1 && speed > -0.8) this.reversing = false;
    let drivePedal = input.park ? 0 : this.reversing ? input.brake : input.throttle;
    // A wheel ignores its brake while it has engine force, so the opposite pedal always wins over the drive pedal.
    if (!this.reversing && input.brake > 0.1 && speed > 1) drivePedal = 0;
    if (this.reversing && input.throttle > 0.1 && speed < -1) drivePedal = 0;
    const brakePedal = input.park ? 1 : this.reversing ? input.throttle : input.brake;

    // The smoothed-rpm downshift never fires at a standstill (the free-rev term holds rpm up under throttle), so a car
    // that crashed or reversed would pull away in a high gear: start from 1st whenever reverse begins or the car is
    // (nearly) stopped. 1st gear runs to ~12.9 m/s, so this never cuts in during a normal launch.
    if ((this.reversing && !wasReversing) || (!this.reversing && absSpeed < STANDSTILL_SPEED)) this.gear = 1;

    // Gearbox and rpm from the driven wheel speed.
    const ratio = this.reversing ? s.reverseRatio : (s.gearRatios[this.gear - 1] ?? 1);
    const wheelRpm = (absSpeed / s.wheelRadius) * (60 / (2 * Math.PI));
    const coupledRpm = wheelRpm * ratio * s.finalDrive;
    const freeRev = s.idleRpm + drivePedal * (s.redlineRpm * 0.55 - s.idleRpm);
    const targetRpm = Math.max(
      s.idleRpm,
      absSpeed < 3 ? Math.max(coupledRpm, freeRev * (1 - absSpeed / 3) + coupledRpm) : coupledRpm,
    );
    if (input.engineOff) this.rpm -= this.rpm * Math.min(1, dt * STALL_RATE);
    else this.rpm += (Math.min(s.redlineRpm, targetRpm) - this.rpm) * Math.min(1, dt * 12);
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    if (!this.reversing && this.shiftCooldown === 0) {
      const next = autoShift(this.gear, this.rpm, s.redlineRpm, s.gearRatios.length);
      if (next !== this.gear) {
        this.gear = next;
        this.shiftCooldown = 0.45;
      }
    }

    const torque = s.peakTorqueNm * torqueCurve(this.rpm, s.idleRpm, s.redlineRpm);
    const limiter = this.rpm >= s.redlineRpm * 0.99 ? 0 : 1;
    const shifting = this.shiftCooldown > 0.3 ? 0.35 : 1;
    const reverseFade =
      this.reversing && absSpeed > s.maxReverseSpeed ? Math.max(0, 1 - (absSpeed - s.maxReverseSpeed)) : 1;
    const cap = input.speedCap;
    // Full pull up to half a m/s under the cap, none half a m/s over it: the car settles at the cap.
    const capFade = !this.reversing && cap !== undefined ? Math.min(1, Math.max(0, (cap - absSpeed) * 1 + 0.5)) : 1;
    const power = input.engineOff ? 0 : Math.max(0, Math.min(1, input.powerScale ?? 1));
    const wheelForce =
      ((drivePedal * torque * ratio * s.finalDrive * 0.88) / s.wheelRadius) *
      limiter *
      shifting *
      reverseFade *
      capFade *
      power;
    const driven = s.drive === 'fwd' ? this.frontWheels : s.drive === 'rwd' ? this.rearWheels : [0, 1, 2, 3];
    // Rapier applies engine force along −forward for this axle orientation; negate so + is forward.
    const signed = (this.reversing ? 1 : -1) * wheelForce;
    for (let i = 0; i < 4; i++) this.controller.setWheelEngineForce(i, driven.includes(i) ? signed / driven.length : 0);

    if (input.handbrake) this.hbBlend = 1;
    else this.hbBlend = Math.max(0, this.hbBlend - dt / Math.max(0.01, s.handbrakeRecoverSeconds));
    const engineBraking = !this.reversing && speed > 1 && drivePedal < 0.05;
    const coastBrake = engineBraking
      ? s.engineBrake * Math.min(1, this.rpm / s.redlineRpm)
      : drivePedal < 0.05
        ? 0.02 * s.brakeForce
        : 0;
    const frontShare = 2 * s.brakeBiasFront;
    const rearShare = 2 * (1 - s.brakeBiasFront);
    const rearGrip = 1 - (1 - s.handbrakeGripFactor) * this.hbBlend;
    const rearSide = 1 - (1 - s.handbrakeSideFactor) * this.hbBlend;
    for (let i = 0; i < 4; i++) {
      const rear = i >= 2;
      const hb = (input.handbrake || input.park) && rear ? s.handbrakeForce : 0;
      const service = brakePedal * s.brakeForce * (rear ? rearShare : frontShare);
      this.controller.setWheelBrake(i, service + hb + coastBrake);
      this.controller.setWheelFrictionSlip(i, rear ? s.frictionSlip * rearGrip : s.frictionSlip);
      this.controller.setWheelSideFrictionStiffness(
        i,
        rear ? s.sideFrictionStiffness * rearSide : s.sideFrictionStiffness,
      );
    }

    // Speed-sensitive steering with rate limiting.
    const fade = Math.min(1, absSpeed / s.steerFadeSpeed);
    const fadeLimit = s.maxSteer + (s.minSteerAtSpeed - s.maxSteer) * fade;
    const gripLimit =
      s.steerGripG === undefined || absSpeed < 1
        ? Infinity
        : Math.atan((s.wheelBase * s.steerGripG * 9.81) / (absSpeed * absSpeed));
    const limit = Math.min(fadeLimit, gripLimit);
    const target = -input.steer * limit;
    // Moving toward (or through) centre uses the quicker return rate; winding lock on uses the normal rate.
    const returning = Math.abs(target) < Math.abs(this.steer) || target * this.steer < 0;
    const maxDelta = (returning ? s.steerReturnRate : s.steerRate) * dt;
    this.steer += Math.max(-maxDelta, Math.min(maxDelta, target - this.steer));
    for (const i of this.frontWheels) this.controller.setWheelSteering(i, this.steer);

    // Aero drag, rolling resistance and downforce. Rapier user forces persist, so reset them every step.
    this.body.resetForces(true);
    const v = this.body.linvel();
    const vLen = Math.hypot(v.x, v.y, v.z);
    if (vLen > 0.01) {
      const drag = s.dragCoefficient * vLen * vLen + s.rollingResistance * s.mass * 9.81 * Math.min(1, vLen);
      this.body.addForce({ x: (-v.x / vLen) * drag, y: (-v.y / vLen) * drag, z: (-v.z / vLen) * drag }, true);
    }
    this.body.addForce({ x: 0, y: -s.downforce * vLen * vLen, z: 0 }, true);

    this.controller.updateVehicle(dt, undefined, WHEEL_QUERY);
    this.antiFlip(dt);

    let grounded = 0;
    for (let i = 0; i < 4; i++) if (this.controller.wheelIsInContact(i)) grounded++;
    const nv = this.body.linvel();
    const dv = Math.hypot(nv.x - this.lastVel.x, nv.y - this.lastVel.y, nv.z - this.lastVel.z);
    const expected = (Math.abs(wheelForce) / s.mass + 12) * dt;
    const impact = Math.max(0, Math.min(1, (dv - expected * 2) / 8));
    const crashSpeed = Math.max(0, Math.hypot(nv.x - this.lastVel.x, nv.z - this.lastVel.z) - expected * 2);

    // Body-frame accelerations and slip angle for the skid model and the visual body lean.
    const r = this.body.rotation();
    const rx = 1 - 2 * (r.y * r.y + r.z * r.z);
    const ry = 2 * (r.x * r.y + r.w * r.z);
    const rz = 2 * (r.x * r.z - r.w * r.y);
    const fx = -(2 * (r.x * r.z + r.w * r.y));
    const fy = -(2 * (r.y * r.z - r.w * r.x));
    const fz = -(1 - 2 * (r.x * r.x + r.y * r.y));
    const inv = 1 / (9.81 * Math.max(1e-4, dt));
    const ax = (nv.x - this.lastVel.x) * inv;
    const ay = (nv.y - this.lastVel.y) * inv;
    const az = (nv.z - this.lastVel.z) * inv;
    const blend = impact > 0.05 ? 0 : Math.min(1, dt * SKID_TUNING.accelFilter);
    this.latG += (ax * rx + ay * ry + az * rz - this.latG) * blend;
    this.longG += (ax * fx + ay * fy + az * fz - this.longG) * blend;
    this.lastVel.x = nv.x;
    this.lastVel.y = nv.y;
    this.lastVel.z = nv.z;
    const lateralSpeed = nv.x * rx + nv.y * ry + nv.z * rz;
    const slipDeg = (Math.atan2(Math.abs(lateralSpeed), Math.max(0.5, absSpeed)) * 180) / Math.PI;
    const skidIn = this.skidIn;
    // Ground speed, not forward speed: a car sliding sideways (spinning out) is still skidding.
    skidIn.speed = Math.hypot(speed, lateralSpeed);
    skidIn.latG = this.latG;
    skidIn.slipDeg = slipDeg;
    skidIn.brake = brakePedal;
    skidIn.drive = drivePedal;
    skidIn.firstGear = !this.reversing && this.gear === 1;
    skidIn.handbrake = input.handbrake && !input.park;
    let slip = 0;
    for (let i = 0; i < 4; i++) {
      const rear = i >= 2;
      const isDriven = s.drive === 'awd' || (s.drive === 'fwd' ? !rear : rear);
      const k = this.controller.wheelIsInContact(i) && !input.park ? wheelSkid(skidIn, rear, isDriven) : 0;
      this.skids[i] = k;
      slip = Math.max(slip, k);
    }
    this.telemetry = {
      speed,
      rpm: this.rpm,
      gear: this.reversing ? -1 : this.gear,
      // Effective throttle: the torque cut of a gear change shows up in the engine note as a short dip.
      throttle: drivePedal * shifting,
      load: Math.min(1, wheelForce / ((s.peakTorqueNm * (s.gearRatios[0] ?? 1) * s.finalDrive) / s.wheelRadius)),
      slip,
      grounded: grounded >= 2,
      impact,
      crashSpeed,
      brake: brakePedal,
      reversing: this.reversing,
      latG: this.latG,
      longG: this.longG,
    };
  }

  /** Skid intensity 0..1 of wheel `i` (FL, FR, RL, RR) from the last step; 0 while airborne. */
  wheelSkid(i: number): number {
    return this.skids[i] ?? 0;
  }

  /** Rights the car when it lies on its side, nose or roof, and teleports it upright if it stays stuck. */
  private antiFlip(dt: number): void {
    const r = this.body.rotation();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    const v = this.body.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    if (upY < 0.3 && speed < 3) {
      let ax: number;
      let ay: number;
      let az: number;
      if (upY < -0.5) {
        // On the roof the up axis is nearly vertical, so roll about the body forward axis instead.
        const rightY = 2 * (r.x * r.y + r.w * r.z);
        const sign = rightY >= 0 ? 1 : -1;
        ax = -2 * (r.x * r.z + r.w * r.y) * sign;
        ay = -2 * (r.y * r.z - r.w * r.x) * sign;
        az = -(1 - 2 * (r.x * r.x + r.y * r.y)) * sign;
      } else {
        // Axis that turns the body up vector toward world up: up × Y.
        const upX = 2 * (r.x * r.y - r.w * r.z);
        const upZ = 2 * (r.y * r.z + r.w * r.x);
        const len = Math.hypot(upX, upZ) || 1;
        ax = -upZ / len;
        ay = 0;
        az = upX / len;
      }
      const w = this.body.angvel();
      if (w.x * ax + w.y * ay + w.z * az < SELF_RIGHT_MAX_RATE) {
        const k = this.spec.mass * SELF_RIGHT_GAIN * dt;
        this.body.applyTorqueImpulse({ x: ax * k, y: ay * k, z: az * k }, true);
      }
    }
    if (upY < STUCK_UP_Y && speed < 1.5) {
      this.flipTimer += dt;
      if (this.flipTimer >= this.spec.flipRecoverSeconds) {
        const p = this.body.translation();
        this.place(p.x, p.y + 1, p.z, this.headingYaw(r));
      }
    } else {
      this.flipTimer = 0;
    }
  }

  /** Yaw of the body forward axis; falls back to the up axis when the nose points at the sky or ground. */
  private headingYaw(r: RAPIER.Rotation): number {
    const fx = -2 * (r.x * r.z + r.w * r.y);
    const fz = -(1 - 2 * (r.x * r.x + r.y * r.y));
    if (Math.hypot(fx, fz) > 0.3) return Math.atan2(-fx, -fz);
    const upX = 2 * (r.x * r.y - r.w * r.z);
    const upZ = 2 * (r.y * r.z + r.w * r.x);
    return Math.atan2(upX, upZ);
  }

  /** Puts the car back on its wheels at a position (used by the reset key and respawn). */
  place(x: number, y: number, z: number, yaw: number): void {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.gear = 1;
    this.reversing = false;
    this.flipTimer = 0;
    this.hbBlend = 0;
    this.lastVel.x = 0;
    this.lastVel.y = 0;
    this.lastVel.z = 0;
    this.latG = 0;
    this.longG = 0;
    this.skids.fill(0);
    // The telemetry is read before the next step (body lean, squeal), so it must not keep the old slide.
    this.telemetry = {
      ...this.telemetry,
      speed: 0,
      gear: 1,
      slip: 0,
      impact: 0,
      crashSpeed: 0,
      latG: 0,
      longG: 0,
      reversing: false,
    };
  }

  wheelState(i: number): { steering: number; rotation: number; suspension: number } {
    return {
      steering: this.controller.wheelSteering(i) ?? 0,
      rotation: this.controller.wheelRotation(i) ?? 0,
      suspension: this.controller.wheelSuspensionLength(i) ?? this.spec.suspensionRestLength,
    };
  }

  /** Allocation-free `wheelState`: writes into `out` (for per-frame rendering). */
  wheelStateInto(i: number, out: { steering: number; rotation: number; suspension: number }): void {
    out.steering = this.controller.wheelSteering(i) ?? 0;
    out.rotation = this.controller.wheelRotation(i) ?? 0;
    out.suspension = this.controller.wheelSuspensionLength(i) ?? this.spec.suspensionRestLength;
  }

  dispose(): void {
    this.physics.world.removeVehicleController(this.controller);
    for (let k = 0; k < this.body.numColliders(); k++) this.physics.metal.delete(this.body.collider(k).handle);
    this.physics.world.removeRigidBody(this.body);
  }
}
