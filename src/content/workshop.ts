import { z } from 'zod';
import { WORLD_SIGNS } from './worldSigns';

/** Workshop extras a car can wear (procedural: no model files, no brand). `alloy`/`none` are the factory fit. */
export const RIM_STYLES = ['five', 'mesh', 'three', 'steel'] as const;
export const RIM_FINISHES = ['alloy', 'chrome', 'black', 'body'] as const;
export const TINTS = ['none', 'light', 'dark'] as const;
export type RimStyle = (typeof RIM_STYLES)[number];
export type RimFinish = (typeof RIM_FINISHES)[number];
export type Tint = (typeof TINTS)[number];

/** One car's fitted extras; `plate` is a fictional plate of the world-sign atlas (null: the car's own, at random). */
export const CarModsSchema = z.object({
  rim: z.enum(RIM_STYLES),
  finish: z.enum(RIM_FINISHES),
  tint: z.enum(TINTS),
  plate: z
    .number()
    .int()
    .min(0)
    .max(WORLD_SIGNS.plates.count - 1)
    .nullable(),
});
export type CarMods = z.infer<typeof CarModsSchema>;
export const STOCK_MODS: CarMods = { rim: 'five', finish: 'alloy', tint: 'none', plate: null };
export type ModKind = keyof CarMods;
export const MOD_KINDS: readonly ModKind[] = ['rim', 'finish', 'tint', 'plate'];

const uniqueIds = (a: ReadonlyArray<{ id: unknown }>): boolean => new Set(a.map((x) => x.id)).size === a.length;

/** An extra on the shelf: price (IQD) and the player level that unlocks it. */
const offer = <T extends z.ZodType>(id: T) =>
  z.array(z.object({ id, level: z.number().int().min(1), price: z.number().int().nonnegative() })).min(1);

/**
 * Car workshop (backlog G10): where the yards are, what repair and paint cost, and which liveries are sold. Prices
 * are first guesses in IQD (taxi work pays about 1,000 a minute). The taxi livery is never sold: it is a trade, not a
 * colour (and Erbil's taxi colour is still on G's review list).
 */
export const WorkshopSchema = z.object({
  /** Mechanic's yards: the bay is the road-side point a car stops on (neutral ids, no names on the sign). */
  yards: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_]+$/),
        lat: z.number().min(36.1).max(36.3),
        lon: z.number().min(43.9).max(44.12),
      }),
    )
    .min(1),
  /** A car counts as on the bay within this distance (m) of its point. */
  bayRadiusM: z.number().positive(),
  /** Repair: per condition point missing, at least `repairMin`. */
  repairPerPoint: z.number().positive(),
  repairMin: z.number().nonnegative(),
  respray: z.number().positive(),
  /** Respray while wanted and unseen: this many times the price, and the heat is gone (nobody knows the car). */
  wantedFactor: z.number().min(1),
  /** Paints on sale, in shelf order; `level` is the player level that unlocks it (G03). */
  paints: z
    .array(z.object({ id: z.string().regex(/^[a-z0-9_]+$/), level: z.number().int().min(1) }))
    .min(1)
    .refine((p) => p.every((x) => x.id !== 'taxi'), 'the taxi livery is not for sale'),
  /** Extras on the shelf, per kind (shelf order). Plates are atlas indices: the dialog shows their generated digits. */
  mods: z
    .object({
      rim: offer(z.enum(RIM_STYLES)),
      finish: offer(z.enum(RIM_FINISHES)),
      tint: offer(z.enum(TINTS)),
      plate: offer(CarModsSchema.shape.plate.unwrap()),
    })
    .refine((m) => MOD_KINDS.every((k) => uniqueIds(m[k])), 'an extra is on the shelf twice'),
});
export type Workshop = z.infer<typeof WorkshopSchema>;

export const WORKSHOP: Workshop = WorkshopSchema.parse({
  // North-east, on a service road south of the Jalil Khayat Mosque's quiet zone (a bay inside it could never be
  // used), and south of the Citadel: both on a road.
  yards: [
    { id: 'yard_north', lat: 36.19956, lon: 44.01865 },
    { id: 'yard_south', lat: 36.1795, lon: 44.00852 },
  ],
  bayRadiusM: 7,
  repairPerPoint: 60,
  repairMin: 1000,
  respray: 3000,
  wantedFactor: 2,
  paints: [
    { id: 'white', level: 1 },
    { id: 'silver', level: 1 },
    { id: 'black', level: 1 },
    { id: 'maroon', level: 1 },
    { id: 'navy', level: 1 },
    { id: 'champagne', level: 3 },
    { id: 'graphite', level: 3 },
    { id: 'pearl', level: 3 },
    { id: 'sand', level: 1 },
    { id: 'olive', level: 2 },
    { id: 'sky', level: 2 },
    { id: 'copper', level: 4 },
  ],
  // First guesses: a set of rims is a few days of taxi work, a plate a long afternoon.
  mods: {
    rim: [
      { id: 'five', level: 1, price: 0 },
      { id: 'steel', level: 1, price: 4000 },
      { id: 'three', level: 2, price: 9000 },
      { id: 'mesh', level: 4, price: 15000 },
    ],
    finish: [
      { id: 'alloy', level: 1, price: 0 },
      { id: 'black', level: 1, price: 3000 },
      { id: 'body', level: 2, price: 4000 },
      { id: 'chrome', level: 3, price: 8000 },
    ],
    tint: [
      { id: 'none', level: 1, price: 0 },
      { id: 'light', level: 1, price: 2500 },
      { id: 'dark', level: 3, price: 5000 },
    ],
    plate: [
      { id: 2, level: 1, price: 6000 },
      { id: 5, level: 1, price: 6000 },
      { id: 8, level: 2, price: 6000 },
      { id: 11, level: 3, price: 6000 },
    ],
  },
});
