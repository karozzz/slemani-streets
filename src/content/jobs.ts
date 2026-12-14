import { z } from 'zod';
import { MAP_PLACES } from './map';

/**
 * Repeatable side jobs (FEATURE_GAP #8, ADR-036): a taxi shift and a kulicha (bakery box) delivery run, started from
 * the phone's Jobs app. Fares are generic adults (never children, never real people); destinations are map places
 * except mosques and the memorial (no-weapon, no-heat, no-errand places, CLAUDE.md §11). Every number is validated.
 */

export const JobKindSchema = z.enum(['taxi', 'delivery', 'tea', 'bread', 'guest']);
export type JobKind = z.infer<typeof JobKindSchema>;
export const JOB_KINDS: readonly JobKind[] = JobKindSchema.options;

/** Drop-run kinds (a chain of timed drops); the rest are rides (a fare in the car). */
export type RunKind = 'delivery' | 'tea' | 'bread';
export function isRunKind(kind: JobKind): kind is RunKind {
  return kind === 'delivery' || kind === 'tea' || kind === 'bread';
}

const Range = z
  .tuple([z.number().positive(), z.number().positive()])
  .refine(([a, b]) => a <= b, 'range must be ascending');

const DropRun = z.object({
  drops: z.number().int().positive(),
  /** Drops count only on foot (a tray of tea glasses is not carried in a car). */
  footOnly: z.boolean(),
  /** Distance (m) of each drop from the previous point (the start, then the last drop). */
  legRange: Range,
  /** Drop within this distance (m) on foot; in a car stopped below `stopSpeed` (m/s). */
  reach: z.number().positive(),
  stopSpeed: z.number().positive(),
  /** Time per drop: leg distance / pace (m/s) + grace (s). */
  pace: z.number().positive(),
  grace: z.number().positive(),
  /** IQD per drop and for arriving in time. */
  dropPay: z.number().int().positive(),
  onTimeBonus: z.number().int().nonnegative(),
});

export const JOB_TUNING = z
  .object({
    /** Directions tried for a pavement spot before a spawn is retried later. */
    attempts: z.number().int().positive(),
    /** A pavement point must be within this many metres of the chosen spot. */
    snapRadius: z.number().positive(),
    /** Far targets are snapped to pavement once the area is streamed in; this is the jitter (m) of each retry. */
    jitterM: z.number().positive(),
    resolveRetries: z.number().int().positive(),
    /** Pavement search radius (m) when a far target is snapped, and seconds between snap attempts. */
    resolveRadius: z.number().positive(),
    resolveSeconds: z.number().positive(),
    /** Targets nearer than this (m) to the player are snapped once their area is streamed in. */
    resolveDistance: z.number().positive(),
    /** Seconds between objective updates for the UI, and the distance rounding step (m). */
    reportSeconds: z.number().positive(),
    reportStepM: z.number().positive(),
    /** Feet or wheels this far above or below a spot (m) are on another level. */
    levelTolerance: z.number().positive(),
    /** Marker height above the ground (m). */
    markerLift: z.number().positive(),
    /** Retry delay (s) after a spawn found no pavement. */
    retrySeconds: z.number().positive(),
    /** The daily-goal bonus note waits this long (s) so the last job's pay note is read first. */
    dailyNoteDelay: z.number().positive(),
    taxi: z.object({
      /** Seconds after the shift starts (driving) until the first fare, and between fares. */
      firstFare: z.number().positive(),
      nextFare: Range,
      /** Distance (m) from the player at which a fare waits. */
      fareSpawn: Range,
      /** A fare gets in when the car is this close (m) and stopped for `holdSeconds`. */
      pickupReach: z.number().positive(),
      stopSpeed: z.number().positive(),
      holdSeconds: z.number().positive(),
      /** Straight-line distance (m) to a destination place; the fallback pavement point range. */
      destRange: Range,
      fallbackRange: Range,
      /** Drop the fare within this distance (m) of the destination's pavement. */
      arriveReach: z.number().positive(),
      /** A waiting fare leaves after this many seconds or when the player is this far (m) away. */
      fareWaitSeconds: z.number().positive(),
      fareGiveUpDistance: z.number().positive(),
      /** IQD: base plus per kilometre of straight-line distance, rounded to `payStep`. */
      basePay: z.number().int().positive(),
      perKm: z.number().int().positive(),
      payStep: z.number().int().positive(),
      /** Tip: up to this share of the fare. Full below `tipFastRatio` of the expected time, none at the expected time. */
      tipMax: z.number().min(0).max(1),
      tipFastRatio: z.number().positive().max(1),
      /** Expected straight-line speed (m/s) and slack on the expected time. */
      expectedSpeed: z.number().positive(),
      slack: z.number().min(1),
    }),
    delivery: DropRun,
    /** Tea glasses on a tray from the tea spot to nearby shops: on foot only, short legs, a tight clock. */
    tea: DropRun,
    /** Warm bread / kleicha round from the bakery: longer legs, more drops. */
    bread: DropRun,
    /** Drive one guest to a city landmark; pays `payFactor` times a fare. */
    guest: z.object({ destRange: Range, payFactor: z.number().min(1) }),
    /**
     * Tea and bread drops go to real stops (tea stalls, shops, markets) this far (m) from the last point, else to a
     * pavement point; the bread round first fetches the bread at the nearest bakery within `bakeryMax` (m).
     */
    stops: z.object({ tea: Range, bread: Range, bakeryMax: z.number().positive() }),
  })
  .parse({
    attempts: 8,
    snapRadius: 14,
    jitterM: 50,
    resolveRetries: 4,
    resolveRadius: 40,
    resolveSeconds: 0.5,
    resolveDistance: 200,
    reportSeconds: 0.5,
    reportStepM: 5,
    levelTolerance: 3,
    markerLift: 2.25,
    retrySeconds: 2,
    dailyNoteDelay: 3.5,
    taxi: {
      firstFare: 2,
      nextFare: [5, 10],
      fareSpawn: [80, 220],
      pickupReach: 8,
      stopSpeed: 1.5,
      holdSeconds: 1,
      destRange: [500, 2500],
      fallbackRange: [600, 1500],
      arriveReach: 15,
      fareWaitSeconds: 150,
      fareGiveUpDistance: 450,
      basePay: 500,
      perKm: 750,
      payStep: 25,
      tipMax: 0.5,
      tipFastRatio: 0.6,
      expectedSpeed: 9,
      slack: 1.3,
    },
    delivery: {
      drops: 3,
      legRange: [250, 900],
      reach: 6,
      stopSpeed: 1.5,
      pace: 4,
      grace: 45,
      dropPay: 400,
      onTimeBonus: 200,
      footOnly: false,
    },
    tea: {
      drops: 3,
      legRange: [60, 220],
      reach: 4,
      stopSpeed: 1.5,
      pace: 2.6,
      grace: 20,
      dropPay: 250,
      onTimeBonus: 150,
      footOnly: true,
    },
    bread: {
      drops: 4,
      legRange: [300, 1100],
      reach: 6,
      stopSpeed: 1.5,
      pace: 5,
      grace: 40,
      dropPay: 450,
      onTimeBonus: 250,
      footOnly: false,
    },
    guest: { destRange: [400, 4500], payFactor: 1.6 },
    stops: { tea: [60, 650], bread: [250, 1500], bakeryMax: 1500 },
  });

