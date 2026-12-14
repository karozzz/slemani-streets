import { z } from 'zod';

const positive = z.number().positive();
const unit = z.number().min(0).max(1);
const shade = z.number().min(0).max(1);

/**
 * Vehicle condition (backlog G09): every number of car damage in one place. Condition runs 100 (new) to 0 (dead).
 * Loss per crash = `perKmh2 × (speed lost − threshold)²`, scaled by `(referenceMass / mass)^massExponent` so a heavy
 * car shrugs off what wrecks a light one. With the sedan: 11 km/h costs nothing, 30 km/h about −7, 60 km/h about −48,
 * a 90 km/h head-on writes the car off (−125).
 */
export const VehicleDamageSchema = z.object({
  /** Speed lost in one crash (km/h) below which nothing is lost: parking bumps, kerbs, a nudge in a jam. */
  thresholdKmh: z.number().nonnegative(),
  /** Condition points per (km/h above the threshold)². */
  perKmh2: positive,
  /** Steps of one crash closer together than this (s) are merged, so a crash spread over two steps costs the same. */
  crashGapSeconds: positive,
  /** Mass (kg) whose cars take the loss as stated, and how strongly mass scales it. */
  referenceMass: positive,
  massExponent: z.number().nonnegative(),
  /**
   * Stages, worst last; a car is in the first stage whose `below` its condition is under. `speedShare` caps the top
   * speed at that share of the class's; `speedCapKmh` caps it outright (limp home); `power` scales the pull.
   */
  stages: z
    .array(
      z.object({
        id: z.enum(['worn', 'failing', 'limping']),
        below: z.number().min(0).max(100),
        power: unit,
        speedShare: unit.optional(),
        speedCapKmh: positive.optional(),
        /** Engine smoke puffs per second and their shade (1 = the light tyre-smoke grey, lower is darker). */
        smokeRate: z.number().nonnegative(),
        smokeShade: shade,
        sputter: z.boolean(),
        hazards: z.boolean(),
      }),
    )
    .min(1),
  /** A sputter: the engine cuts to `power` for `seconds`, every `minGap`–`maxGap` seconds. */
  sputter: z.object({ minGap: positive, maxGap: positive, seconds: positive, power: unit }),
  /** Once per car: a roadside patch brings a car under `to` back to it, after `seconds` at the bonnet. */
  patch: z.object({ to: z.number().min(1).max(100), seconds: positive, reachM: positive }),
  /** Cars taken out of traffic start between these conditions. */
  takenCondition: z.tuple([z.number().min(1).max(100), z.number().min(1).max(100)]),
  /** The driver is hurt by a crash costing at least `fromLoss`: `perPoint` health per point above it, never below `floor`. */
  driverInjury: z.object({ fromLoss: z.number().nonnegative(), perPoint: z.number().nonnegative(), floor: positive }),
});
export type VehicleDamage = z.infer<typeof VehicleDamageSchema>;

export const VEHICLE_DAMAGE: VehicleDamage = VehicleDamageSchema.parse({
  thresholdKmh: 11,
  perKmh2: 0.02,
  crashGapSeconds: 0.25,
  referenceMass: 1250,
  massExponent: 0.5,
  stages: [
    {
      id: 'worn',
      below: 60,
      power: 1,
      speedShare: 0.9,
      smokeRate: 4,
      smokeShade: 0.85,
      sputter: false,
      hazards: false,
    },
    {
      id: 'failing',
      below: 30,
      power: 0.67,
      speedShare: 0.9,
      smokeRate: 10,
      smokeShade: 0.22,
      sputter: true,
      hazards: false,
    },
    {
      id: 'limping',
      below: 10,
      power: 0.5,
      speedCapKmh: 25,
      smokeRate: 12,
      smokeShade: 0.15,
      sputter: true,
      hazards: true,
    },
  ],
  sputter: { minGap: 0.8, maxGap: 2.4, seconds: 0.18, power: 0.1 },
  patch: { to: 35, seconds: 4, reachM: 1.8 },
  takenCondition: [70, 100],
  driverInjury: { fromLoss: 20, perPoint: 0.4, floor: 5 },
});
