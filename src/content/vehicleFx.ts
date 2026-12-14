import { z } from 'zod';

const positive = z.number().positive();
const unit = z.number().min(0).max(1);

/**
 * Driving effects tunables: tyre skid marks and smoke, and the visual body roll/pitch layered on top of the
 * physics (the raycast chassis barely rolls, so the body mesh leans a little more to sell weight transfer).
 */
export const VehicleFxSchema = z.object({
  skid: z.object({
    /** Mark segments kept in the ring buffer (oldest are overwritten). */
    segments: z.number().int().min(16).max(4096),
    /** Mark width (m) — about a tyre's tread. */
    width: positive,
    /** Mark opacity at full intensity. */
    opacity: unit,
    /** Wheel skid intensity (0..1) above which a mark is laid. */
    markThreshold: unit,
    /** A new segment starts once the wheel has moved this far (m). */
    segmentLength: positive,
    /** Height above the contact point (m), so the mark does not fight the road surface. */
    lift: positive,
  }),
  smoke: z.object({
    /** Pooled smoke puffs. */
    puffs: z.number().int().min(4).max(512),
    /** Wheel skid intensity above which tyre smoke appears. */
    threshold: unit,
    /** Puffs per second per wheel at full intensity. */
    rate: positive,
    /** Seconds a puff lives. */
    life: positive,
    /** Puff radius (m) at birth and at the end of its growth. */
    startSize: positive,
    endSize: positive,
    /** Rise speed (m/s). */
    rise: z.number().nonnegative(),
    /** Share of the car's velocity a new puff inherits (it is then slowed by drag). */
    inherit: unit,
    /** Velocity drag (1/s). */
    drag: z.number().nonnegative(),
    opacity: unit,
  }),
  body: z.object({
    /** Extra visual body roll (deg) per g of lateral acceleration (outward in a turn). */
    rollPerG: z.number().nonnegative(),
    /** Extra visual pitch (deg) per g of longitudinal acceleration (nose dives under braking, squats on throttle). */
    pitchPerG: z.number().nonnegative(),
    /** Largest visual roll / pitch (deg). */
    maxRollDeg: positive,
    maxPitchDeg: positive,
    /** Spring stiffness (1/s²) and damping ratio of the lean, so the body settles with a little overshoot. */
    stiffness: positive,
    damping: positive,
  }),
});
export type VehicleFx = z.infer<typeof VehicleFxSchema>;

export const VEHICLE_FX: VehicleFx = VehicleFxSchema.parse({
  skid: { segments: 768, width: 0.19, opacity: 0.55, markThreshold: 0.35, segmentLength: 0.35, lift: 0.025 },
  smoke: {
    puffs: 72,
    threshold: 0.66,
    rate: 9,
    life: 1.5,
    startSize: 0.25,
    endSize: 1.4,
    rise: 0.5,
    inherit: 0.25,
    drag: 1.6,
    opacity: 0.22,
  },
  body: {
    rollPerG: 2.6,
    pitchPerG: 1.6,
    maxRollDeg: 4,
    maxPitchDeg: 2.5,
    stiffness: 140,
    damping: 0.55,
  },
});
