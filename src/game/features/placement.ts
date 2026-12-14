import type { FeatureHost } from './host';

/** A feature object waiting to be put on the pavement near its guessed position. */
export interface Placeable {
  readonly guess: { readonly x: number; readonly z: number };
  x: number;
  y: number;
  z: number;
  placed: boolean;
}

/** Seconds between placement attempts (each scans the loaded pavements). */
export const PLACE_INTERVAL = 0.5;

/**
 * Puts every unplaced item whose guess is within `range` of the player on the closest pavement within
 * `snapRadius`, once the area around it is fully streamed in (so the closest pavement really is the closest).
 * Items without any pavement nearby stay unplaced and are tried again later.
 */
export function placeNear(
  items: readonly Placeable[],
  host: FeatureHost,
  px: number,
  pz: number,
  range: number,
  snapRadius: number,
  skip: (index: number) => boolean,
): void {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.placed || skip(i)) continue;
    if (Math.hypot(it.guess.x - px, it.guess.z - pz) > range) continue;
    if (!host.settled(it.guess.x, it.guess.z)) continue;
    const p = host.pavement(it.guess.x, it.guess.z, snapRadius);
    if (!p) continue;
    it.x = p.x;
    it.y = p.y;
    it.z = p.z;
    it.placed = true;
  }
}
