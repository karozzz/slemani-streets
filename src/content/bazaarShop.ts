import { z } from 'zod';
import { interiorOpen } from './interiors';

/**
 * The bazaar spice-and-sweets shop's goods (free-roam interior `erbil_spice_shop`). Sweets heal like the food stalls'
 * dishes; spices and tea are only carried home (a count in the save, capped at `SHOP_CARRY_MAX`). Prices in IQD are first
 * guesses for G.
 */
export const ShopGoodSchema = z.object({
  id: z.enum(['kleicha', 'honey', 'spices', 'tea_pack']),
  /** `features` namespace. */
  nameKey: z.string().min(1),
  price: z.number().int().positive(),
  /** Health restored (capped at the maximum); 0 = a good that is carried, not eaten. */
  health: z.number().int().nonnegative(),
});
export type ShopGood = z.infer<typeof ShopGoodSchema>;
export type ShopGoodId = ShopGood['id'];

export const SHOP_GOODS: readonly ShopGood[] = z.array(ShopGoodSchema).parse([
  { id: 'kleicha', nameKey: 'bazaarShop.item.kleicha', price: 3000, health: 30 },
  { id: 'honey', nameKey: 'bazaarShop.item.honey', price: 6000, health: 60 },
  { id: 'spices', nameKey: 'bazaarShop.item.spices', price: 1500, health: 0 },
  { id: 'tea_pack', nameKey: 'bazaarShop.item.tea_pack', price: 2000, health: 0 },
]);

/** At most this many of each carried good. */
export const SHOP_CARRY_MAX = 5;

/** What the player carries from the shop (the module's save slice; untrusted on read-back). */
export const ShopHeldSchema = z.object({
  spices: z.number().int().min(0).max(SHOP_CARRY_MAX),
  tea_pack: z.number().int().min(0).max(SHOP_CARRY_MAX),
});
export type ShopHeld = z.infer<typeof ShopHeldSchema>;

export type ShopRefusal = 'poor' | 'full' | 'closed' | 'carrying';

export type ShopResult =
  | {
      readonly ok: true;
      readonly cash: number;
      readonly health: number;
      readonly held: ShopHeld;
      readonly paid: number;
    }
  | { readonly ok: false; readonly reason: ShopRefusal };

/** A sale at the counter: shop hours only, sweets not at full health, carried goods up to the cap, never on credit. */
export function buyShopGood(
  cash: number,
  health: number,
  maxHealth: number,
  held: ShopHeld,
  hour: number,
  good: ShopGood,
): ShopResult {
  if (!interiorOpen({ hours: 'shop' }, hour)) return { ok: false, reason: 'closed' };
  const carried = good.id === 'spices' || good.id === 'tea_pack' ? good.id : null;
  if (carried === null && health >= maxHealth) return { ok: false, reason: 'full' };
  if (carried !== null && held[carried] >= SHOP_CARRY_MAX) return { ok: false, reason: 'carrying' };
  if (cash < good.price) return { ok: false, reason: 'poor' };
  return {
    ok: true,
    cash: cash - good.price,
    health: Math.min(maxHealth, health + good.health),
    held: carried === null ? held : { ...held, [carried]: held[carried] + 1 },
    paid: good.price,
  };
}
