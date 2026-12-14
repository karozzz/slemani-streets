/**
 * Camera shots of the front door (ADR-032), as pure functions of time so they can be unit-tested: the title
 * flyover, the character-studio portrait, the intro's establishing shot and the glide that hands over to play.
 * World axes: x east, y up, z south. Compass headings: 0 = north (−z), 90 = east (+x).
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A camera pose: where it is, the point it looks at, and its vertical field of view (deg). */
export interface Pose {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
}

const DEG = Math.PI / 180;

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth start and stop (cubic), clamped to 0–1. */
export function easeInOut(t: number): number {
  const k = Math.min(1, Math.max(0, t));
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
}

/** Unit vector on the ground towards a compass heading (deg). */
export function headingDir(headingDeg: number): { x: number; z: number } {
  return { x: Math.sin(headingDeg * DEG), z: -Math.cos(headingDeg * DEG) };
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

/** Linear blend of two poses (position, look target and field of view); `t` is already eased by the caller. */
export function blendPose(a: Pose, b: Pose, t: number): Pose {
  return {
    position: lerpVec(a.position, b.position, t),
    target: lerpVec(a.target, b.target, t),
    fov: lerp(a.fov, b.fov, t),
  };
}

export interface OrbitShot {
  readonly radius: number;
  readonly height: number;
  readonly pitch: number;
  readonly bob: number;
  readonly bobPeriod: number;
}

/**
 * A camera circling `center` while looking across it: at heading `headingDeg` it sits `radius` behind the centre
 * (seen along that heading) and `height` above it, pitched by `pitch` so the skyline stays in frame.
 */
export function orbitPose(center: Vec3, shot: OrbitShot, headingDeg: number, time: number, fov: number): Pose {
  const d = headingDir(headingDeg);
  const bob = shot.bob > 0 ? Math.sin((time / shot.bobPeriod) * Math.PI * 2) * shot.bob : 0;
  const position = {
    x: center.x - d.x * shot.radius,
    y: center.y + shot.height + bob,
    z: center.z - d.z * shot.radius,
  };
  const reach = 1000;
  const flat = Math.cos(shot.pitch * DEG) * reach;
  const target = {
    x: position.x + d.x * flat,
    y: position.y + Math.sin(shot.pitch * DEG) * reach,
    z: position.z + d.z * flat,
  };
  return { position, target, fov };
}

export interface PortraitShot {
  readonly distance: number;
  readonly height: number;
  readonly lookHeight: number;
  readonly fov: number;
}

/**
 * Studio portrait of a character standing at `feet` and facing `yaw` (three.js rotation: forward = (−sin, −cos)).
 * The camera stands in front of them, turned by `turn` around them; `shift` moves the character sideways on screen
 * as a fraction of the view width (positive = towards the right of the frame), so a side panel doesn't cover them.
 */
export function portraitPose(
  feet: Vec3,
  yaw: number,
  turn: number,
  shot: PortraitShot,
  aspect: number,
  shift: number,
): Pose {
  const a = yaw + turn;
  const fx = -Math.sin(a);
  const fz = -Math.cos(a);
  const position = { x: feet.x + fx * shot.distance, y: feet.y + shot.height, z: feet.z + fz * shot.distance };
  // Looking back at the character (along −forward) the view's right vector is (fz, −fx); aiming the camera to
  // the left of the character puts them right of centre.
  const halfWidth = Math.tan((shot.fov * DEG) / 2) * shot.distance * aspect;
  const side = shift * 2 * halfWidth;
  const target = { x: feet.x - fz * side, y: feet.y + shot.lookHeight, z: feet.z + fx * side };
  return { position, target, fov: shot.fov };
}

/** Portrait between the whole-body (k = 0) and the face (k = 1) framing. */
export function blendShot(body: PortraitShot, face: PortraitShot, k: number): PortraitShot {
  return {
    distance: lerp(body.distance, face.distance, k),
    height: lerp(body.height, face.height, k),
    lookHeight: lerp(body.lookHeight, face.lookHeight, k),
    fov: lerp(body.fov, face.fov, k),
  };
}

/** Moves `value` towards `goal` at `rate` (1/s), frame-rate independent. */
export function approach(value: number, goal: number, rate: number, dt: number): number {
  return goal + (value - goal) * Math.exp(-rate * dt);
}
