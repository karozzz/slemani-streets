import { z } from 'zod';

/** On-foot camera and body tunables (ADR-012). */
export const CameraTuningSchema = z.object({
  /** Recoil kick recovers exponentially at this rate (1/s); the stored look pitch is never changed by it. */
  recoilRecoverRate: z.number().positive(),
  /** Largest recoil offset the view can hold (deg). */
  recoilMaxDeg: z.number().positive(),
  /** Turn rate (rad/s) of the body while it swings round to face the camera (aiming, first person). */
  faceTurnRate: z.number().positive(),
});
export type CameraTuning = z.infer<typeof CameraTuningSchema>;

export const CAMERA_TUNING: CameraTuning = CameraTuningSchema.parse({
  recoilRecoverRate: 9,
  recoilMaxDeg: 25,
  faceTurnRate: 22,
});

const ShoulderViewSchema = z.object({
  /** Distance behind the pivot (m). */
  distance: z.number().positive(),
  /** Sideways offset to the right of the head (m). */
  shoulder: z.number().nonnegative(),
  /** Pivot height above the feet (m). */
  height: z.number().positive(),
  /** Vertical field of view (deg). */
  fov: z.number().min(20).max(110),
});

/** Third-person orbit / over-the-shoulder camera on foot (`engine/render/OrbitCamera`). */
export const OrbitTuningSchema = z.object({
  recoilRecoverRate: z.number().positive(),
  /** Largest recoil offset (rad). */
  recoilMax: z.number().positive(),
  free: ShoulderViewSchema,
  aim: ShoulderViewSchema,
  /** First person: eye height, how far in front of the face, field of view free / aiming (deg). */
  eye: z.object({
    height: z.number().positive(),
    ahead: z.number().nonnegative(),
    fov: z.number().min(20).max(110),
    aimFov: z.number().min(20).max(110),
  }),
  /** Indoors the camera stays close so it doesn't end up outside the room (m). */
  indoorDistance: z.number().positive(),
  /** How much lower the camera sits while crouched (m). */
  crouchDrop: z.number().nonnegative(),
  /** Look pitch limits (rad). */
  pitchMin: z.number().max(0),
  pitchMax: z.number().min(0),
  /** Rate (1/s) of the free ↔ aim blend. */
  aimRate: z.number().positive(),
  /** Pivot follow rates (1/s): fast horizontally, softer vertically (stairs, curbs, jumps). */
  followRate: z.number().positive(),
  followRateVertical: z.number().positive(),
  /**
   * Wall avoidance: rays this far apart (m) around the view line keep the near plane out of walls; the camera
   * pulls in at once and eases back out at `easeOutRate` (1/s) so it doesn't pop back and forth past poles.
   */
  probeRadius: z.number().nonnegative(),
  /** Gap kept between the camera and what it hit (m). */
  wallMargin: z.number().nonnegative(),
  /** Hard gap (m): inside the wall margin the camera glides in at `pullInRate` (1/s) but never closer than this. */
  nearMargin: z.number().nonnegative(),
  pullInRate: z.number().positive(),
  easeOutRate: z.number().positive(),
  /** Seconds after the last nearer hit before easing out starts (no jitter on flickering probes). */
  easeOutDelay: z.number().nonnegative(),
  /** Closer than this (m) to the head the player's body is hidden (no view inside the head). */
  hideDistance: z.number().nonnegative(),
  /** Getting out of a car the view glides from the chase camera to the orbit over this long (s). */
  blendInTime: z.number().nonnegative(),
  /** Speed feel: between `sprintFrom` and `sprintTo` m/s the view widens by `sprintFov` deg and backs off. */
  sprintFrom: z.number().nonnegative(),
  sprintTo: z.number().positive(),
  sprintFov: z.number().nonnegative(),
  sprintDistance: z.number().nonnegative(),
  /** Rate (1/s) the speed feel follows the measured speed. */
  speedRate: z.number().positive(),
  /**
   * Looking over things: when something taller than `liftMinObstacle` (m above the feet — a car roof, a low wall)
   * sits less than `liftClearance` m under the camera, the camera rises until it has that clearance (at most
   * `liftMax` m, never into a ceiling), rising at `liftRiseRate` and settling back at `liftFallRate` (1/s).
   */
  liftMinObstacle: z.number().nonnegative(),
  liftClearance: z.number().positive(),
  liftMax: z.number().nonnegative(),
  liftRiseRate: z.number().positive(),
  liftFallRate: z.number().positive(),
});
export type OrbitTuningContent = z.infer<typeof OrbitTuningSchema>;

export const ORBIT_TUNING: OrbitTuningContent = OrbitTuningSchema.parse({
  recoilRecoverRate: CAMERA_TUNING.recoilRecoverRate,
  recoilMax: (CAMERA_TUNING.recoilMaxDeg * Math.PI) / 180,
  free: { distance: 3.9, shoulder: 0.5, height: 1.6, fov: 62 },
  aim: { distance: 1.75, shoulder: 0.62, height: 1.58, fov: 48 },
  eye: { height: 1.62, ahead: 0.12, fov: 72, aimFov: 55 },
  indoorDistance: 2.1,
  crouchDrop: 0.45,
  pitchMin: -1.2,
  pitchMax: 0.75,
  aimRate: 12,
  followRate: 22,
  followRateVertical: 10,
  probeRadius: 0.18,
  wallMargin: 0.3,
  nearMargin: 0.1,
  pullInRate: 18,
  easeOutRate: 2.5,
  easeOutDelay: 0.35,
  hideDistance: 0.75,
  blendInTime: 0.6,
  sprintFrom: 4.6,
  sprintTo: 6.8,
  sprintFov: 6,
  sprintDistance: 0.35,
  speedRate: 3,
  liftMinObstacle: 0.6,
  liftClearance: 0.85,
  liftMax: 0.8,
  liftRiseRate: 12,
  liftFallRate: 3,
});
