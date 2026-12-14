/** Pure geometry for AI traffic: oriented-box lane tests, walker prediction, junction curves, three-point turns. */

export interface Vec2 {
  x: number;
  z: number;
}

/** A car's position and unit heading. */
export interface CarFrame {
  readonly x: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
}

/** An oriented box: centre, unit forward axis and half extents along / across it. */
export interface Obb {
  readonly x: number;
  readonly z: number;
  readonly fx: number;
  readonly fz: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

const CORNER_SIGNS = [
  [1, 1],
  [1, -1],
  [-1, -1],
  [-1, 1],
] as const;
const corners = new Float64Array(8);
const clip = { t0: 0, t1: 1 };

/** Narrows [t0, t1] to where `v0 + t (v1 - v0)` stays within [lo, hi]; false when nothing is left. */
function clipRange(v0: number, v1: number, lo: number, hi: number): boolean {
  const dv = v1 - v0;
  if (Math.abs(dv) < 1e-9) return v0 >= lo && v0 <= hi;
  let ta = (lo - v0) / dv;
  let tb = (hi - v0) / dv;
  if (ta > tb) {
    const s = ta;
    ta = tb;
    tb = s;
  }
  if (ta > clip.t0) clip.t0 = ta;
  if (tb < clip.t1) clip.t1 = tb;
  return clip.t0 <= clip.t1;
}

/**
 * Distance (along the car's heading) to the nearest part of `box` inside the strip |lateral| < laneHalfWidth, or
 * Infinity when the box does not reach the strip within `lookAhead`. The box outline is clipped against the strip,
 * so a box lying across the lane is found by its edge crossings even when no corner is inside the lane.
 */
export function obbAheadInLane(car: CarFrame, laneHalfWidth: number, lookAhead: number, box: Obb): number {
  const rx = -box.fz;
  const rz = box.fx;
  let k = 0;
  for (const [sl, sw] of CORNER_SIGNS) {
    const px = box.x + box.fx * box.halfLength * sl + rx * box.halfWidth * sw - car.x;
    const pz = box.z + box.fz * box.halfLength * sl + rz * box.halfWidth * sw - car.z;
    corners[k++] = px * car.dx + pz * car.dz;
    corners[k++] = px * car.dz - pz * car.dx;
  }
  const ox = car.x - box.x;
  const oz = car.z - box.z;
  if (Math.abs(ox * box.fx + oz * box.fz) <= box.halfLength && Math.abs(ox * rx + oz * rz) <= box.halfWidth) return 0;

  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) & 3;
    const a0 = corners[i * 2] as number;
    const l0 = corners[i * 2 + 1] as number;
    const a1 = corners[j * 2] as number;
    const l1 = corners[j * 2 + 1] as number;
    clip.t0 = 0;
    clip.t1 = 1;
    if (!clipRange(l0, l1, -laneHalfWidth, laneHalfWidth)) continue;
    if (!clipRange(a0, a1, 0, lookAhead)) continue;
    const e0 = a0 + (a1 - a0) * clip.t0;
    const e1 = a0 + (a1 - a0) * clip.t1;
    best = Math.min(best, e0, e1);
  }
  return best > lookAhead ? Infinity : Math.max(0, best);
}

/** Whether two oriented boxes overlap or come within `margin` of each other (separating-axis test). */
export function obbOverlap(a: Obb, b: Obb, margin = 0): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const axes = [
    [a.fx, a.fz],
    [-a.fz, a.fx],
    [b.fx, b.fz],
    [-b.fz, b.fx],
  ] as const;
  for (const [ax, az] of axes) {
    const ra = a.halfLength * Math.abs(a.fx * ax + a.fz * az) + a.halfWidth * Math.abs(-a.fz * ax + a.fx * az);
    const rb = b.halfLength * Math.abs(b.fx * ax + b.fz * az) + b.halfWidth * Math.abs(-b.fz * ax + b.fx * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb + margin) return false;
  }
  return true;
}

/** Where something at (px, pz) moving at (vx, vz) will be after `t` seconds. */
export function predictAhead(
  px: number,
  pz: number,
  vx: number,
  vz: number,
  t: number,
  out: Vec2 = { x: 0, z: 0 },
): Vec2 {
  out.x = px + vx * t;
  out.z = pz + vz * t;
  return out;
}

export function bezierPoint(p0: Vec2, p1: Vec2, p2: Vec2, t: number, out: Vec2 = { x: 0, z: 0 }): Vec2 {
  const u = 1 - t;
  out.x = u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x;
  out.z = u * u * p0.z + 2 * u * t * p1.z + t * t * p2.z;
  return out;
}

