import { VIEW_MODEL, type ViewModelTuning } from '../../content/viewModel';
import type { WeaponId } from '../../content/combat';

export interface ViewModelInput {
  weapon: WeaponId;
  /** Aiming down the sights. */
  aiming: boolean;
  /** Horizontal ground speed (m/s). */
  speed: number;
  /** Camera yaw and pitch (rad). */
  yaw: number;
  pitch: number;
  /** Landing counter and the last landing's downward speed (m/s). */
  landings: number;
  landSpeed: number;
  /** Weapon swap lowering: 0 = ready, 1 = fully down and out of view (−1 when not swapping counts as 0). */
  swap: number;
}

/** Where the gun sits relative to the camera: metres (x right, y up, −z forward) and Euler angles (rad, YXZ). */
export interface ViewModelPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

const TWO_PI = Math.PI * 2;

function wrap(a: number): number {
  return a - TWO_PI * Math.round(a / TWO_PI);
}

function clamp(v: number, lim: number): number {
  return v > lim ? lim : v < -lim ? -lim : v;
}

/**
 * First-person gun state: smooth hip/aim blend, walk bob, look sway, landing dip and recoil kick. Pure and
 * allocation-free: `update` rewrites `pose` in place.
 */
export class ViewModel {
  readonly pose: ViewModelPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  /** 0 = hip, 1 = aimed. */
  aimBlend = 0;
  private bobAmp = 0;
  private bobPhase = 0;
  private swayYaw = 0;
  private swayPitch = 0;
  private dip = 0;
  private recoil = 0;
  private prevYaw = 0;
  private prevPitch = 0;
  private prevLandings = 0;
  private started = false;

  constructor(private readonly tuning: ViewModelTuning = VIEW_MODEL) {}

  /** A shot was fired: `strength` is the camera kick in degrees. */
  kick(strength: number): void {
    const r = this.tuning.recoil;
    this.recoil = Math.min(r.max, this.recoil + Math.max(0, strength) / r.refDegrees);
  }

  /** Clears motion state (leaving first person); the next update re-reads the camera. */
  reset(): void {
    this.aimBlend = 0;
    this.bobAmp = 0;
    this.swayYaw = 0;
    this.swayPitch = 0;
    this.dip = 0;
    this.recoil = 0;
    this.started = false;
  }

  update(dtRaw: number, input: ViewModelInput): ViewModelPose {
    const t = this.tuning;
    const dt = Math.min(Math.max(Number.isFinite(dtRaw) ? dtRaw : 0, 0), t.maxDt);
    if (!this.started) {
      this.started = true;
      this.prevYaw = input.yaw;
      this.prevPitch = input.pitch;
      this.prevLandings = input.landings;
    }
    this.aimBlend += ((input.aiming ? 1 : 0) - this.aimBlend) * (1 - Math.exp(-t.blendRate * dt));
    const a = this.aimBlend;

    const w = t.weapons[input.weapon];
    const hip = w.hip;
    const aim = w.aim;
    const pose = this.pose;
    pose.x = hip.x + (aim.x - hip.x) * a;
    pose.y = hip.y + (aim.y - hip.y) * a;
    pose.z = hip.z + (aim.z - hip.z) * a;
    pose.yaw = hip.yaw + (aim.yaw - hip.yaw) * a;
    pose.pitch = hip.pitch + (aim.pitch - hip.pitch) * a;
    pose.roll = hip.roll + (aim.roll - hip.roll) * a;

    // Weapon swap: the gun drops down and turns out of view.
    const sw = Number.isFinite(input.swap) ? Math.min(Math.max(input.swap, 0), 1) : 0;
    pose.y -= t.swap.drop * sw;
    pose.x += t.swap.shift * sw;
    pose.pitch += t.swap.pitch * sw;
    pose.roll += t.swap.roll * sw;

    // Walk bob: amplitude follows speed, phase advances with distance walked.
    const bob = t.bob;
    const speed = Math.max(input.speed, 0);
    this.bobAmp += (Math.min(speed / bob.fullSpeed, 1) - this.bobAmp) * (1 - Math.exp(-bob.follow * dt));
    this.bobPhase = (this.bobPhase + speed * bob.radPerMetre * dt) % TWO_PI;
    const bobScale = this.bobAmp * (1 + (bob.aimScale - 1) * a);
    pose.x += Math.sin(this.bobPhase) * bob.lateral * bobScale;
    pose.y -= (0.5 - 0.5 * Math.cos(2 * this.bobPhase)) * bob.vertical * bobScale;
    pose.roll += Math.sin(this.bobPhase) * bob.roll * bobScale;

    // Look sway: the gun lags the camera's turn, then springs back.
    const s = t.sway;
    const dYaw = wrap(input.yaw - this.prevYaw);
    const dPitch = input.pitch - this.prevPitch;
    this.prevYaw = input.yaw;
    this.prevPitch = input.pitch;
    const decay = Math.exp(-s.recover * dt);
    this.swayYaw = clamp((this.swayYaw - dYaw * s.gain) * decay, s.max);
    this.swayPitch = clamp((this.swayPitch - dPitch * s.gain) * decay, s.max);
    const swayScale = 1 + (s.aimScale - 1) * a;
    pose.yaw += this.swayYaw * swayScale;
    pose.pitch += this.swayPitch * swayScale;
    pose.x += this.swayYaw * s.shift * swayScale;
    pose.y += this.swayPitch * s.shift * swayScale;

    // Landing dip.
    if (input.landings !== this.prevLandings) {
      this.prevLandings = input.landings;
      this.dip = Math.min(t.land.max, this.dip + Math.max(0, input.landSpeed) * t.land.perSpeed);
    }
    this.dip *= Math.exp(-t.land.recover * dt);
    pose.y -= this.dip;
    pose.pitch -= this.dip * t.land.pitchPerDip;

    // Recoil: pushes back and pitches up, then recovers.
    this.recoil *= Math.exp(-t.recoil.recover * dt);
    pose.z += this.recoil * t.recoil.back;
    pose.pitch += this.recoil * t.recoil.pitch;
    return pose;
  }
}
