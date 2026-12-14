import { Quaternion, Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { CameraRayCast } from './ChaseCamera';

/** The view (look pitch plus recoil) never flips over the top. */
const VIEW_PITCH_LIMIT = 1.4;
/** Above this pivot speed (m/s) a jump is a teleport, not running: the speed feel ignores it. */
const TELEPORT_SPEED = 20;

interface ShoulderView {
  readonly distance: number;
  readonly shoulder: number;
  readonly height: number;
  readonly fov: number;
}

/** Tunables the game passes in (the engine layer cannot import content; see `content/camera.ts`). */
export interface OrbitTuning {
  /** Recoil recovery rate (1/s). */
  readonly recoilRecoverRate: number;
  /** Largest recoil offset (rad). */
  readonly recoilMax: number;
  readonly free: ShoulderView;
  readonly aim: ShoulderView;
  readonly eye: { readonly height: number; readonly ahead: number; readonly fov: number; readonly aimFov: number };
  readonly indoorDistance: number;
  readonly crouchDrop: number;
  readonly pitchMin: number;
  readonly pitchMax: number;
  readonly aimRate: number;
  readonly followRate: number;
  readonly followRateVertical: number;
  readonly probeRadius: number;
  readonly wallMargin: number;
  readonly nearMargin: number;
  readonly pullInRate: number;
  readonly easeOutRate: number;
  readonly easeOutDelay: number;
  readonly hideDistance: number;
  readonly blendInTime: number;
  readonly sprintFrom: number;
  readonly sprintTo: number;
  readonly sprintFov: number;
  readonly sprintDistance: number;
  readonly speedRate: number;
  readonly liftMinObstacle: number;
  readonly liftClearance: number;
  readonly liftMax: number;
  readonly liftRiseRate: number;
  readonly liftFallRate: number;
}

const DOWN = new Vector3(0, -1, 0);
const UP = new Vector3(0, 1, 0);

/** Frame-rate-independent blend factor for an exponential approach at `rate` (1/s). */
function blend(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/**
 * Orbit / over-the-shoulder camera for on-foot play. Yaw and pitch come straight from mouse or touch look (no lag);
 * the pivot follows the character smoothly; a small fan of rays keeps the camera out of walls (in at once, back out
 * gently); running fast widens the view a little.
 */
export class OrbitCamera {
  yaw = 0;
  pitch = -0.12;
  /** Transient upward kick from firing (rad); recovers on its own and never changes the stored `pitch`. */
  recoil = 0;
  /** 0 = free orbit, 1 = aiming; eased. */
  private aim = 0;
  /** Current camera distance behind the shoulder (m), after wall avoidance and easing. */
  private distance = -1;
  /** Current rise (m) of the camera over a close obstacle below it (a car roof beside the player). */
  private lift = 0;
  /** 0 → 1 as the character goes from a run to a full sprint (smoothed). */
  private speedFeel = 0;
  private readonly pivot = new Vector3();
  private readonly lastFeet = new Vector3();
  private initialized = false;
  /** `lastFeet` holds last frame's feet (false right after a reset / teleport). */
  private feetKnown = false;
  private readonly forward = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly back = new Vector3();
  private readonly tmp = new Vector3();
  private readonly probe = new Vector3();
  /** Eased crouch drop (m): the eye sinks with the body instead of popping (first person has no pivot easing). */
  private drop = 0;
  private dropKnown = false;
  /** Hard limit (m) from the last wall probe: the eased distance never goes past it. */
  private hardLimit = Infinity;
  /** Seconds left before the camera may ease back out (restarted by every nearer hit). */
  private holdOut = 0;
  /** The camera sits so close to the head that the body is hidden (third person only). */
  private hide = false;
  /** 0 → 1 while blending in from the pose the camera had when `blendIn` was called (≥ 1 = no blend). */
  private blendT = 1;
  private readonly blendPos = new Vector3();
  private readonly blendDir = new Vector3();
  private readonly blendQuat = new Quaternion();
  private blendFov = 0;

  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly tuning: OrbitTuning,
  ) {}

  /** Snap to the character on the next update (after entering foot mode or a teleport). */
  reset(yaw: number, pitch = -0.12): void {
    this.yaw = yaw;
    this.pitch = Math.max(this.tuning.pitchMin, Math.min(this.tuning.pitchMax, pitch));
    this.recoil = 0;
    this.initialized = false;
    this.feetKnown = false;
    this.dropKnown = false;
    this.blendT = 1;
  }

  /** Like `reset`, then glide from wherever the camera is now (the car's chase view) to the orbit pose. */
  blendIn(yaw: number): void {
    this.reset(yaw);
    this.blendPos.copy(this.camera.position);
    this.blendQuat.copy(this.camera.quaternion);
    this.blendFov = this.camera.fov;
    this.blendT = 0;
  }

  /** The camera is so close to the head (tight corner) that the player's body should not be drawn. */
  get playerHidden(): boolean {
    return this.hide;
  }

  look(yawDelta: number, pitchDelta: number): void {
    this.yaw += yawDelta;
    this.pitch = Math.max(this.tuning.pitchMin, Math.min(this.tuning.pitchMax, this.pitch + pitchDelta));
  }

  /** Adds a transient kick (rad, positive = up) that decays by itself. */
  addRecoil(rad: number): void {
    this.recoil = Math.min(this.tuning.recoilMax, this.recoil + rad);
  }

  /** Pitch the camera actually looks along: the stored look pitch plus the current recoil. */
  get viewPitch(): number {
    return Math.max(-VIEW_PITCH_LIMIT, Math.min(VIEW_PITCH_LIMIT, this.pitch + this.recoil));
  }

  /** Camera view direction (unit), for aiming. */
  direction(out: Vector3): Vector3 {
    const pitch = this.viewPitch;
    return out.set(-Math.sin(this.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.yaw) * Math.cos(pitch));
  }

  /** Current distance from the shoulder point to the camera (m), after wall avoidance. */
  get currentDistance(): number {
    return this.distance;
  }

  update(
    dt: number,
    feet: Vector3,
    aiming: boolean,
    rayCast: CameraRayCast,
    firstPerson = false,
    indoor = false,
    crouched = false,
  ): void {
    const t = this.tuning;
    this.recoil -= this.recoil * blend(t.recoilRecoverRate, dt);
    this.aim += ((aiming ? 1 : 0) - this.aim) * blend(t.aimRate, dt);
    const k = this.aim;
    this.updateSpeedFeel(dt, feet);
    // Crouching lowers the eye / pivot, eased like the pivot's vertical follow (snapped after a reset).
    const dropGoal = crouched ? t.crouchDrop : 0;
    if (this.dropKnown) this.drop += (dropGoal - this.drop) * blend(t.followRateVertical, dt);
    else this.drop = dropGoal;
    this.dropKnown = true;
    const drop = this.drop;
    if (firstPerson) {
      this.direction(this.forward);
      this.pivot.set(feet.x, feet.y + t.eye.height - drop, feet.z);
      this.initialized = false;
      this.camera.position.set(
        feet.x - Math.sin(this.yaw) * t.eye.ahead,
        feet.y + t.eye.height - drop,
        feet.z - Math.cos(this.yaw) * t.eye.ahead,
      );
      this.hide = false;
      this.blendT = 1;
      this.lookAlongForward();
      this.setFov(t.eye.fov + (t.eye.aimFov - t.eye.fov) * k + t.sprintFov * this.speedFeel * (1 - k));
      return;
    }
    const free = (indoor ? t.indoorDistance : t.free.distance) + t.sprintDistance * this.speedFeel * (1 - k);
    const wanted = free + (t.aim.distance - free) * k;
    const shoulder = t.free.shoulder + (t.aim.shoulder - t.free.shoulder) * k;
    const height = t.free.height + (t.aim.height - t.free.height) * k - drop;
    const target = this.tmp.set(feet.x, feet.y + height, feet.z);
    const snap = !this.initialized;
    if (snap) {
      this.pivot.copy(target);
      this.initialized = true;
    } else {
      const h = blend(t.followRate, dt);
      const v = blend(t.followRateVertical, dt);
      this.pivot.x += (target.x - this.pivot.x) * h;
      this.pivot.z += (target.z - this.pivot.z) * h;
      this.pivot.y += (target.y - this.pivot.y) * v;
    }
    this.direction(this.forward);
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.up.crossVectors(this.right, this.forward);
    // Shoulder offset first (ray from the head sideways), then back along the view.
    const side = rayCast(this.pivot, this.right, shoulder + t.wallMargin);
    const shoulderOk = side === null ? shoulder : Math.max(0, side - t.wallMargin);
    const origin = this.tmp.copy(this.pivot).addScaledVector(this.right, shoulderOk);
    this.back.copy(this.forward).negate();
    const clear = this.clearDistance(origin, wanted, rayCast);
    // Glide in fast inside the wall margin and ease back out slowly (a passing pole doesn't pop the view); only the
    // hard limit (`nearMargin` from the hit) is applied at once, so the camera is never inside a wall.
    // Easing out waits `easeOutDelay` after the last nearer hit: a probe flickering on and off a landmark face holds
    // still instead of sawing in and out every frame.
    if (snap || this.distance < 0) {
      this.distance = clear;
      this.holdOut = 0;
    } else if (clear < this.distance) {
      this.distance += (clear - this.distance) * blend(t.pullInRate, dt);
      this.holdOut = t.easeOutDelay;
    } else if (this.holdOut > 0) {
      this.holdOut -= dt;
    } else {
      this.distance += (clear - this.distance) * blend(t.easeOutRate, dt);
    }
    this.distance = Math.min(this.distance, this.hardLimit);
    this.camera.position.copy(origin).addScaledVector(this.back, this.distance);
    const lift = this.liftOver(feet.y, rayCast);
    if (snap || lift > this.lift) this.lift += (lift - this.lift) * (snap ? 1 : blend(t.liftRiseRate, dt));
    else this.lift += (lift - this.lift) * blend(t.liftFallRate, dt);
    this.camera.position.y += this.lift;
    // Hysteresis (0.1 m) so the body doesn't flicker at the threshold.
    const head = this.camera.position.distanceTo(this.pivot);
    this.hide = head < t.hideDistance + (this.hide ? 0.1 : 0);
    this.lookAlongForward();
    let fov = t.free.fov + (t.aim.fov - t.free.fov) * k + t.sprintFov * this.speedFeel * (1 - k);
    if (this.blendT < 1) {
      this.blendT = t.blendInTime > 0 ? Math.min(1, this.blendT + dt / t.blendInTime) : 1;
      const w = this.blendT * this.blendT * (3 - 2 * this.blendT);
      this.camera.position.lerpVectors(this.blendPos, this.camera.position, w);
      // The straight glide can cut through a corner between the chase and orbit poses: keep it on the head's side.
      const toCam = this.blendDir.subVectors(this.camera.position, this.pivot);
      const reach = toCam.length();
      if (reach > 1e-6) {
        toCam.divideScalar(reach);
        const hit = rayCast(this.pivot, toCam, reach + t.wallMargin);
        if (hit !== null) this.camera.position.copy(this.pivot).addScaledVector(toCam, Math.max(0, hit - t.wallMargin));
      }
      this.camera.quaternion.slerpQuaternions(this.blendQuat, this.camera.quaternion, w);
      fov = this.blendFov + (fov - this.blendFov) * w;
      this.hide = false;
    }
    this.setFov(fov);
  }

  /**
   * Free distance (m) behind `origin` along the view: the shortest of a centre ray and four rays offset by the probe
   * radius (left, right, up, down), so the near plane's corners stay out of walls too. Also sets `hardLimit`. No
   * floor: in a tight corner the camera comes right up to the shoulder (the body is hidden then) instead of a fixed
   * minimum that would put it inside the wall.
   */
  private clearDistance(origin: Vector3, wanted: number, rayCast: CameraRayCast): number {
    const t = this.tuning;
    const reach = wanted + t.wallMargin;
    let best = reach;
    for (let i = 0; i < 5; i++) {
      const r = i === 0 ? 0 : t.probeRadius;
      const axis = i < 3 ? this.right : this.up;
      const sign = i % 2 === 1 ? -1 : 1;
      this.probe.copy(origin).addScaledVector(axis, r * sign);
      const hit = rayCast(this.probe, this.back, reach);
      if (hit !== null && hit < best) best = hit;
    }
    this.hardLimit = best >= reach ? Infinity : Math.max(0, best - t.nearMargin);
    return best >= reach ? wanted : Math.max(0, best - t.wallMargin);
  }

  /**
   * How far (m) the camera should rise to keep `liftClearance` over something close below it that stands taller than
   * `liftMinObstacle` above the feet (the ground itself never lifts it), limited by `liftMax` and any ceiling.
   */
  private liftOver(feetY: number, rayCast: CameraRayCast): number {
    const t = this.tuning;
    if (t.liftMax <= 0) return 0;
    const cam = this.camera.position;
    const below = rayCast(cam, DOWN, t.liftClearance);
    if (below === null) return 0;
    if (cam.y - below - feetY < t.liftMinObstacle) return 0;
    let want = Math.min(t.liftMax, t.liftClearance - below);
    const above = rayCast(cam, UP, want + t.wallMargin);
    if (above !== null) want = Math.max(0, Math.min(want, above - t.wallMargin));
    return want;
  }

  /** Smoothed 0..1 "how close to a full sprint" from the feet's horizontal speed (teleports ignored). */
  private updateSpeedFeel(dt: number, feet: Vector3): void {
    const t = this.tuning;
    let speed = 0;
    if (this.feetKnown && dt > 0) {
      speed = Math.hypot(feet.x - this.lastFeet.x, feet.z - this.lastFeet.z) / dt;
      if (speed > TELEPORT_SPEED) speed = 0;
    }
    this.lastFeet.copy(feet);
    this.feetKnown = true;
    const x = Math.max(0, Math.min(1, (speed - t.sprintFrom) / Math.max(1e-3, t.sprintTo - t.sprintFrom)));
    const goal = x * x * (3 - 2 * x);
    this.speedFeel += (goal - this.speedFeel) * blend(t.speedRate, dt);
  }

  private lookAlongForward(): void {
    this.camera.lookAt(
      this.camera.position.x + this.forward.x,
      this.camera.position.y + this.forward.y,
      this.camera.position.z + this.forward.z,
    );
  }

  private setFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
