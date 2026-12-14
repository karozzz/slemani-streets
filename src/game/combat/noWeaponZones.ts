import { NO_WEAPON_RADIUS_M } from '../../content/combat';
import type { Landmark, ZoneFlag } from '../../content/schemas';

/** A circular no-weapon zone around a mosque, shrine or memorial (CLAUDE.md §11). */
export interface NoWeaponZone {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/** A landmark's protected circle in world metres, with the landmark it comes from. */
export interface LandmarkZone extends NoWeaponZone {
  readonly id: string;
  readonly flags: readonly ZoneFlag[];
}

const PROTECTED: ReadonlySet<ZoneFlag> = new Set<ZoneFlag>(['noWeapons', 'sacred', 'memorial']);

/**
 * The one list of protected places (no weapons, no heat, no street events, errands or fares starting there), built
 * from the landmark registry so a newly modelled mosque or memorial is protected everywhere at once.
 */
export function landmarkZones(
  landmarks: readonly Landmark[],
  toLocal: (lat: number, lon: number) => { x: number; z: number },
): LandmarkZone[] {
  const out: LandmarkZone[] = [];
  for (const l of landmarks) {
    if (!l.expected || !l.zones.some((f) => PROTECTED.has(f))) continue;
    const p = toLocal(l.expected.lat, l.expected.lon);
    out.push({ id: l.id, flags: l.zones, x: p.x, z: p.z, r: l.zoneRadius ?? NO_WEAPON_RADIUS_M });
  }
  return out;
}

/** Quiet zones for ambient features: each protected circle grown by `margin` metres, so nothing starts at its edge. */
export function quietZones(
  zones: readonly NoWeaponZone[],
  margin: number,
): Array<{ x: number; z: number; radius: number }> {
  return zones.map((zn) => ({ x: zn.x, z: zn.z, radius: zn.r + margin }));
}

/** True when (x, z) lies strictly inside any zone. */
export function insideZone(zones: readonly NoWeaponZone[], x: number, z: number): boolean {
  for (const zn of zones) {
    if (Math.hypot(zn.x - x, zn.z - z) < zn.r) return true;
  }
  return false;
}

/**
 * Distance along a ray (origin `ox, oz`, horizontal direction components `dx, dz`) to the first entry into any zone
 * circle, or `maxDist` when it never enters one within that distance. Returns 0 when the origin is already inside.
 *
 * The direction is the horizontal part of a 3D direction that is unit length in 3D, so its horizontal length can be
 * below 1 for a ray fired up or down; the result is the ray parameter (the 3D distance for such a direction). A ray
 * that only grazes a zone tangentially never enters it.
 */
export function rayZoneEntry(
  zones: readonly NoWeaponZone[],
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  maxDist: number,
): number {
  if (insideZone(zones, ox, oz)) return 0;
  const a = dx * dx + dz * dz;
  if (a < 1e-12) return maxDist;
  let best = maxDist;
  for (const zn of zones) {
    const fx = ox - zn.x;
    const fz = oz - zn.z;
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - zn.r * zn.r;
    const disc = b * b - 4 * a * c;
    if (disc <= 0) continue;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t > -1e-9 && t < best) best = Math.max(0, t);
  }
  return best;
}

/**
 * The largest radius (up to `radius`) of a circle around (x, z) that stays clear of every zone; 0 from inside one.
 * Used so noise, panic and witnesses from a shot never reach into a zone.
 */
export function radiusOutsideZones(zones: readonly NoWeaponZone[], x: number, z: number, radius: number): number {
  let r = radius;
  for (const zn of zones) {
    r = Math.min(r, Math.hypot(zn.x - x, zn.z - z) - zn.r);
    if (r <= 0) return 0;
  }
  return r;
}
