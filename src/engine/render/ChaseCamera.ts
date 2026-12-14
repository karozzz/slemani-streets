import { Euler, MathUtils, Quaternion, Vector3, type PerspectiveCamera } from 'three/webgpu';

export type ChaseMode = 'chase' | 'far' | 'bonnet';
export const CHASE_MODES: readonly ChaseMode[] = ['chase', 'far', 'bonnet'];

/** Ray test used to keep the camera out of walls: returns hit distance along dir or null. */
export type CameraRayCast = (from: Vector3, dir: Vector3, maxDist: number) => number | null;

/** Shake (0-1) from a one-frame speed change (m/s): nothing inside the deadband, full at deadband + range. */
export function impactTrauma(drop: number, deadband: number, range: number): number {
  return drop > deadband ? Math.min(1, (drop - deadband) / range) : 0;
}

const OFFSETS: Record<ChaseMode, { back: number; up: number; look: number; lag: number }> = {
  chase: { back: 6.2, up: 2.1, look: 1.1, lag: 6 },
  far: { back: 10.5, up: 3.6, look: 1.3, lag: 4.5 },
  bonnet: { back: 0, up: 0.72, look: 0, lag: 30 },
};

/**
 * Behaviour tunables. The camera lives in src/engine, which cannot import src/content, so the
 * numbers sit here instead of in a content file.
 */
export const CAMERA_TUNING = {
  /** Reverse speed (m/s) that must be exceeded before the chase view may swing to the rear. */
  reverseFlipSpeed: 6,
  /** Seconds above `reverseFlipSpeed` before the view swings to the rear. */
  reverseFlipHold: 1.5,
  /** Backward speed (m/s) below which the car counts as no longer reversing. */
  forwardResumeSpeed: 1,
  /** Seconds below `forwardResumeSpeed` before the view swings back behind the car. */
  forwardResumeHold: 0.5,
  /** Angular speed (rad/s) of the half-turn around the car; the camera stays at full orbit radius. */
  flipRate: Math.PI / 0.8,
  /** Position follow rate (1/s) while the camera is not flipping. */
  followRate: 12,
  /** Trauma lost per second after a hit. */
  traumaDecay: 1.6,
  /** Forward-speed change (m/s) in one update that is ignored as normal driving. */
  impactDeadband: 3,
  /** Forward-speed change (m/s) above the deadband that maxes out the trauma. */
  impactRange: 12,
  /** Largest camera shake offset (m) at full trauma. */
  shakeOffset: 0.35,
  /** Largest camera roll (degrees) at full trauma. */
  shakeRollDeg: 2.5,
  /** Extra field of view (degrees) at full trauma. */
  shakeFovPunch: 5,
  /** Shake oscillator frequencies (rad/s): two out-of-phase sines per axis. */
  shakeFreqX: 41,
  shakeFreqY: 53,
  shakeFreqRoll: 37,
  /**
   * In-car view ('bonnet' mode): the driver's eye in car space (x right, y up, z back), metres. A little inboard of the
   * seat centre and a head's length ahead of the headrest, so the roof lining stays beyond the camera's near plane
   * (0.3 m) even with the body lean and the view at its widest.
   */
  bonnetEye: { x: -0.34, y: 0.6, z: 0 },
  /**
   * Widest the bonnet view may get over the base FOV (deg), speed widening and crash punch together: wider would
   * bring the near plane into the roof lining.
   */
  bonnetMaxFovGain: 6,
  /** Largest crash shake offset (m) of the bonnet eye, in car space: more would push the eye into the roof lining. */
  bonnetShakeOffset: 0.03,
  /** Bonnet pitch follow rate (1/s). */
  bonnetPitchRate: 8,
  /** Share of the chassis roll the bonnet view inherits. */
  bonnetRollShare: 0.3,
  /** Share of the slide angle (travel direction vs. nose) the chase view turns toward the travel direction. */
  slideFollowShare: 0.45,
  /** Ground speed (m/s) below which the slide angle is ignored (parking, three-point turns). */
  slideMinSpeed: 5,
  /** Largest slide angle (degrees) the view follows; beyond it the car is spinning and the view holds. */
  slideMaxDeg: 55,
  /** Low-pass rate (1/s) on the measured slide angle. */
  slideFilter: 6,
  /** Car movement per update (m/s) above which the step counts as a teleport, not travel. */
  teleportSpeed: 90,
  /**
   * Wall-clock seconds without an update after which the previous frame's speed and position are stale (the player
   * flew, paused or stalled meanwhile), so the next update cannot read the difference as a crash or a slide.
   */
  staleGapSeconds: 0.25,
  /**
   * Look-ahead (m past the car the chase view aims at): `lookAheadBase` at rest, plus `lookAheadPerSpeed` per m/s up to
   * `lookAheadMax`, so at speed the view lifts toward the road far ahead.
   */
  lookAheadBase: 4,
  lookAheadPerSpeed: 0.3,
  lookAheadMax: 12,
  /**
   * Share of the gap between the lagging camera yaw and the car's heading the chase view aims into (0 = straight past
   * the car along the camera yaw): when steering it looks a little into the corner instead of out of it.
   */
  cornerLookShare: 0.5,
} as const;