/**
 * Neighbourhood bakeries (samun and naan ovens) where the bread round loads up. Generic, unnamed; lat/lon GUESSES
 * snapped to the nearest pavement, each off the protected zones (the director skips any that falls inside one).
 */
export const BAKERY_SPOTS: ReadonlyArray<{ readonly id: string; readonly lat: number; readonly lon: number }> = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z0-9_]+$/),
      lat: z.number().min(35.495).max(35.63),
      lon: z.number().min(45.335).max(45.515),
    }),
  )
  .parse([
    // Neighbourhood points ~150-400 m off the map places (content/map.ts), snapped to the pavement at runtime.
    { id: 'bazaar_east', lat: 35.5556, lon: 45.4462 },
    { id: 'salim_west', lat: 35.5547, lon: 45.4268 },
    { id: 'azadi_north', lat: 35.5635, lon: 45.4335 },
    { id: 'towers_south', lat: 35.5628, lon: 45.4142 },
    { id: 'sarchnar_main', lat: 35.5778, lon: 45.3972 },
    { id: 'chavy_west', lat: 35.5745, lon: 45.4605 },
  ]);

/** Landmarks a visiting guest asks to see (never a mosque, church or memorial: those are not `TAXI_PLACES`). */
export const GUEST_PLACE_IDS: readonly string[] = [
  'sara_square',
  'grand_bazaar',
  'azadi_park',
  'salim_street',
  'stadium',
  'tower_district',
  'amusement_park',
  'sarchnar',
];

/** Map place kinds that are never taxi destinations. */
export const TAXI_EXCLUDED_KINDS: readonly string[] = ['mosque', 'church', 'memorial'];

/** Short Sorani-flavoured "Bo ...?" line key per destination place (`features` namespace). */
export function taxiLineKey(placeId: string): string {
  return `job.taxi.to.${placeId}`;
}

/** Line when the destination is just a pavement point ("around the corner"). */
export const TAXI_AROUND_LINE_KEY = 'job.taxi.to.around';

/** Map places a taxi may take a fare to. */
export const TAXI_PLACES = MAP_PLACES.filter((p) => !TAXI_EXCLUDED_KINDS.includes(p.kind));

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

export const JobLookSchema = z.object({
  outfit: z.enum(['f_modern', 'm_formal', 'm_rank_choxa']),
  colors: z.object({ skin: Rgb, hair: Rgb, top: Rgb, bottom: Rgb, shoes: Rgb, accent: Rgb, headwear: Rgb }),
});
export type JobLook = z.infer<typeof JobLookSchema>;

/** Who waits at the kerb: a woman student, a man in a formal suit, an elder in rank u choxa. Adults only. */
export const FARE_LOOKS: readonly JobLook[] = z.array(JobLookSchema).parse([
  {
    outfit: 'f_modern',
    colors: {
      skin: [0.76, 0.58, 0.45],
      hair: [0.12, 0.08, 0.06],
      top: [0.3, 0.42, 0.62],
      bottom: [0.18, 0.2, 0.28],
      shoes: [0.9, 0.9, 0.88],
      accent: [0.85, 0.7, 0.4],
      headwear: [0.12, 0.08, 0.06],
    },
  },
  {
    outfit: 'm_formal',
    colors: {
      skin: [0.72, 0.54, 0.41],
      hair: [0.08, 0.06, 0.05],
      top: [0.2, 0.22, 0.27],
      bottom: [0.2, 0.22, 0.27],
      shoes: [0.07, 0.06, 0.05],
      accent: [0.6, 0.2, 0.2],
      headwear: [0.08, 0.06, 0.05],
    },
  },
  {
    outfit: 'm_rank_choxa',
    colors: {
      skin: [0.7, 0.52, 0.4],
      hair: [0.86, 0.85, 0.82],
      top: [0.4, 0.36, 0.3],
      bottom: [0.4, 0.36, 0.3],
      shoes: [0.1, 0.08, 0.06],
      accent: [0.58, 0.46, 0.28],
      headwear: [0.9, 0.89, 0.85],
    },
  },
]);
