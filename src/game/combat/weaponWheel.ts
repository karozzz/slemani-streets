import { WEAPONS, type WeaponId } from '../../content/combat';

/**
 * Wheel segments, one per weapon in slot order (fists first, at the top), going clockwise. Fixed, so a segment
 * never moves when the player owns more or fewer weapons.
 */
export const WHEEL_WEAPONS: readonly WeaponId[] = [...WEAPONS].sort((a, b) => a.slot - b.slot).map((w) => w.id);

/**
 * The segment a pointer direction falls in, or −1 inside the dead zone. (x, y) is in screen axes (y down) and
 * normalized so the rim is length 1; segment 0 is centred straight up and the rest follow clockwise.
 */
export function wheelSegment(x: number, y: number, count: number, deadZone: number): number {
  if (count <= 0 || !(Math.hypot(x, y) >= deadZone)) return -1;
  const turn = Math.atan2(x, -y) / (2 * Math.PI);
  return ((Math.round(turn * count) % count) + count) % count;
}

/** Adds a pointer move to an accumulated direction, kept inside the rim (`radius`) so turning back is quick. */
export function accumulatePointer(
  at: { x: number; y: number },
  dx: number,
  dy: number,
  radius: number,
): { x: number; y: number } {
  const x = at.x + dx;
  const y = at.y + dy;
  const len = Math.hypot(x, y);
  return len > radius ? { x: (x / len) * radius, y: (y / len) * radius } : { x, y };
}