/**
 * Third-person chase camera: follows the vehicle heading with lag, widens FOV with speed,
 * swings to a rear view only after a sustained reverse, pulls in when a wall is between camera
 * and car, and shakes after hard impacts.
 */
export class ChaseCamera {
  mode: ChaseMode = 'chase';
  /**
   * Size of the car followed against the sedan (body length / 4.55 m): the chase and far views sit back and up by
   * this much, so a minibus is not filmed from inside its own tail.
   */
  bodyScale = 1;
  /** Held look-behind (set each step by the game): flips the view at once, not after a sustained reverse. */
  lookBehind = false;
  private readonly pos = new Vector3();
  private yaw = 0;
  /** Yaw the chase view aims along: the camera yaw turned part way toward the car's heading. */
  private lookYaw = 0;
  private initialized = false;
  private snap = true;
  private reverseTimer = 0;
  private forwardTimer = 0;
  private rearView = false;
  private flipAngle = 0;
  private trauma = 0;
  private clock = 0;
  private lastSpeed = 0;
  /** Wall-clock time (ms) of the previous update. */
  private lastUpdateAt = Number.NEGATIVE_INFINITY;
  private hasLastSpeed = false;
  private fovCurrent = 0;
  /** FOV this camera last left on the shared camera; any other value means another view changed it. */
  private fovWritten = Number.NaN;
  private bonnetPitch = 0;
  /** Filtered angle (rad) between the car's travel direction and its nose; + = sliding to the left of the nose. */
  private slide = 0;
  private readonly lastCarPos = new Vector3();
  private hasLastCarPos = false;
  private readonly tmp = new Vector3();
  private readonly target = new Vector3();
  private readonly dir = new Vector3();
  private readonly right = new Vector3();
  private readonly toCam = new Vector3();
  private readonly eye = new Vector3();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly baseFov = 62,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Snap to the car on the next update (after a teleport) instead of swinging across the city. */
  reset(): void {
    this.initialized = false;
    this.snap = true;
    this.hasLastSpeed = false;
    this.reverseTimer = 0;
    this.forwardTimer = 0;
    this.rearView = false;
    this.flipAngle = 0;
    this.trauma = 0;
    this.slide = 0;
    this.hasLastCarPos = false;
  }

  /**
   * Getting in: start from wherever the camera is now (the on-foot view) and swing round behind the car at the usual
   * follow rates, instead of cutting to it.
   */
  blendIn(): void {
    this.reset();
    if (this.mode === 'bonnet') return;
    this.pos.copy(this.camera.position);
    this.camera.getWorldDirection(this.dir);
    this.yaw = Math.atan2(-this.dir.x, -this.dir.z);
    this.initialized = true;
    this.snap = false;
  }

  cycle(): void {
    this.mode = CHASE_MODES[(CHASE_MODES.indexOf(this.mode) + 1) % CHASE_MODES.length] ?? 'chase';
    this.initialized = false;
  }

  /** Multiplies every shake (comfort: 0 = off, partial under reduced motion). */
  shakeScale = 1;

  /** Adds camera shake (0-1); several calls stack up to full strength. */
  shake(strength: number): void {
    this.trauma = MathUtils.clamp(this.trauma + strength * this.shakeScale, 0, 1);
  }

