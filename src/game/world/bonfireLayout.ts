import type { BonfireConfig } from '../../content/bonfire';
import type { TierId } from '../../engine/render/QualityTiers';
import { hash2i } from './terrainTint';

export interface Placement {
  readonly x: number;
  readonly z: number;
  /** Stable pseudo-random value in [0, 1) for this item (size, tilt, flicker phase). */
  readonly r: number;
}

/** Items spread evenly round a circle of `radius` (the first one at angle `phase`), each with its own random. */
export function ringPlacements(count: number, radius: number, phase: number, salt: number): Placement[] {
  const out: Placement[] = [];
  for (let i = 0; i < count; i++) {
    const a = phase + (i / count) * Math.PI * 2;
    out.push({ x: Math.cos(a) * radius, z: Math.sin(a) * radius, r: hash2i(i, salt) });
  }
  return out;
}

/** Flame tongues of one layer: one at the centre when the layer has a single tongue, otherwise a ring of them. */
export function tonguePlacements(layer: BonfireConfig['flames']['layers'][number], salt: number): Placement[] {
  if (layer.count === 1) return [{ x: 0, z: 0, r: hash2i(0, salt) }];
  return ringPlacements(layer.count, layer.spread, hash2i(salt, 7) * Math.PI, salt);
}

/** Embers drawn at a quality tier. */
export function emberCount(config: BonfireConfig, tier: TierId): number {
  return config.embers.count[tier];
}
