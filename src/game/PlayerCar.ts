import { Quaternion, Vector3, type Scene } from 'three/webgpu';
import { disposeObject } from '../engine/render/disposeObject';
import type { Physics } from '../engine/physics/Physics';
import { Vehicle, type VehicleInput } from '../engine/physics/Vehicle';
import type { VehicleClass } from '../content/vehicles';
import { VEHICLE_DAMAGE } from '../content/vehicleDamage';
import { VEHICLE_FX } from '../content/vehicleFx';
import {
  createVehicleMesh,
  randomPlate,
  type VehicleLightState,
  type VehicleVisual,
} from './factories/createVehicleMesh';
import { MOD_KINDS, STOCK_MODS, type CarMods } from '../content/workshop';
import { TyreFx } from './fx/TyreFx';
import {
  CrashMeter,
  DEAD_STAGE,
  conditionStage,
  drivePenalty,
  patched,
  savedCondition,
  stageTuning,
  type ConditionStage,
  type DrivePenalty,
} from './vehicles/carCondition';

type Livery = VehicleClass['liveries'][number];

/** Steering input above which an automatic turn signal starts counting. */
const SIGNAL_STEER = 0.35;
/** Turn signals only run below this speed (m/s): they are for turning, not lane-keeping at speed. */
const SIGNAL_MAX_SPEED = 9;
/** Seconds the steering must be held before the signal starts. */
const SIGNAL_HOLD = 0.25;
const SIGNAL_HZ = 1.5;
const BRAKE_LIGHT_PEDAL = 0.1;
const BRAKE_LIGHT_SPEED = 0.5;
/** Longest frame delta the signal clock accepts (a stalled tab must not skip blinks). */
const MAX_RENDER_DT = 0.1;

const DEG = Math.PI / 180;
/** Steering-wheel turn per radian of front-wheel steer: full road-wheel lock (about 0.58 rad) reaches the wheel stop. */
const STEERING_RATIO = 4.5;
/** Furthest the steering wheel turns from centre (rad): about 0.4 turns each way. */
const STEERING_WHEEL_LOCK = 2.6;
/** Longest integration step (s) of the body-lean spring. */
const LEAN_SUBSTEP = 1 / 60;
/** Skid intensity below which a wheel needs no effect work at all (marks and smoke both start above it). */
const FX_MIN_SKID = Math.min(VEHICLE_FX.skid.markThreshold, VEHICLE_FX.smoke.threshold);
/** Pedals of a held car: as parked, so it cannot creep off a bay. */
const HELD: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, park: true };
/** Hazard lamps blink a little slower than the turn signals, so a broken-down car reads differently. */
const HAZARD_HZ = 1.2;

/** One shared tyre-effects pool per scene; the game ages it once per frame with `PlayerCar.updateFx`. */
const fxPools = new WeakMap<Scene, TyreFx>();
let nextTrackBase = 0;

/** The player's vehicle: Rapier body + visual, interpolated between fixed steps. */
export class PlayerCar {
  /** Ages the skid marks and smoke of every player car in `scene` (call once per rendered frame). */
  static updateFx(scene: Scene, dt: number): void {
    fxPools.get(scene)?.update(dt);
  }

