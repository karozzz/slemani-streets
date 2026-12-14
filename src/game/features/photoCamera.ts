import { PHOTO_MODE, type PhotoModeTuning } from '../../content/photoMode';

const DEG = Math.PI / 180;

export interface PhotoPose {
  x: number;
  y: number;
  z: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Roll around the view axis, radians. */
  roll: number;
  fovDeg: number;
}

export interface PhotoFocus {
  x: number;
  y: number;
  z: number;
}

/** Ground height at (x, z), or null where there is no ground data. */
export type GroundFn = (x: number, z: number) => number | null;

/** Scenery ray test (the game's camera ray): hit distance along the unit `dir`, or null. */
export type PhotoRayFn = (from: PhotoFocus, dir: PhotoFocus, maxDist: number) => number | null;

const noWalls: PhotoRayFn = () => null;
/** Scratch for `pose` (called every drawn frame in photo mode). */
const panDir: PhotoFocus = { x: 0, y: 0, z: 0 };
const focus: PhotoFocus = { x: 0, y: 0, z: 0 };
const viewDir: PhotoFocus = { x: 0, y: 0, z: 0 };

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  const r = (a + Math.PI) % twoPi;
  return (r < 0 ? r + twoPi : r) - Math.PI;
}

export function newPhotoPose(): PhotoPose {
  return { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0, roll: 0, fovDeg: PHOTO_MODE.fovDeg.initial };
}

/**
 * Photo-mode orbit camera (pure maths). It circles a focus point that sits at the player's head height plus a
 * horizontal pan offset (limited to `panMax` from the player). Camera offset from the focus is
 * `d · (cosφ·sinθ, sinφ, cosφ·cosθ)` with yaw θ and pitch φ (positive = above, looking down).
 */
export class PhotoCamera {
  yaw = 0;
  pitch = 0;
  distance: number;
  panX = 0;
  panZ = 0;
  roll = 0;
  fovDeg: number;

  constructor(private readonly tuning: PhotoModeTuning = PHOTO_MODE) {
    this.distance = tuning.distance.initial;
    this.fovDeg = tuning.fovDeg.initial;
  }

  /** Starts from where the game camera is now, so entering the mode does not jump. */
  reset(focus: PhotoFocus, cam: PhotoFocus, fovDeg: number): void {
    const t = this.tuning;
    const dx = cam.x - focus.x;
    const dy = cam.y - focus.y;
    const dz = cam.z - focus.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) {
      this.yaw = 0;
      this.pitch = t.pitchDeg.initial * DEG;
      this.distance = t.distance.initial;
    } else {
      this.yaw = Math.atan2(dx, dz);
      this.pitch = clamp(Math.asin(clamp(dy / len, -1, 1)), t.pitchDeg.min * DEG, t.pitchDeg.max * DEG);
      this.distance = clamp(len, t.distance.min, t.distance.max);
    }
    this.panX = 0;
    this.panZ = 0;
    this.roll = 0;
    this.fovDeg = clamp(fovDeg, t.fovDeg.min, t.fovDeg.max);
  }

  rotate(dYaw: number, dPitch: number): void {
    const t = this.tuning;
    this.yaw = wrapAngle(this.yaw + dYaw);
    this.pitch = clamp(this.pitch + dPitch, t.pitchDeg.min * DEG, t.pitchDeg.max * DEG);
  }

  /** Multiplies the distance (factor < 1 moves closer). */
  zoom(factor: number): void {
    if (!(factor > 0) || !Number.isFinite(factor)) return;
    this.distance = clamp(this.distance * factor, this.tuning.distance.min, this.tuning.distance.max);
  }

  /** Moves the focus point: `right` / `forward` in -1..1 relative to the view yaw, over `dt` seconds. */
  pan(right: number, forward: number, dt: number): void {
    const step = this.tuning.panSpeed * dt;
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    this.panX += (right * cy - forward * sy) * step;
    this.panZ += (-right * sy - forward * cy) * step;
    const len = Math.hypot(this.panX, this.panZ);
    if (len > this.tuning.panMax) {
      const k = this.tuning.panMax / len;
      this.panX *= k;
      this.panZ *= k;
    }
  }

  setFov(deg: number): void {
    this.fovDeg = clamp(deg, this.tuning.fovDeg.min, this.tuning.fovDeg.max);
  }

  /** Roll in radians. */
  setRoll(rad: number): void {
    this.roll = clamp(rad, this.tuning.rollDeg.min * DEG, this.tuning.rollDeg.max * DEG);
  }

  /**
   * Writes the camera pose for a player whose look-at point (head height) is `player`. The focus and then the camera
   * are pulled in along rays so neither ends up inside a wall, and the camera stays within `maxFromPlayer`.
   */
  pose(player: PhotoFocus, ground: GroundFn, out: PhotoPose, ray: PhotoRayFn = noWalls): PhotoPose {
    const t = this.tuning;
    let fx = player.x + this.panX;
    let fz = player.z + this.panZ;
    const pan = Math.hypot(this.panX, this.panZ);
    if (pan > 1e-4) {
      panDir.x = this.panX / pan;
      panDir.y = 0;
      panDir.z = this.panZ / pan;
      const hit = ray(player, panDir, pan + t.wallMargin);
      if (hit !== null) {
        const k = Math.max(0, hit - t.wallMargin);
        fx = player.x + panDir.x * k;
        fz = player.z + panDir.z * k;
      }
    }
    const cp = Math.cos(this.pitch);
    focus.x = fx;
    focus.y = player.y;
    focus.z = fz;
    const dir = viewDir;
    dir.x = cp * Math.sin(this.yaw);
    dir.y = Math.sin(this.pitch);
    dir.z = cp * Math.cos(this.yaw);
    let d = this.distance;
    const hit = ray(focus, dir, d + t.wallMargin);
    if (hit !== null) d = Math.max(0.2, hit - t.wallMargin);
    let x = fx + d * dir.x;
    let y = player.y + d * dir.y;
    let z = fz + d * dir.z;
    const far = Math.hypot(x - player.x, y - player.y, z - player.z);
    if (far > t.maxFromPlayer) {
      const k = t.maxFromPlayer / far;
      x = player.x + (x - player.x) * k;
      y = player.y + (y - player.y) * k;
      z = player.z + (z - player.z) * k;
    }
    out.targetX = fx;
    out.targetY = player.y;
    out.targetZ = fz;
    out.x = x;
    out.z = z;
    const floor = (ground(x, z) ?? player.y) + t.groundClearance;
    out.y = y < floor ? floor : y;
    out.roll = this.roll;
    out.fovDeg = this.fovDeg;
    return out;
  }
}

/** `slemani-streets-yyyymmdd-hhmmss.png` from a local time. */
export function photoFileName(d: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  const date = `${p(d.getFullYear(), 4)}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const time = `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `slemani-streets-${date}-${time}.png`;
}
