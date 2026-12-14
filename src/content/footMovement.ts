import { z } from 'zod';

/** On-foot movement feel: acceleration, air control, jump forgiveness and body turn rate. Target paces live in PLAYER_BALANCE. */
export const FootMovementSchema = z.object({
  /** Horizontal acceleration on the ground towards the target velocity (m/s²). */
  groundAccel: z.number().positive(),
  /** Deceleration on the ground when there is no input, or the player is knocked out (m/s²). */
  groundDecel: z.number().positive(),
  /** Acceleration on the ground when the target opposes the current velocity (m/s²). */
  turnAroundAccel: z.number().positive(),
  /**
   * Sprint-turn skid: turning more than `skidAngle` (rad) away from the velocity above `skidUntilSpeed` (m/s) brakes
   * straight along the old line at `skidDecel` (m/s²), the body still facing it, before the normal turn takes over.
   */
  skidAngle: z.number().min(0).max(Math.PI),
  skidUntilSpeed: z.number().positive(),
  skidDecel: z.number().positive(),
  /** Air steering acceleration (m/s²); the air never bleeds speed off. */
  airAccel: z.number().positive(),
  /** Seconds after leaving the ground during which a jump is still allowed. */
  coyoteTime: z.number().nonnegative(),
  /** Seconds a jump press is remembered while waiting to touch down. */
  jumpBuffer: z.number().nonnegative(),
  /** Body turn rate (rad/s) at or below `turnSlowSpeed`. */
  walkTurnRate: z.number().positive(),
  /** Body turn rate (rad/s) at or above `turnFastSpeed`. */
  sprintTurnRate: z.number().positive(),
  /** Speed (m/s) up to which the walking turn rate applies. */
  turnSlowSpeed: z.number().nonnegative(),
  /** Speed (m/s) from which the sprint turn rate applies. */
  turnFastSpeed: z.number().positive(),
  /** Capsule height (m) while crouched; must stay above twice the capsule radius. */
  crouchHeight: z.number().min(0.7),
  /** Standing capsule height (m) the player needs overhead room for to stand up. */
  standHeight: z.number().positive(),
  /**
   * Rise or drop (m per m walked) above which a grounded step counts as a stair snap (autostep / snap to ground)
   * rather than a slope: the drawn body eases over it instead of popping.
   */
  stepSnapGrade: z.number().positive(),
  /** Rate (1/s) at which the drawn body catches up with a stair snap (about 0.15 s for 90 %). */
  stepEaseRate: z.number().positive(),
  /** Most height (m) the drawn body may trail the capsule by over a run of stairs. */
  stepLagMax: z.number().positive(),
});
export type FootMovement = z.infer<typeof FootMovementSchema>;

export const FOOT_MOVEMENT: FootMovement = FootMovementSchema.parse({
  groundAccel: 24,
  groundDecel: 30,
  turnAroundAccel: 48,
  skidAngle: 1.3,
  skidUntilSpeed: 4.6,
  skidDecel: 22,
  airAccel: 6,
  coyoteTime: 0.12,
  jumpBuffer: 0.15,
  walkTurnRate: 14,
  sprintTurnRate: 9,
  turnSlowSpeed: 4.2,
  turnFastSpeed: 6.8,
  crouchHeight: 1.15,
  standHeight: 1.75,
  stepSnapGrade: 0.8,
  stepEaseRate: 16,
  stepLagMax: 0.4,
});
