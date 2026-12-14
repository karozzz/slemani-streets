import { z } from 'zod';
import type { ShopHeld } from './bazaarShop';

/**
 * Kurdish hospitality with the bazaar's carried goods (tea packs, spice bags): a gift to a greeted adult, a pantry at
 * home that makes a rest better, and a tea pack shared with a guest on a guest ride. First guesses for G.
 */
export const HOSPITALITY = z
  .object({
    /** XP ("respect") for a gift, and how many gifts a day give it (after that the offer is not shown). */
    giftXp: z.number().int().positive(),
    giftsPerDay: z.number().int().positive(),
    /** Pantry at home: holds this many goods; each rest uses one for this much armour. */
    pantryMax: z.number().int().positive(),
    pantryRestArmor: z.number().int().positive(),
    /** IQD a guest adds to the fare when the driver shares a tea pack (one is used). */
    guestTeaTip: z.number().int().positive(),
  })
  .parse({ giftXp: 15, giftsPerDay: 3, pantryMax: 6, pantryRestArmor: 25, guestTeaTip: 1000 });

export type CarriedGood = keyof ShopHeld;

/** Today's gifts (the barks module's save slice; untrusted on read-back). */
export const GiftLogSchema = z.object({ day: z.number().int(), count: z.number().int().min(0) });
export type GiftLog = z.infer<typeof GiftLogSchema>;

/** The home pantry (the homes module's save slice; untrusted on read-back). */
export const PantrySchema = z.object({ pantry: z.number().int().min(0).max(HOSPITALITY.pantryMax) });
export type Pantry = z.infer<typeof PantrySchema>;

/** The good a gift uses: tea first, then spices; null when carrying neither. */
export function giftGood(held: ShopHeld): CarriedGood | null {
  if (held.tea_pack > 0) return 'tea_pack';
  return held.spices > 0 ? 'spices' : null;
}

/** Gifts given on `day` (a log from another day counts as none). */
export function giftsToday(log: GiftLog, day: number): number {
  return log.day === day ? log.count : 0;
}

/** What the player could give `person` now: a calm adult passer-by (not a shopkeeper), goods carried, under the cap. */
export function giftFor(
  person: { readonly child: boolean; readonly calm: boolean; readonly shop: boolean },
  held: ShopHeld,
  log: GiftLog,
  day: number,
): CarriedGood | null {
  if (person.child || !person.calm || person.shop) return null;
  if (giftsToday(log, day) >= HOSPITALITY.giftsPerDay) return null;
  return giftGood(held);
}

/** One less of `good`. */
export function without(held: ShopHeld, good: CarriedGood): ShopHeld {
  return { ...held, [good]: Math.max(0, held[good] - 1) };
}

/** A guest ride's fare tip from a shared tea pack (one used), or nothing when none is carried. */
export function guestTea(held: ShopHeld): { readonly tip: number; readonly held: ShopHeld } {
  return held.tea_pack > 0 ? { tip: HOSPITALITY.guestTeaTip, held: without(held, 'tea_pack') } : { tip: 0, held };
}

/** Moves carried goods into the pantry (tea first) until it is full. */
export function stockPantry(pantry: number, held: ShopHeld): { readonly pantry: number; readonly held: ShopHeld } {
  const room = Math.max(0, HOSPITALITY.pantryMax - pantry);
  const tea = Math.min(room, held.tea_pack);
  const spices = Math.min(room - tea, held.spices);
  return { pantry: pantry + tea + spices, held: { tea_pack: held.tea_pack - tea, spices: held.spices - spices } };
}

/** A rest at home: one pantry good for the armour bonus, or nothing when the pantry is empty. */
export function pantryRest(pantry: number): { readonly armor: number; readonly pantry: number } {
  return pantry > 0 ? { armor: HOSPITALITY.pantryRestArmor, pantry: pantry - 1 } : { armor: 0, pantry };
}
