import { z } from 'zod';

const pos = z.number().finite().positive();
const fraction = z.number().finite().gt(0).lt(1);

/** Weapon wheel (GDD §6.4, §7): hold to open, point at a weapon, let go to take it; the world slows meanwhile. */
export const WeaponWheelSchema = z.object({
  /** Game speed while the wheel is open (1 = normal). */
  slowScale: fraction,
  /** Real seconds the slow-down (and the return to normal) eases over. */
  easeSeconds: pos,
  /** Pointer travel (fraction of `pointerRadiusPx` or of full stick tilt) under which nothing is pointed at. */
  deadZone: fraction,
  /** Mouse movement (px) that reaches the wheel's rim; the pointer never goes further, so turning back is quick. */
  pointerRadiusPx: pos,
  /** Touch drag (px) from where the weapon button was pressed that reaches the rim. */
  touchRadiusPx: pos,
  /** Holding the weapon button this long (ms) opens the wheel; a shorter tap still steps to the next weapon. */
  longPressMs: pos,
  /** The controller's RB held this long (s) opens the wheel; a shorter tap still steps to the next weapon. */
  padHoldSeconds: pos,
});

export type WeaponWheelTuning = z.infer<typeof WeaponWheelSchema>;

export const WEAPON_WHEEL: WeaponWheelTuning = WeaponWheelSchema.parse({
  slowScale: 0.2,
  easeSeconds: 0.15,
  deadZone: 0.3,
  pointerRadiusPx: 140,
  touchRadiusPx: 70,
  longPressMs: 300,
  padHoldSeconds: 0.22,
});