  readonly vehicle: Vehicle;
  private visualNow: VehicleVisual;
  private liveryNow: Livery;
  /** Workshop extras; the plate is fixed at the first build so a respray or a rebuild keeps it. */
  private modsNow: CarMods = { ...STOCK_MODS, plate: randomPlate() };
  /** 100 (new) to 0 (engine dead): backlog G09, numbers in `content/vehicleDamage.ts`. */
  private conditionNow = 100;
  /** The once-per-car roadside patch was used (a workshop repair gives it back). */
  private patchUsed = false;
  private readonly crashMeter = new CrashMeter();
  /** Condition lost in crashes since the game last asked (driver injury). */
  private crashLossPending = 0;
  private readonly penalty: DrivePenalty = { power: 1, speedCap: undefined, engineOff: false };
  private readonly driveIn: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Horizontal speed (m/s) at the end of the last step: what a crash in the next one can take away at most. */
  private speedBefore = 0;
  private sputterLeft = 0;
  private sputterGap = 1;
  private smokeDebt = 0;
  private hazardClock = 0;
  private readonly tmp = new Vector3();
  private readonly prevPos = new Vector3();
  private readonly prevQuat = new Quaternion();
  private readonly curPos = new Vector3();
  private readonly curQuat = new Quaternion();
  readonly renderPos = new Vector3();
  readonly renderQuat = new Quaternion();
  private readonly lastInput: Required<Pick<VehicleInput, 'throttle' | 'brake' | 'steer' | 'handbrake' | 'park'>> = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    park: false,
  };
  /** Who holds the car in place (the workshop, a race's 3-2-1); each releases only its own hold. */
  readonly holds = new Set<'workshop' | 'race'>();
  /** Held in place: brakes on, pedals ignored, whoever is at the wheel. */
  get held(): boolean {
    return this.holds.size > 0;
  }
  /** Dipped headlights on (set by the game, e.g. at dusk); parked cars keep them as they were left. */
  headlights = false;
  private readonly lights: VehicleLightState = { brake: false, reverse: false, left: false, right: false, head: false };
  private readonly wheelOut = { steering: 0, rotation: 0, suspension: 0 };
  private signalHeld = 0;
  private signalClock = 0;
  /** −1 / 0 / +1: the side the running signal was started for (a change of side restarts it). */
  private signalSide = 0;
  private lastRenderMs = 0;
  private readonly fx: TyreFx;
  /** First of this car's four skid-mark track ids. */
  private readonly trackBase: number;
  /** Visual body lean (rad) and its rate, sprung toward the measured accelerations. */
  private roll = 0;
  private rollRate = 0;
  private pitch = 0;
  private pitchRate = 0;

  constructor(
    physics: Physics,
    readonly cls: VehicleClass,
    liveryIndex: number,
    scene: Scene,
    x: number,
    y: number,
    z: number,
    yaw: number,
    livery?: Livery,
  ) {
    this.vehicle = new Vehicle(physics, cls.spec, x, y, z, yaw);
    this.liveryNow = livery ?? cls.liveries[liveryIndex % cls.liveries.length] ?? (cls.liveries[0] as Livery);
    this.visualNow = createVehicleMesh(cls, this.liveryNow, this.modsNow);
    scene.add(this.visualNow.root);
    let fx = fxPools.get(scene);
    if (!fx) {
      fx = new TyreFx(scene);
      fxPools.set(scene, fx);
    }
    this.fx = fx;
    this.trackBase = nextTrackBase;
    nextTrackBase += 4;
    this.capture();
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
  }

  private capture(): void {
    const t = this.vehicle.body.translation();
    const r = this.vehicle.body.rotation();
    this.curPos.set(t.x, t.y, t.z);
    this.curQuat.set(r.x, r.y, r.z, r.w);
  }

  /** Ground speed (m/s, either direction). */
  get speed(): number {
    return Math.abs(this.vehicle.state.speed);
  }

  /** Standing still for feature purposes (a workshop bay, a gate): under 0.5 m/s. */
  get stopped(): boolean {
    return this.speed < 0.5;
  }

  get visual(): VehicleVisual {
    return this.visualNow;
  }

  /** 0 (dead) – 100 (new). */
  get condition(): number {
    return this.conditionNow;
  }

  get stage(): ConditionStage {
    return conditionStage(this.conditionNow);
  }

  /** The roadside patch would help now: not used on this car yet, and the car is below the patch level. */
  get canPatch(): boolean {
    return !this.patchUsed && this.conditionNow < VEHICLE_DAMAGE.patch.to;
  }

  /** The once-per-car roadside patch; false (nothing done) when it cannot help. */
  patch(): boolean {
    if (!this.canPatch) return false;
    this.patchUsed = true;
    this.conditionNow = patched(this.conditionNow);
    return true;
  }

  /** Workshop repair: as new, and the roadside patch is available again. */
  repair(): void {
    this.conditionNow = 100;
    this.patchUsed = false;
    this.crashMeter.reset();
  }

  /** Sets the condition from a save or a carjack (untrusted: anything but a finite number is ignored, then clamped). */
  restoreCondition(value: unknown, patchUsed = false): boolean {
    const c = savedCondition(value);
    if (c === null) return false;
    this.conditionNow = c;
    this.patchUsed = patchUsed === true;
    return true;
  }

  get patchSpent(): boolean {
    return this.patchUsed;
  }

  /** Condition lost in crashes since the last call (the game hurts the driver from it). */
  takeCrashLoss(): number {
    const loss = this.crashLossPending;
    this.crashLossPending = 0;
    return loss;
  }

  get liveryId(): string {
    return this.liveryNow.id;
  }

  /** Repaints the car with one of its class's liveries (rebuilds the body; lamps and lean carry on). */
  setLivery(id: string): boolean {
    const next = this.cls.liveries.find((l) => l.id === id);
    if (!next) return false;
    if (next.id === this.liveryNow.id) return true;
    this.rebuild(next, this.modsNow);
    return true;
  }

  get mods(): CarMods {
    return this.modsNow;
  }

  /** Fits workshop extras (rebuilds the body like a respray); an unchosen plate keeps the car's own. */
  setMods(mods: CarMods): void {
    const next = { ...mods, plate: mods.plate ?? this.modsNow.plate };
    if (MOD_KINDS.every((k) => next[k] === this.modsNow[k])) return;
    this.rebuild(this.liveryNow, next);
  }

  private rebuild(livery: Livery, mods: CarMods): void {
    const old = this.visualNow;
    const parent = old.root.parent;
    const visual = createVehicleMesh(this.cls, livery, mods);
    visual.root.position.copy(old.root.position);
    visual.root.quaternion.copy(old.root.quaternion);
    visual.root.visible = old.root.visible;
    visual.body.rotation.copy(old.body.rotation);
    parent?.remove(old.root);
    disposeObject(old.root, { materials: false });
    old.dispose();
    parent?.add(visual.root);
    this.visualNow = visual;
    this.liveryNow = livery;
    this.modsNow = mods;
  }

  /** The ground point just ahead of the front bumper (where the bonnet opens), from the last render. */
  noseInto(out: { x: number; z: number }): void {
    this.tmp
      .set(0, 0, -this.cls.body.length / 2 - 0.4)
      .applyQuaternion(this.renderQuat)
      .add(this.renderPos);
    out.x = this.tmp.x;
    out.z = this.tmp.z;
  }

  step(dt: number, given: VehicleInput): void {
    const input = this.held ? HELD : given;
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
    this.lastInput.throttle = input.throttle;
    this.lastInput.brake = input.brake;
    this.lastInput.steer = input.steer;
    this.lastInput.handbrake = input.handbrake;
    this.lastInput.park = input.park === true;
    const pen = drivePenalty(this.conditionNow, this.cls.topSpeedKmh, this.penalty);
    let power = pen.power;
    if (stageTuning(this.stage)?.sputter && !input.park) power *= this.sputter(dt);
    const d = this.driveIn;
    d.throttle = input.throttle;
    d.brake = input.brake;
    d.steer = input.steer;
    d.handbrake = input.handbrake;
    d.park = input.park === true;
    d.powerScale = power;
    d.speedCap = pen.speedCap;
    d.engineOff = pen.engineOff;
    this.vehicle.step(dt, d);
    const loss = this.crashMeter.step(
      dt,
      this.vehicle.state.crashSpeed * 3.6,
      this.cls.spec.mass,
      this.speedBefore * 3.6,
    );
    const v = this.vehicle.body.linvel();
    this.speedBefore = Math.hypot(v.x, v.z);
    if (loss > 0) {
      const before = this.conditionNow;
      this.conditionNow = Math.max(0, before - loss);
      this.crashLossPending += before - this.conditionNow;
    }
  }

  /** Power share this step of a sputtering engine: now and then it cuts out for a moment (heard in the engine note). */
  private sputter(dt: number): number {
    const s = VEHICLE_DAMAGE.sputter;
    this.sputterGap -= dt;
    if (this.sputterGap <= 0) {
      this.sputterLeft = s.seconds;
      this.sputterGap = s.minGap + Math.random() * (s.maxGap - s.minGap);
    }
    if (this.sputterLeft <= 0) return 1;
    this.sputterLeft -= dt;
    return s.power;
  }

  /** Call after the physics step so the next render can interpolate. */
  afterPhysics(): void {
    this.capture();
  }

  place(x: number, y: number, z: number, yaw: number): void {
    this.vehicle.place(x, y, z, yaw);
    this.speedBefore = 0;
    this.crashMeter.reset();
    this.lastInput.throttle = 0;
    this.lastInput.brake = 0;
    this.lastInput.steer = 0;
    this.lastInput.handbrake = false;
    this.lastInput.park = false;
    this.signalHeld = 0;
    this.signalClock = 0;
    this.signalSide = 0;
    this.roll = 0;
    this.rollRate = 0;
    this.pitch = 0;
    this.pitchRate = 0;
    for (let i = 0; i < 4; i++) this.fx.breakTrack(this.trackBase + i);
    this.capture();
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
  }

  /** Removes the car from the world (body, controller and meshes). */
  dispose(scene: Scene): void {
    scene.remove(this.visual.root);
    for (let i = 0; i < 4; i++) this.fx.releaseTrack(this.trackBase + i);
    disposeObject(this.visual.root, { materials: false });
    this.visual.dispose();
    this.vehicle.dispose();
  }

  /**
   * `dt` (s) drives the turn signals, the body lean and the tyre effects; when omitted it is derived from the wall
   * clock between renders.
   */
  render(alpha: number, braking: boolean, dt?: number): void {
    const now = performance.now();
    const frame = dt ?? Math.min(MAX_RENDER_DT, Math.max(0, (now - this.lastRenderMs) / 1000));
    this.lastRenderMs = now;
    this.renderPos.lerpVectors(this.prevPos, this.curPos, alpha);
    this.renderQuat.slerpQuaternions(this.prevQuat, this.curQuat, alpha);
    this.visual.root.position.copy(this.renderPos);
    this.visual.root.quaternion.copy(this.renderQuat);
    const s = this.cls.spec;
    const ws = this.wheelOut;
    const wheels = this.visual.wheels;
    let frontSteer = 0;
    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i] as (typeof wheels)[number];
      this.vehicle.wheelStateInto(i, ws);
      if (i < 2) frontSteer += ws.steering * 0.5;
      w.pivot.rotation.y = ws.steering;
      w.pivot.position.y = s.wheelMountY - ws.suspension;
      w.spin.rotation.x = ws.rotation;
    }
    this.visual.steeringWheel.rotation.z = clampAbs(frontSteer * STEERING_RATIO, STEERING_WHEEL_LOCK);
    this.updateLean(frame);
    this.updateTyres(frame);
    this.updateSmoke(frame);
    this.updateLights(braking, frame);
  }

  /** Engine smoke from under the bonnet once the car is worn: light wisps, then dark smoke (one shared pool). */
  private updateSmoke(dt: number): void {
    const stage = this.stage;
    const t = stage === DEAD_STAGE ? VEHICLE_DAMAGE.stages[VEHICLE_DAMAGE.stages.length - 1] : stageTuning(stage);
    if (!t || t.smokeRate <= 0 || !this.visualNow.root.visible) {
      this.smokeDebt = 0;
      return;
    }
    this.smokeDebt += t.smokeRate * dt;
    if (this.smokeDebt < 1) return;
    const b = this.cls.body;
    const s = this.cls.spec;
    const ground = s.wheelMountY - s.suspensionRestLength * 0.78 - s.wheelRadius;
    const v = this.vehicle.body.linvel();
    while (this.smokeDebt >= 1) {
      this.smokeDebt -= 1;
      this.tmp
        .set((Math.random() - 0.5) * 0.4, ground + b.height * 0.62, -b.length / 2 + 0.8)
        .applyQuaternion(this.renderQuat)
        .add(this.renderPos);
      this.fx.puff(this.tmp.x, this.tmp.y, this.tmp.z, v.x, v.z, t.smokeShade);
    }
  }

  /**
   * Leans the body mesh (not the physics) with the measured accelerations: rolls outward in a turn, dives under
   * braking and squats under power, on a damped spring so it settles with a little overshoot.
   */
  private updateLean(dt: number): void {
    const b = VEHICLE_FX.body;
    const tel = this.vehicle.state;
    const grounded = tel.grounded;
    // Turning right (+latG) throws the body to the left: a +Z rotation raises the right side.
    const rollTarget = grounded ? clampAbs(tel.latG * b.rollPerG, b.maxRollDeg) * DEG : 0;
    // Braking (−longG) dips the nose (at −Z): a −X rotation lowers it.
    const pitchTarget = grounded ? clampAbs(tel.longG * b.pitchPerG, b.maxPitchDeg) * DEG : 0;
    const c = 2 * b.damping * Math.sqrt(b.stiffness);
    // Semi-implicit Euler is only stable while stiffness·h² + 2·c·h < 4, so long frames are split into substeps.
    const n = Math.max(1, Math.ceil(dt / LEAN_SUBSTEP));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.rollRate += (b.stiffness * (rollTarget - this.roll) - c * this.rollRate) * h;
      this.roll += this.rollRate * h;
      this.pitchRate += (b.stiffness * (pitchTarget - this.pitch) - c * this.pitchRate) * h;
      this.pitch += this.pitchRate * h;
    }
    this.visual.body.rotation.set(this.pitch, 0, this.roll);
  }

  /** Feeds every wheel's skid to the shared marks/smoke pool (contact points are only read for sliding wheels). */
  private updateTyres(dt: number): void {
    let vx = 0;
    let vz = 0;
    let velocityRead = false;
    for (let i = 0; i < 4; i++) {
      const skid = this.lastInput.park ? 0 : this.vehicle.wheelSkid(i);
      const track = this.trackBase + i;
      if (skid < FX_MIN_SKID) {
        this.fx.breakTrack(track);
        continue;
      }
      const p = this.vehicle.controller.wheelContactPoint(i);
      if (!p) {
        this.fx.breakTrack(track);
        continue;
      }
      if (!velocityRead) {
        const v = this.vehicle.body.linvel();
        vx = v.x;
        vz = v.z;
        velocityRead = true;
      }
      this.fx.wheel(track, p.x, p.y, p.z, skid, vx, vz, dt);
    }
  }

  private updateLights(braking: boolean, frame: number): void {
    const tel = this.vehicle.state;
    const speed = Math.abs(tel.speed);
    const steer = this.lastInput.steer;
    const side = Math.abs(steer) > SIGNAL_STEER && speed < SIGNAL_MAX_SPEED ? Math.sign(steer) : 0;
    if (side !== this.signalSide) {
      this.signalSide = side;
      this.signalHeld = 0;
      this.signalClock = 0;
    }
    if (side !== 0) {
      this.signalHeld += frame;
      if (this.signalHeld >= SIGNAL_HOLD) this.signalClock += frame;
    }
    const blinkOn = this.signalHeld >= SIGNAL_HOLD && Math.floor(this.signalClock * SIGNAL_HZ * 2) % 2 === 0;
    const l = this.lights;
    // A parked (driverless) car shows no lamps: its park brake is not a brake pedal, and nothing may stay stuck on.
    const driven = !this.lastInput.park;
    l.brake = driven && (braking || (tel.brake > BRAKE_LIGHT_PEDAL && speed > BRAKE_LIGHT_SPEED));
    l.reverse = driven && tel.reversing;
    l.left = driven && blinkOn && steer < 0;
    l.right = driven && blinkOn && steer > 0;
    const stage = this.stage;
    if (stage === DEAD_STAGE || stageTuning(stage)?.hazards) {
      // A car limping or dead at the roadside shows its hazards, driven or not.
      this.hazardClock += frame;
      l.left = l.right = Math.floor(this.hazardClock * HAZARD_HZ * 2) % 2 === 0;
    } else {
      this.hazardClock = 0;
    }
    l.head = this.headlights;
    this.visual.setLights(l);
  }
}

function clampAbs(v: number, max: number): number {
  return v > max ? max : v < -max ? -max : v;
}
