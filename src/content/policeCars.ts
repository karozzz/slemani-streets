import { z } from 'zod';

const positive = z.number().positive();
const rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

/**
 * Police cars and roadblocks (backlog G14): kinematic patrol cars on the traffic lane graph. Distances in metres,
 * speeds in m/s, accelerations in m/s², times in seconds. Values marked † in the backlog are first guesses for tuning.
 */
export const PoliceCarRulesSchema = z
  .object({
    /** Pursuing cars per heat level (index = level 0–5). */
    pursuers: z.array(z.number().int().min(0).max(4)).length(6),
    /** From this heat level two cars block an arterial ahead of a driving player. */
    blockFrom: z.number().int().min(1).max(5),
    /** Cars come only while no officer on foot is this close, unless the player drives. */
    officerNearby: positive,
    /** Spawn band around the player, and never inside this cone (cosine) of where the player faces. */
    spawnMin: positive,
    spawnMax: positive,
    spawnViewCos: z.number().min(-1).max(1),
    /** Pursuit speed: min(player × factor + bonus, max); never below `approach` while farther than `close`. */
    speedFactor: positive,
    speedBonus: z.number().nonnegative(),
    maxSpeed: positive,
    approach: positive,
    close: positive,
    accel: positive,
    brake: positive,
    /** Sideways grip a pursuer takes corners with (traffic uses less). */
    turnLateralAccel: positive,
    /** Where a tail and a cut-off aim: the player's position this many seconds ahead. */
    tailLead: z.number().nonnegative(),
    cutoffLead: z.number().nonnegative(),
    /** Turn back (three-point turn) when the aim is behind (cosine) and farther than `turnBackMin`; then wait. */
    turnBackCos: z.number().min(-1).max(1),
    turnBackMin: positive,
    turnBackCooldown: positive,
    /** A patrol car within this range with a clear line sees the player; checked this often. */
    sightRange: positive,
    sightInterval: positive,
    /** A car stopped this close to a stopped player lets this many officers out. */
    doorRange: positive,
    doors: z.number().int().min(0).max(4),
    /** Cars driving off after the heat is gone vanish beyond this; any car this far from the player is dropped. */
    leaveDistance: positive,
    lostDistance: positive,
    /** Roadblock: on a road class at most this (0 trunk … 2 secondary), this far ahead (cosine of the cone). */
    blockMaxClass: z.number().int().min(0).max(7),
    blockMin: positive,
    blockMax: positive,
    blockAheadCos: z.number().min(-1).max(1),
    /** The free width a roadblock always leaves (a car fits). */
    blockGap: positive,
    /** A block is lifted after this long or once the player is this far past it; seconds between searches. */
    blockSeconds: positive,
    blockPassed: positive,
    blockSearchEvery: positive,
    /** Traffic this far ahead of a siren pulls over and slows; pursuers keep this far left of their lane. */
    yieldReach: positive,
    yieldSpeed: positive,
    yieldShift: positive,
    chaseShift: positive,
    /** A crash at this player speed or more with a patrol car is assault on an officer. */
    rammedSpeed: positive,
    /** Light bar flashes per second (each side). */
    flashHz: positive,
    /** Cars kept at once (pursuers, blockers and cars driving off). */
    capacity: z.number().int().min(1).max(8),
    /** Fictional livery: body and stripe (nothing like a real force; for G). Light bar lens colours. */
    body: rgb,
    stripe: rgb,
    lensA: rgb,
    lensB: rgb,
  })
  .refine((r) => r.spawnMin < r.spawnMax && r.blockMin < r.blockMax, 'bands must be ordered');

export type PoliceCarRules = z.infer<typeof PoliceCarRulesSchema>;

export const POLICE_CARS: PoliceCarRules = PoliceCarRulesSchema.parse({
  pursuers: [0, 1, 2, 2, 3, 4],
  blockFrom: 3,
  officerNearby: 100,
  spawnMin: 180,
  spawnMax: 260,
  spawnViewCos: 0.5,
  speedFactor: 1.08,
  speedBonus: 3,
  maxSpeed: 42,
  approach: 17,
  close: 40,
  accel: 6,
  brake: 10,
  turnLateralAccel: 7,
  tailLead: 1,
  cutoffLead: 4,
  turnBackCos: -0.3,
  turnBackMin: 30,
  turnBackCooldown: 8,
  sightRange: 90,
  sightInterval: 0.25,
  doorRange: 30,
  doors: 2,
  leaveDistance: 160,
  lostDistance: 420,
  blockMaxClass: 2,
  blockMin: 250,
  blockMax: 400,
  blockAheadCos: 0.7,
  blockGap: 3,
  blockSeconds: 90,
  blockPassed: 60,
  blockSearchEvery: 1,
  yieldReach: 45,
  yieldSpeed: 3,
  yieldShift: 1.4,
  chaseShift: 0.6,
  rammedSpeed: 4,
  flashHz: 2.5,
  capacity: 8,
  body: [0.1, 0.42, 0.45],
  stripe: [0.98, 0.55, 0.08],
  lensA: [1, 0.12, 0.1],
  lensB: [0.12, 0.35, 1],
});