/** Unit tangent of the curve at `t`; `out` is left unchanged where the derivative vanishes. */
export function bezierTangent(p0: Vec2, p1: Vec2, p2: Vec2, t: number, out: Vec2 = { x: 0, z: 1 }): Vec2 {
  const u = 1 - t;
  const tx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
  const tz = 2 * u * (p1.z - p0.z) + 2 * t * (p2.z - p1.z);
  const len = Math.hypot(tx, tz);
  if (len > 1e-6) {
    out.x = tx / len;
    out.z = tz / len;
  }
  return out;
}

/**
 * Control point that makes a quadratic Bezier leave `p0` along `tin` and arrive at `p2` along `tout` (the
 * intersection of the two tangent lines). Null when the lines are nearly parallel or meet behind a point or farther
 * than `maxReach` from it.
 */
export function cornerControl(p0: Vec2, tin: Vec2, p2: Vec2, tout: Vec2, maxReach: number): Vec2 | null {
  const cross = tin.x * tout.z - tin.z * tout.x;
  if (Math.abs(cross) < 0.15) return null;
  const dx = p2.x - p0.x;
  const dz = p2.z - p0.z;
  const k1 = (dx * tout.z - tout.x * dz) / cross;
  const k2 = (tin.x * dz - tin.z * dx) / cross;
  if (k1 < 0.5 || k2 < 0.5 || k1 > maxReach || k2 > maxReach) return null;
  return { x: p0.x + tin.x * k1, z: p0.z + tin.z * k1 };
}

/** Arc length of the curve, summed over `samples` chords. */
export function bezierLength(p0: Vec2, p1: Vec2, p2: Vec2, samples = 16): number {
  let length = 0;
  let px = p0.x;
  let pz = p0.z;
  const p = { x: 0, z: 0 };
  for (let i = 1; i <= samples; i++) {
    bezierPoint(p0, p1, p2, i / samples, p);
    length += Math.hypot(p.x - px, p.z - pz);
    px = p.x;
    pz = p.z;
  }
  return length;
}

/** Tightest turning radius along the curve (sampled), Infinity for a straight line. */
export function bezierMinRadius(p0: Vec2, p1: Vec2, p2: Vec2, samples = 9): number {
  const sx = 2 * (p2.x - 2 * p1.x + p0.x);
  const sz = 2 * (p2.z - 2 * p1.z + p0.z);
  let maxCurve = 0;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const u = 1 - t;
    const vx = 2 * u * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const vz = 2 * u * (p1.z - p0.z) + 2 * t * (p2.z - p1.z);
    const speed = Math.hypot(vx, vz);
    if (speed < 1e-6) return 0;
    maxCurve = Math.max(maxCurve, Math.abs(vx * sz - vz * sx) / (speed * speed * speed));
  }
  return maxCurve > 1e-9 ? 1 / maxCurve : Infinity;
}

/** Highest speed (m/s) that keeps lateral acceleration under `lateralAccel` on a curve of this radius. */
export function turnSpeedCap(radius: number, lateralAccel: number): number {
  return Math.sqrt(lateralAccel * radius);
}

/** Pose in the start frame of a turn: u forward, w to the left, heading rotated left by `angle`. */
export interface LocalPose {
  u: number;
  w: number;
  angle: number;
}

/**
 * Three-point turn made of two equal-radius arcs: reversing while the nose swings left by `swing` radians, then
 * driving forward on until the car faces the other way. `progress` runs 0..1 over the reverse arc and 1..2 over the
 * forward arc (position and heading are continuous at 1, where the car stops to change gear).
 */
export function threePointTurn(radius: number, swing: number, progress: number, out: LocalPose): LocalPose {
  const p = Math.max(0, Math.min(2, progress));
  if (p <= 1) {
    const a = swing * p;
    out.angle = a;
    out.u = -radius * Math.sin(a);
    out.w = -radius * (1 - Math.cos(a));
  } else {
    const a = swing + (Math.PI - swing) * (p - 1);
    out.angle = a;
    out.u = -radius * Math.sin(swing) + radius * (Math.sin(a) - Math.sin(swing));
    out.w = -radius * (1 - Math.cos(swing)) + radius * (Math.cos(swing) - Math.cos(a));
  }
  return out;
}

/** Radius that makes the three-point turn end `lateral` metres to the left of where it began. */
export function threePointTurnRadius(lateral: number, swing: number): number {
  return lateral / (2 * Math.cos(swing));
}

/** Smooth 0..1 easing with zero speed at both ends. */
export function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}
