import { z } from 'zod';

/**
 * World signage (docs/sweep/OVERNIGHT.md "signs"): generic trade signs over main-street shops, game-original
 * billboards high on main-road walls and fictional licence plates. Every word comes from the `worldSigns` translation
 * keys (Sorani title, English + Arabic subtitle) and is drawn into one canvas atlas at load. Trade words only: never a
 * real business name. Plates are a fictional layout, not an official design.
 */

export const TRADES = [
  'bakery',
  'teahouse',
  'pharmacy',
  'shop',
  'barber',
  'jeweller',
  'mobile',
  'clothing',
  'tailor',
] as const;
export type Trade = (typeof TRADES)[number];
export const ADS = ['tea', 'tourism', 'goyzha'] as const;
export type Ad = (typeof ADS)[number];

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
const Palette = z.object({ bg: Rgb, fg: Rgb, accent: Rgb });
const ClassSet = z.array(z.number().int().nonnegative());

const WorldSignsSchema = z.object({
  atlas: z.object({
    /**
     * Grid columns; a cell is `cellPx` pixels. Shop signs take `tradeCells`, billboards `billboardCells`, plates
     * `plateCells`: billboards and plates are drawn at half the shop signs' pixel density to keep the atlas under 4 MB.
     */
    cols: z.number().int().min(4).max(8),
    cellPx: z.tuple([z.number().int().min(64), z.number().int().min(16)]),
    billboardCells: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    tradeCells: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    plateCells: z.tuple([z.number().int().positive(), z.number().int().positive()]),
  }),
  /** Trades that keep the food stalls' hours (`FOOD_TUNING`); every other shop sign keeps `CROWD_MOTION.shopHours`. */
  foodTrades: z.array(z.enum(TRADES)),
  /** The in-game barber and tailor force their trade's sign onto the nearest awning bay within this distance (m). */
  forceRadius: z.number().positive(),
  /** Relative frequency of each trade on a main street. */
  trades: z.record(z.enum(TRADES), z.number().positive()),
  /** Board colourways: each trade is drawn once per palette, so neighbouring signs differ. */
  palettes: z.array(Palette).min(2).max(6),
  shopSign: z.object({
    /** Share of awning bays that also carry a sign board above the awning. */
    chance: z.number().min(0).max(1),
    /** Gap above the awning's wall edge, and how far the board stands off the wall (m). */
    gap: z.number().min(0).max(0.5),
    out: z.number().min(0.02).max(0.4),
    maxHeight: z.number().min(0.3).max(1.5),
  }),
  billboard: z.object({
    classes: ClassSet,
    /** Chance a tall enough main-road wall carries one; at most `maxPerChunk`. */
    chance: z.number().min(0).max(1),
    maxPerChunk: z.number().int().nonnegative(),
    width: z.number().min(2).max(14),
    /** Wall height above the street needed (m), and the gap kept under the wall's top edge. */
    minWallHeight: z.number().positive(),
    topGap: z.number().nonnegative(),
    out: z.number().min(0.05).max(1),
    frameColor: Rgb,
  }),
  adPalettes: z.record(z.enum(ADS), Palette),
  plates: z.object({
    /** Distinct fictional plates in the atlas. */
    count: z.number().int().min(1).max(32),
    bg: Rgb,
    fg: Rgb,
    /** Colour of the band carrying the region word (one per plate, cycled). */
    bands: z.array(Rgb).min(1),
    /** Traffic plates: board half size (m), and how far it stands proud of the bumper face (m). */
    halfSize: z.tuple([z.number().positive(), z.number().positive()]),
    standoff: z.number().min(0).max(0.1),
  }),
  /** Emissive multiplier on `NIGHT.signGlow` (backlit boards at night). */
  glow: z.number().min(0).max(4),
});
export type WorldSignsConfig = z.infer<typeof WorldSignsSchema>;

export const WORLD_SIGNS: WorldSignsConfig = WorldSignsSchema.parse({
  atlas: { cols: 8, cellPx: [128, 32], billboardCells: [4, 4], tradeCells: [2, 2], plateCells: [1, 1] },
  foodTrades: ['bakery', 'teahouse'],
  forceRadius: 40,
  trades: {
    bakery: 1.2,
    teahouse: 1,
    pharmacy: 0.8,
    shop: 1.6,
    barber: 0.9,
    jeweller: 0.6,
    mobile: 1.2,
    clothing: 1.3,
    tailor: 0.4,
  },
  palettes: [
    { bg: [0.08, 0.32, 0.22], fg: [0.97, 0.95, 0.88], accent: [0.95, 0.75, 0.2] },
    { bg: [0.72, 0.1, 0.08], fg: [1, 0.97, 0.9], accent: [0.98, 0.85, 0.35] },
    { bg: [0.1, 0.2, 0.48], fg: [0.97, 0.97, 1], accent: [0.6, 0.85, 0.95] },
    { bg: [0.96, 0.92, 0.82], fg: [0.15, 0.12, 0.1], accent: [0.75, 0.2, 0.1] },
  ],
  shopSign: { chance: 0.75, gap: 0.12, out: 0.1, maxHeight: 0.85 },
  billboard: {
    classes: [0, 1],
    chance: 0.2,
    maxPerChunk: 1,
    width: 7,
    minWallHeight: 10,
    topGap: 0.5,
    out: 0.35,
    frameColor: [0.18, 0.18, 0.2],
  },
  adPalettes: {
    tea: { bg: [0.55, 0.12, 0.06], fg: [1, 0.96, 0.86], accent: [0.95, 0.7, 0.25] },
    tourism: { bg: [0.1, 0.42, 0.62], fg: [1, 1, 1], accent: [0.98, 0.82, 0.3] },
    goyzha: { bg: [0.86, 0.72, 0.5], fg: [0.22, 0.13, 0.06], accent: [0.55, 0.3, 0.12] },
  },
  plates: {
    count: 12,
    bg: [0.95, 0.95, 0.92],
    fg: [0.08, 0.08, 0.1],
    bands: [
      [0.1, 0.45, 0.4],
      [0.85, 0.5, 0.12],
      [0.35, 0.37, 0.42],
    ],
    halfSize: [0.2, 0.055],
    standoff: 0.012,
  },
  glow: 0.9,
});
