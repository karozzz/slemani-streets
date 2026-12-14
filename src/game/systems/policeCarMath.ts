import type { PoliceCarRules } from '../../content/policeCars';

/** What a patrol car does: follow the player's road, head for where they will be, block a road, or drive off. */
export type PoliceRole = 'tail' | 'cutoff' | 'block' | 'leave';

/** Pursuer roles for a heat level: tail and cut-off alternate, starting with a tail. Pure. */
export function pursuerRoles(level: number, r: PoliceCarRules, out: PoliceRole[]): PoliceRole[] {
  out.length = 0;
  const n = r.pursuers[Math.max(0, Math.min(5, Math.round(level)))] ?? 0;
  for (let i = 0; i < n; i++) out.push(i % 2 === 0 ? 'tail' : 'cutoff');
  return out;
}

/**
 * Pursuit speed (m/s): `player × speedFactor + speedBonus`, capped at `maxSpeed`, and never below `approach` while
 * the car is farther than `close` (a car 200 m away does not crawl toward a player who stopped). Pure.
 */
export function pursuitSpeed(playerSpeed: number, distance: number, r: PoliceCarRules): number {
  const match = Math.min(r.maxSpeed, Math.max(0, playerSpeed) * r.speedFactor + r.speedBonus);
  return distance > r.close ? Math.max(match, Math.min(r.approach, r.maxSpeed)) : match;
}

/**
 * Whether a patrol car may appear at (x, z) for a player at (px, pz) facing (hx, hz) (a unit vector, or 0,0 when the
 * heading is unknown): inside the spawn band and outside the view cone, so cars never pop up in sight. Pure.
 */
export function spawnAllowed(
  px: number,
  pz: number,
  hx: number,
  hz: number,
  x: number,
  z: number,
  r: PoliceCarRules,
): boolean {
  const dx = x - px;
  const dz = z - pz;
  const d = Math.hypot(dx, dz);
  if (d < r.spawnMin || d > r.spawnMax) return false;
  return (dx * hx + dz * hz) / d < r.spawnViewCos;
}

/**
 * Lateral centres (m from the road centreline, + = right) of the cars of a roadblock across a road `width` wide with
 * `lanes` lanes each way, each car `carLength` long parked across it at a kerb. Two cars (one per side) only when each
 * still leaves the inner lane of its side free for a car `carWidth` wide (the road's centre may be a median, so the
 * free path must be a lane, not the middle); else one car at the right kerb when the other side stays open (`gap`);
 * else null. Pure.
 */
export function roadblockLaterals(
  width: number,
  lanes: number,
  carLength: number,
  carWidth: number,
  gap: number,
): readonly number[] | null {
  const w = width / 2;
  const innerLane = width / (4 * Math.max(1, lanes));
  if (w - carLength >= innerLane + carWidth / 2 + 0.2 && w - carLength >= gap / 2) {
    return [-w + carLength / 2, w - carLength / 2];
  }
  if (width - carLength >= gap) return [w - carLength / 2];
  return null;
}

/** The free width a roadblock built from `roadblockLaterals` leaves on a road `width` wide. Pure. */
export function roadblockGap(width: number, carLength: number, laterals: readonly number[]): number {
  return width - laterals.length * carLength;
}
