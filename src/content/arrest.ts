import { z } from 'zod';

const positive = z.number().positive();

/**
 * Stopped and fined (backlog G15): the first level of heat is a stop, not a firefight. Officers walk up with their guns
 * down; standing still with empty hands (or sitting in a stopped car) for `holdSeconds` pays a fine and clears the heat.
 * Running for `fleeSeconds` or raising a gun turns it into level two. Distances in metres, speeds in m/s. Prices are
 * first guesses (†) for G to tune.
 */
export const ArrestRulesSchema = z
  .object({
    /** The only heat level that is offered as a stop. */
    level: z.number().int().min(1).max(5),
    /** An officer who sees the player within this range calls the stop. */
    offerRange: positive,
    /** Standing within this distance of an officer counts as waiting for them (on foot / in a car, centre to centre). */
    reachFoot: positive,
    reachCar: positive,
    /** Slower than this counts as standing still (on foot / in a car). */
    stillFoot: positive,
    stillCar: positive,
    /** Faster than this counts as running away (on foot / in a car). */
    fleeFoot: positive,
    fleeCar: positive,
    /** Seconds of uninterrupted waiting that end the stop with a fine. */
    holdSeconds: positive,
    /** Seconds of running away (added up over the stop) that turn it into level two. */
    fleeSeconds: positive,
    /** Seconds of moving about (any speed above still) while a stop is called before it counts as refused. */
    ignoreSeconds: positive,
    /** The level a refused stop becomes. */
    refusedLevel: z.number().int().min(2).max(5),
    /** Where officers stop in front of the player (on foot / beside a car). */
    approachFoot: positive,
    approachCar: positive,
    /** Officers walk (not run) the last stretch. */
    walkWithin: positive,
    walkSpeed: positive,
    /** Fine: this share of the player's cash, clamped to [fineMin, fineMax] IQD, never more than they have. */
    fineShare: z.number().min(0).max(1),
    fineMin: z.number().int().nonnegative(),
    fineMax: z.number().int().positive(),
    /** How long the "fine paid" card stays (s). */
    cardSeconds: positive,
  })
  .refine((r) => r.fineMin <= r.fineMax, 'fineMin must not exceed fineMax')
  .refine((r) => r.stillFoot < r.fleeFoot && r.stillCar < r.fleeCar, 'standing still must be slower than running');

export type ArrestRules = z.infer<typeof ArrestRulesSchema>;

export const ARREST: ArrestRules = ArrestRulesSchema.parse({
  level: 1,
  offerRange: 22,
  reachFoot: 3,
  reachCar: 5,
  stillFoot: 0.6,
  stillCar: 0.8,
  fleeFoot: 3.2,
  fleeCar: 4,
  holdSeconds: 2,
  fleeSeconds: 8,
  ignoreSeconds: 20,
  refusedLevel: 2,
  approachFoot: 1.6,
  approachCar: 2.4,
  walkWithin: 9,
  walkSpeed: 1.7,
  fineShare: 0.05,
  fineMin: 1000,
  fineMax: 25000,
  cardSeconds: 5,
});
