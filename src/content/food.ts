import { z } from 'zod';

/**
 * Street food stalls (backlog G01): earn, eat, heal. Dishes from CULTURE B.5; prices in IQD are first guesses for G.
 * Stall positions are lat/lon GUESSES snapped to the nearest pavement; each keeps clear of every protected zone
 * (`tests/unit/food.test.ts`). No real business names: every stall is just "Food stall".
 */

export const FoodItemSchema = z.object({
  id: z.enum(['tea', 'kebab', 'dolma']),
  /** `features` namespace. */
  nameKey: z.string().min(1),
  price: z.number().int().positive(),
  /** Health restored; capped at the player's max health (the dolma plate is "full health"). */
  health: z.number().int().positive(),
});
export type FoodItem = z.infer<typeof FoodItemSchema>;
export type FoodItemId = FoodItem['id'];

export const FOOD_ITEMS: readonly FoodItem[] = z.array(FoodItemSchema).parse([
  { id: 'tea', nameKey: 'food.item.tea', price: 250, health: 15 },
  { id: 'kebab', nameKey: 'food.item.kebab', price: 2500, health: 50 },
  { id: 'dolma', nameKey: 'food.item.dolma', price: 5000, health: 100 },
]);

export const FoodStallSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  lat: z.number().min(36.1).max(36.3),
  lon: z.number().min(43.9).max(44.12),
});
export type FoodStall = z.infer<typeof FoodStallSchema>;

export const FOOD_STALLS: readonly FoodStall[] = z.array(FoodStallSchema).parse([
  // East of Shar Park, outside the Citadel's and the Khanaqa's zones.
  { id: 'shar_east', lat: 36.18926, lon: 44.01267 },
  // South of the Qaysari Bazaar's gates.
  { id: 'bazaar_south', lat: 36.1871, lon: 44.009 },
  { id: 'stadium', lat: 36.17318, lon: 44.01067 },
  { id: 'shanidar', lat: 36.18082, lon: 44.00677 },
  { id: 'minaret_park', lat: 36.18459, lon: 44.0006 },
  { id: 'sami_park', lat: 36.19034, lon: 43.9834 },
  { id: 'khanzad_park', lat: 36.19899, lon: 44.01671 },
  { id: 'zhinko_park', lat: 36.19592, lon: 44.03217 },
]);

export const FOOD_TUNING = z
  .object({
    /** Offered within this distance (m) of the stall, on foot. */
    reach: z.number().positive(),
    snapRadius: z.number().positive(),
    /** The stall is drawn within this distance (m). */
    drawDistance: z.number().positive(),
    /** Seconds of eating before the seller's line. */
    eatSeconds: z.number().nonnegative(),
    /** Closed from `closedFrom` to `opensAt` (clock hours). */
    closedFrom: z.number().min(0).max(24),
    opensAt: z.number().min(0).max(24),
    /** A stall keeps at least this far (m) from a sacred place or memorial (beyond its zone radius). */
    sacredGapM: z.number().nonnegative(),
  })
  .parse({ reach: 3.2, snapRadius: 40, drawDistance: 160, eatSeconds: 1.2, closedFrom: 2, opensAt: 7, sacredGapM: 80 });

/** Why a stall said no; `null` reasons never happen together with a sale. */
export type FoodRefusal = 'poor' | 'full' | 'closed';

export type FoodResult =
  | { readonly ok: true; readonly cash: number; readonly health: number; readonly paid: number }
  | { readonly ok: false; readonly reason: FoodRefusal };

/** The stall is closed at this clock hour (it opens again at `opensAt`). */
export function stallClosed(hour: number, t = FOOD_TUNING): boolean {
  return hour >= t.closedFrom && hour < t.opensAt;
}

/**
 * A sale at a stall: the seller takes no money from someone at full health, nobody is served while closed or short
 * of money, and health never goes past the maximum.
 */
export function buyFood(cash: number, health: number, maxHealth: number, hour: number, item: FoodItem): FoodResult {
  if (stallClosed(hour)) return { ok: false, reason: 'closed' };
  if (health >= maxHealth) return { ok: false, reason: 'full' };
  if (cash < item.price) return { ok: false, reason: 'poor' };
  return { ok: true, cash: cash - item.price, health: Math.min(maxHealth, health + item.health), paid: item.price };
}