  update(dt: number, carPos: Vector3, carQuat: Quaternion, speed: number, rayCast: CameraRayCast): void {
    const T = CAMERA_TUNING;
    const o = OFFSETS[this.mode];
    this.clock += dt;

    // Nobody called update() for a while (fly mode, pause, a long stall): last frame's speed and position say nothing
    // about this one, and the jump from a braked-to-zero car would read as a crash.
    const at = this.now();
    if (at - this.lastUpdateAt > T.staleGapSeconds * 1000) {
      this.hasLastSpeed = false;
      this.hasLastCarPos = false;
    }
    this.lastUpdateAt = at;

    if (this.hasLastSpeed) {
      const trauma = impactTrauma(Math.abs(speed - this.lastSpeed), T.impactDeadband, T.impactRange);
      if (trauma > 0) this.shake(trauma);
    }
    this.lastSpeed = speed;
    this.hasLastSpeed = true;
    this.trauma = Math.max(0, this.trauma - T.traumaDecay * dt);

    // Car heading yaw from its −Z forward axis.
    this.dir.set(0, 0, -1).applyQuaternion(carQuat);
    const carHeading = Math.atan2(-this.dir.x, -this.dir.z);

    this.updateRearView(dt, speed);
    this.updateSlide(dt, carPos, carHeading, speed);
    const follow = this.mode === 'bonnet' || this.rearView ? 0 : T.slideFollowShare * this.slide;
    const heading = carHeading + this.flipAngle + follow;
    if (!this.initialized) {
      this.yaw = heading;
      this.bonnetPitch = Math.asin(MathUtils.clamp(this.dir.y, -1, 1));
      this.initialized = true;
    }
    let d = heading - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * o.lag);
    const lead = heading - this.yaw;
    this.lookYaw = this.yaw + T.cornerLookShare * Math.atan2(Math.sin(lead), Math.cos(lead));

    const shakeSq = this.trauma * this.trauma;
    if (this.mode === 'bonnet') {
      this.updateBonnet(dt, carPos, carQuat, carHeading, shakeSq);
    } else {
      this.updateChase(dt, carPos, speed, rayCast, o, shakeSq);
    }

