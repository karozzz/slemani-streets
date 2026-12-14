import type { WeaponDef } from '../../content/combat';

/**
 * Pure hitscan maths (GDD §6.4): spread cones, ray vs. upright capsule, headshots and damage falloff.
 * No three.js, no DOM; the caller owns the vectors so nothing is allocated per shot.
 */
export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** Top fraction of a body's height that counts as the head. */
export const HEAD_FRACTION = 0.14;
/** Damage multiplier reached at the weapon's maximum range. */
const FALLOFF_AT_RANGE = 0.5;
const EPS = 1e-9;

/**
 * Random direction inside a cone of half-angle `deg` around unit `dir` (uniform over the cap's solid angle).
 * Writes and returns `out`; `out` may alias `dir`.
 */
export function coneDirection(dir: V3, deg: number, rnd: () => number, out: V3): V3 {
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z;
  if (deg <= 0) {
    out.x = dx;
    out.y = dy;
    out.z = dz;
    return out;
  }
  const cosMax = Math.cos((Math.min(deg, 180) * Math.PI) / 180);
  const cosT = 1 - rnd() * (1 - cosMax);
  const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
  const phi = rnd() * Math.PI * 2;

  // Orthonormal basis (a, b) perpendicular to dir, seeded from the world axis least aligned with it.
  let ax: number;
  let ay: number;
  let az: number;
  if (Math.abs(dx) <= Math.abs(dy) && Math.abs(dx) <= Math.abs(dz)) {
    ax = 0;
    ay = dz;
    az = -dy;
  } else if (Math.abs(dy) <= Math.abs(dz)) {
    ax = -dz;
    ay = 0;
    az = dx;
  } else {
    ax = dy;
    ay = -dx;
    az = 0;
  }
  const aLen = Math.hypot(ax, ay, az);
  ax /= aLen;
  ay /= aLen;
  az /= aLen;
  const bx = dy * az - dz * ay;
  const by = dz * ax - dx * az;
  const bz = dx * ay - dy * ax;

  const c = Math.cos(phi) * sinT;
  const s = Math.sin(phi) * sinT;
  out.x = dx * cosT + ax * c + bx * s;
  out.y = dy * cosT + ay * c + by * s;
  out.z = dz * cosT + az * c + bz * s;
  return out;
}

/** Ray/sphere interval for a unit direction; null when the line misses. */
function raySphere(o: V3, dir: V3, cx: number, cy: number, cz: number, r: number): readonly [number, number] | null {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  return [-b - root, -b + root];
}

/** Ray interval inside the open cylinder of radius `r` around the vertical axis through (bx, bz), clipped to y in [lo, hi]. */
function rayCylinder(
  o: V3,
  dir: V3,
  bx: number,
  bz: number,
  lo: number,
  hi: number,
  r: number,
): readonly [number, number] | null {
  const ox = o.x - bx;
  const oz = o.z - bz;
  const a = dir.x * dir.x + dir.z * dir.z;
  let t0 = -Infinity;
  let t1 = Infinity;
  if (a < EPS) {
    if (ox * ox + oz * oz > r * r) return null;
  } else {
    const b = ox * dir.x + oz * dir.z;
    const c = ox * ox + oz * oz - r * r;
    const disc = b * b - a * c;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    t0 = (-b - root) / a;
    t1 = (-b + root) / a;
  }
  if (Math.abs(dir.y) < EPS) {
    if (o.y < lo || o.y > hi) return null;
  } else {
    const s0 = (lo - o.y) / dir.y;
    const s1 = (hi - o.y) / dir.y;
    t0 = Math.max(t0, Math.min(s0, s1));
    t1 = Math.min(t1, Math.max(s0, s1));
  }
  return t0 <= t1 ? [t0, t1] : null;
}

/**
 * Distance along the ray (unit `dir`) to the first hit with an upright capsule standing on (bx, by, bz) of `height`
 * and `radius`, or null if no hit within `maxDist`. A ray starting inside the capsule hits at 0.
 */
export function rayCapsule(
  o: V3,
  dir: V3,
  maxDist: number,
  bx: number,
  by: number,
  bz: number,
  height: number,
  radius: number,
): number | null {
  const r = Math.min(radius, height / 2);
  const lo = by + r;
  const hi = by + height - r;
  const pieces = [
    rayCylinder(o, dir, bx, bz, lo, hi, r),
    raySphere(o, dir, bx, lo, bz, r),
    raySphere(o, dir, bx, hi, bz, r),
  ];
  let enter = Infinity;
  let exit = -Infinity;
  for (const p of pieces) {
    if (!p) continue;
    enter = Math.min(enter, p[0]);
    exit = Math.max(exit, p[1]);
  }
  if (exit < 0) return null;
  const t = Math.max(enter, 0);
  return t <= maxDist ? t : null;
}

/** Head = top 14 % of the body height. */
export function isHeadshot(hitY: number, baseY: number, height: number): boolean {
  return hitY >= baseY + height * (1 - HEAD_FRACTION);
}

/** Per-pellet damage at a distance: full until falloffStart, linear to 50 % at range, 0 beyond range; × headMultiplier for headshots. */
export function damageAt(def: WeaponDef, distance: number, headshot: boolean): number {
  if (distance > def.range) return 0;
  let factor = 1;
  if (distance > def.falloffStart && def.range > def.falloffStart) {
    const t = (distance - def.falloffStart) / (def.range - def.falloffStart);
    factor = 1 - (1 - FALLOFF_AT_RANGE) * t;
  }
  return def.damage * factor * (headshot ? def.headMultiplier : 1);
}
