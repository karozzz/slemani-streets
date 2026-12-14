import { z } from 'zod';

const pos = z.number().finite().positive();

/** Weapon swap timing (render only; firing and reload timing live in the combat content). */
export const WeaponSwapSchema = z.object({
  /** Seconds for the old gun to lower out of use, then for the new one to raise. */
  lowerTime: pos,
  raiseTime: pos,
  /** Time scale while the aim button is held (>= 1): the swap finishes faster. */
  aimSpeedUp: z.number().finite().min(1),
});

export type WeaponSwapTuning = z.infer<typeof WeaponSwapSchema>;

export const WEAPON_SWAP: WeaponSwapTuning = WeaponSwapSchema.parse({
  lowerTime: 0.12,
  raiseTime: 0.18,
  aimSpeedUp: 2.5,
});