    const bonnet = this.mode === 'bonnet';
    const fov = this.baseFov + Math.min(bonnet ? T.bonnetMaxFovGain : 16, Math.abs(speed) * 0.35);
    if (this.camera.fov !== this.fovWritten) this.fovCurrent = this.camera.fov;
    this.fovCurrent += (fov - this.fovCurrent) * Math.min(1, dt * 3);
    const shaken = this.fovCurrent + T.shakeFovPunch * shakeSq;
    const punched = bonnet ? Math.min(shaken, Math.max(this.fovCurrent, this.baseFov + T.bonnetMaxFovGain)) : shaken;
    if (Math.abs(this.camera.fov - punched) > 0.01) {
      this.camera.fov = punched;
      this.camera.updateProjectionMatrix();
    }
    this.fovWritten = this.camera.fov;
  }

  /**
   * Measures how far the car slides sideways (travel direction vs. nose) from its own movement, so in a drift the
   * chase view looks partly where the car is going instead of whipping round with the nose.
   */
  private updateSlide(dt: number, carPos: Vector3, carHeading: number, speed: number): void {
    const T = CAMERA_TUNING;
    let target = 0;
    if (this.hasLastCarPos && dt > 0) {
      const vx = (carPos.x - this.lastCarPos.x) / dt;
      const vz = (carPos.z - this.lastCarPos.z) / dt;
      const ground = Math.hypot(vx, vz);
      if (ground > T.slideMinSpeed && ground < T.teleportSpeed && speed > 0) {
        let a = Math.atan2(-vx, -vz) - carHeading;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        const max = MathUtils.degToRad(T.slideMaxDeg);
        // Fades out past the limit, so a spin does not drag the view round.
        target = Math.abs(a) <= max ? a : Math.sign(a) * Math.max(0, 2 * max - Math.abs(a));
      }
    }
    this.lastCarPos.copy(carPos);
    this.hasLastCarPos = true;
    this.slide += (target - this.slide) * Math.min(1, dt * T.slideFilter);
  }

  /** Gated hysteresis: swing behind the car only after a sustained reverse, and back after a sustained stop or advance. */
  private updateRearView(dt: number, speed: number): void {
    const T = CAMERA_TUNING;
    if (speed < -T.reverseFlipSpeed) this.reverseTimer += dt;
    else this.reverseTimer = 0;
    if (speed > -T.forwardResumeSpeed) this.forwardTimer += dt;
    else this.forwardTimer = 0;
    if (!this.rearView && this.reverseTimer >= T.reverseFlipHold) this.rearView = true;
    else if (this.rearView && this.forwardTimer >= T.forwardResumeHold) this.rearView = false;
    const goal = this.flipGoal();
    const step = T.flipRate * dt;
    this.flipAngle = this.lookBehind ? goal : this.flipAngle + MathUtils.clamp(goal - this.flipAngle, -step, step);
  }

  private flipGoal(): number {
    return this.rearView !== this.lookBehind && this.mode !== 'bonnet' ? Math.PI : 0;
  }

  private updateChase(
    dt: number,
    carPos: Vector3,
    speed: number,
    rayCast: CameraRayCast,
    o: { back: number; up: number; look: number },
    shakeSq: number,
  ): void {
    const T = CAMERA_TUNING;
    const k = this.bodyScale;
    const back = o.back * k + Math.min(2, Math.abs(speed) * 0.03);
    this.target.set(carPos.x, carPos.y + o.look * k, carPos.z);
    const desired = this.tmp.set(
      carPos.x + Math.sin(this.yaw) * back,
      carPos.y + o.up * k,
      carPos.z + Math.cos(this.yaw) * back,
    );
    this.toCam.copy(desired).sub(this.target);
    const dist = this.toCam.length();
    this.toCam.divideScalar(dist);
    const hit = rayCast(this.target, this.toCam, dist);
    if (hit !== null) desired.copy(this.target).addScaledVector(this.toCam, Math.max(1.2, hit - 0.3));
    const flipping = this.flipAngle !== this.flipGoal();
    this.pos.lerp(desired, this.snap || flipping ? 1 : Math.min(1, dt * T.followRate));
    if (this.pos.distanceTo(desired) > 25) this.pos.copy(desired);
    this.snap = false;

    this.camera.position.copy(this.pos);
    if (shakeSq > 0) {
      const sx = Math.sin(this.clock * T.shakeFreqX) + Math.sin(this.clock * T.shakeFreqX * 0.61 + 1.7);
      const sy = Math.sin(this.clock * T.shakeFreqY + 0.9) + Math.sin(this.clock * T.shakeFreqY * 0.57 + 2.6);
      this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.camera.position.addScaledVector(this.right, 0.5 * sx * shakeSq * T.shakeOffset);
      this.camera.position.y += 0.5 * sy * shakeSq * T.shakeOffset;
    }
    const ahead = Math.min(T.lookAheadMax, T.lookAheadBase + Math.max(0, speed) * T.lookAheadPerSpeed);
    this.camera.lookAt(
      this.target.x - Math.sin(this.lookYaw) * ahead,
      this.target.y,
      this.target.z - Math.cos(this.lookYaw) * ahead,
    );
    if (shakeSq > 0) this.camera.rotateZ(this.shakeRoll(shakeSq));
  }

  private updateBonnet(dt: number, carPos: Vector3, carQuat: Quaternion, carHeading: number, shakeSq: number): void {
    const T = CAMERA_TUNING;
    this.right.set(1, 0, 0).applyQuaternion(carQuat);
    const pitch = Math.asin(MathUtils.clamp(this.dir.y, -1, 1));
    const roll = Math.asin(MathUtils.clamp(this.right.y, -1, 1));
    this.bonnetPitch += (pitch - this.bonnetPitch) * Math.min(1, dt * T.bonnetPitchRate);

    this.eye.set(T.bonnetEye.x, T.bonnetEye.y, T.bonnetEye.z).applyQuaternion(carQuat).add(carPos);
    this.pos.copy(this.eye);
    this.snap = true;
    this.camera.position.copy(this.eye);
    if (shakeSq > 0) {
      const sx = Math.sin(this.clock * T.shakeFreqX) + Math.sin(this.clock * T.shakeFreqX * 0.61 + 1.7);
      const sy = Math.sin(this.clock * T.shakeFreqY + 0.9) + Math.sin(this.clock * T.shakeFreqY * 0.57 + 2.6);
      this.toCam.set(0, 1, 0).applyQuaternion(carQuat);
      this.camera.position.addScaledVector(this.right, 0.5 * sx * shakeSq * T.bonnetShakeOffset);
      this.camera.position.addScaledVector(this.toCam, 0.5 * sy * shakeSq * T.bonnetShakeOffset);
    }
    this.euler.set(this.bonnetPitch, carHeading, roll * T.bonnetRollShare + this.shakeRoll(shakeSq));
    this.camera.quaternion.setFromEuler(this.euler);
  }

  private shakeRoll(shakeSq: number): number {
    const T = CAMERA_TUNING;
    const s = Math.sin(this.clock * T.shakeFreqRoll) + Math.sin(this.clock * T.shakeFreqRoll * 0.73 + 0.4);
    return 0.5 * s * shakeSq * MathUtils.degToRad(T.shakeRollDeg);
  }
}
