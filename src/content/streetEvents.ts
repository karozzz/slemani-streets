import { z } from 'zod';

/**
 * "Kindness on the street" (FEATURE_GAP #6, ADR-036): small ambient encounters where hospitality is the theme. An
 * elder offers tea; a lost wallet or a bread parcel has to be carried to a neighbour. People are generic and
 * fictional (names are keys in the `features` namespace), never children, never real people or brands. Nothing
 * starts in or near a place of worship or remembrance: the quiet zones are the landmarks' no-weapon circles
 * (`landmarkZones`) grown by `quietMargin` (CLAUDE.md §11).
 */

export const StreetEventKindSchema = z.enum(['tea_elder', 'lost_wallet', 'neighbour_parcel']);
export type StreetEventKind = z.infer<typeof StreetEventKindSchema>;

export const STREET_EVENT_KINDS: readonly StreetEventKind[] = StreetEventKindSchema.options;

const Range = z
  .tuple([z.number().positive(), z.number().positive()])
  .refine(([a, b]) => a <= b, 'range must be ascending');

export const STREET_EVENT_TUNING = z
  .object({
    /** Eligible roaming seconds before the first event. */
    firstDelay: z.number().positive(),
    /** Seconds of eligible roaming between events (seeded random within the range). */
    cooldown: Range,
    /** Walk this close (m, horizontal) on foot to meet a person. */
    reach: z.number().positive(),
    /** Walk this close to a lost wallet to pick it up. */
    walletReach: z.number().positive(),
    /** Distance (m) from the player at which the first figure (elder, wallet, shopkeeper) appears. */
    nearSpawn: Range,
    /** Distance (m) of the neighbour / owner the errand leads to. */
    errandSpawn: Range,
    /** Directions tried before a spawn is dropped quietly. */
    attempts: z.number().int().positive(),
    /** A pavement point must be within this many metres of the chosen spot. */
    snapRadius: z.number().positive(),
    /** An unanswered first figure disappears after this many seconds, or when the player is this far (m) away. */
    seekSeconds: z.number().positive(),
    seekGiveUpDistance: z.number().positive(),
    /** An errand is given up after this many seconds, or when the player is this far (m) from the person. */
    errandSeconds: z.number().positive(),
    errandGiveUpDistance: z.number().positive(),
    /** Seconds the person stays after tea / thanks. */
    lingerSeconds: z.number().positive(),
    /** IQD for finishing an errand. */
    reward: z.number().int().positive(),
    /** People turn to the player inside this distance (m). */
    faceDistance: z.number().positive(),
    /** Seconds between objective-distance updates for the UI, and its rounding step (m). */
    reportSeconds: z.number().positive(),
    reportStepM: z.number().positive(),
    /** Metres added around every protected landmark circle where no event, errand or fare may start. */
    quietMargin: z.number().nonnegative(),
    /** Marker height above the feet (m), wallet lift and bob (m). */
    markerLift: z.number().positive(),
    walletLift: z.number().nonnegative(),
    bob: z.number().nonnegative(),
  })
  .parse({
    firstDelay: 60,
    cooldown: [120, 200],
    reach: 2.2,
    walletReach: 1.6,
    nearSpawn: [25, 45],
    errandSpawn: [120, 250],
    attempts: 6,
    snapRadius: 14,
    seekSeconds: 150,
    seekGiveUpDistance: 120,
    errandSeconds: 240,
    errandGiveUpDistance: 400,
    lingerSeconds: 8,
    reward: 150,
    faceDistance: 7,
    reportSeconds: 0.5,
    reportStepM: 5,
    quietMargin: 40,
    markerLift: 2.25,
    walletLift: 0.22,
    bob: 0.05,
  });

export const EventPersonSchema = z.enum(['elder', 'shopkeeper']);
export type EventPerson = z.infer<typeof EventPersonSchema>;

export const EventKindDefSchema = z.object({
  /** Relative chance when the next event is picked. */
  weight: z.number().positive(),
  /** Who stands at the first spot (null: a wallet lies there). */
  first: EventPersonSchema.nullable(),
  /** Who waits at the end of the errand (null: the event has no errand). */
  recipient: EventPersonSchema.nullable(),
  firstNameKey: z.string().startsWith('event.name.'),
  recipientNameKey: z.string().startsWith('event.name.').nullable(),
  /** Spoken when the player reaches the first figure / takes the wallet (null: only the objective chip shows). */
  contactLineKey: z.string().startsWith('event.line.').nullable(),
  /** Objective text while carrying (null without errand). */
  goalKey: z.string().startsWith('event.goal.').nullable(),
  thanksLineKey: z.string().startsWith('event.line.').nullable(),
});
export type EventKindDef = z.infer<typeof EventKindDefSchema>;

export const EVENT_KINDS: Readonly<Record<StreetEventKind, EventKindDef>> = z
  .object({
    tea_elder: EventKindDefSchema,
    lost_wallet: EventKindDefSchema,
    neighbour_parcel: EventKindDefSchema,
  })
  .parse({
    tea_elder: {
      weight: 1,
      first: 'elder',
      recipient: null,
      firstNameKey: 'event.name.mam_hasan',
      recipientNameKey: null,
      contactLineKey: 'event.line.tea',
      goalKey: null,
      thanksLineKey: null,
    },
    lost_wallet: {
      weight: 1,
      first: null,
      recipient: 'elder',
      firstNameKey: 'event.name.wallet',
      recipientNameKey: 'event.name.kak_dara',
      contactLineKey: null,
      goalKey: 'event.goal.wallet',
      thanksLineKey: 'event.line.walletThanks',
    },
    neighbour_parcel: {
      weight: 1,
      first: 'shopkeeper',
      recipient: 'elder',
      firstNameKey: 'event.name.pura_shilan',
      recipientNameKey: 'event.name.mam_karim',
      contactLineKey: 'event.line.parcelAsk',
      goalKey: 'event.goal.parcel',
      thanksLineKey: 'event.line.parcelThanks',
    },
  });

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

/** Look of the two people: the elder in rank u choxa, the shopkeeper in a modest modern outfit. */
export const EventLookSchema = z.object({
  outfit: z.enum(['m_rank_choxa', 'f_modern_hijab']),
  colors: z.object({ skin: Rgb, hair: Rgb, top: Rgb, bottom: Rgb, shoes: Rgb, accent: Rgb, headwear: Rgb }),
});
export type EventLook = z.infer<typeof EventLookSchema>;

export const EVENT_LOOKS: Readonly<Record<EventPerson, EventLook>> = z
  .object({ elder: EventLookSchema, shopkeeper: EventLookSchema })
  .parse({
    elder: {
      outfit: 'm_rank_choxa',
      colors: {
        skin: [0.7, 0.52, 0.4],
        hair: [0.86, 0.85, 0.82],
        top: [0.36, 0.33, 0.3],
        bottom: [0.36, 0.33, 0.3],
        shoes: [0.1, 0.08, 0.06],
        accent: [0.58, 0.46, 0.28],
        headwear: [0.9, 0.89, 0.85],
      },
    },
    shopkeeper: {
      outfit: 'f_modern_hijab',
      colors: {
        skin: [0.74, 0.56, 0.43],
        hair: [0.1, 0.07, 0.06],
        top: [0.22, 0.45, 0.5],
        bottom: [0.2, 0.2, 0.24],
        shoes: [0.12, 0.09, 0.08],
        accent: [0.85, 0.7, 0.4],
        headwear: [0.88, 0.8, 0.7],
      },
    },
  });
