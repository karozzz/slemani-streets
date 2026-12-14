import { z } from 'zod';
import { facialHairOf, type Character, type PlayerOutfit } from './character';
import { perkLevel } from './progression';

/**
 * Tailor and barber (FEATURE_GAP #10, ADR-036): change the player's look for money, reusing the character studio's
 * panels. Shop spots are lat/lon GUESSES in the bazaar and on Salim Street, snapped to the nearest pavement. Generic
 * names only (no real businesses). Prices in IQD.
 */

export const ShopKindSchema = z.enum(['tailor', 'barber']);
export type ShopKind = z.infer<typeof ShopKindSchema>;

export const ShopSpotSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  kind: ShopKindSchema,
  lat: z.number().min(35.5).max(35.6),
  lon: z.number().min(45.38).max(45.48),
});
export type ShopSpot = z.infer<typeof ShopSpotSchema>;

export const SHOP_SPOTS: readonly ShopSpot[] = z.array(ShopSpotSchema).parse([
  { id: 'bazaar_tailor', kind: 'tailor', lat: 35.5565, lon: 45.4413 },
  { id: 'salim_barber', kind: 'barber', lat: 35.5549, lon: 45.434 },
]);

export const SHOP_PRICES = z
  .object({
    outfit: z.number().int().nonnegative(),
    colour: z.number().int().nonnegative(),
    hair: z.number().int().nonnegative(),
    hairColor: z.number().int().nonnegative(),
    moustache: z.number().int().nonnegative(),
    /** Letting clothes out or taking them in for a new build. */
    build: z.number().int().nonnegative(),
  })
  .parse({ outfit: 2500, colour: 400, hair: 900, hairColor: 600, moustache: 300, build: 600 });

export const SHOP_TUNING = z
  .object({
    /** Offered within this distance (m) of the shop spot, on foot. */
    reach: z.number().positive(),
    snapRadius: z.number().positive(),
    /** Ground ring drawn within this distance (m). */
    drawDistance: z.number().positive(),
  })
  .parse({ reach: 3.5, snapRadius: 40, drawDistance: 120 });

/** The fields each shop may change; everything else stays as it was. */
export const SHOP_FIELDS: Readonly<Record<ShopKind, ReadonlyArray<keyof Character>>> = {
  tailor: ['outfit', 'top', 'bottom', 'shoes', 'hair', 'build'],
  barber: ['hair', 'hairColor', 'moustache', 'beard'],
};

/** The look after a visit: only the shop's fields are taken from `wanted`. */
export function shopResult(kind: ShopKind, before: Character, wanted: Character): Character {
  const out: Record<string, unknown> = { ...before };
  for (const f of SHOP_FIELDS[kind]) out[f] = wanted[f];
  return out as Character;
}

/**
 * What a visit costs: the tailor charges for a new outfit and each recoloured piece, the barber for a new style,
 * colour, and shaving or growing a moustache or beard. The tailor also refits clothes to a new build. The hair a new outfit covers or uncovers is free at the tailor.
 */
export function shopPrice(kind: ShopKind, before: Character, after: Character): number {
  const p = SHOP_PRICES;
  if (kind === 'tailor') {
    let n = 0;
    if (before.outfit !== after.outfit) n += p.outfit;
    for (const f of ['top', 'bottom', 'shoes'] as const) if (before[f] !== after[f]) n += p.colour;
    if (before.build !== after.build) n += p.build;
    return n;
  }
  return (
    (before.hair !== after.hair ? p.hair : 0) +
    (before.hairColor !== after.hairColor ? p.hairColor : 0) +
    (facialHairOf(before) !== facialHairOf(after) ? p.moustache : 0)
  );
}

/** Outfits the tailor sells only from the `smartWear` perk's level (G03): the formal suit and the long coat. */
export const LEVEL_OUTFITS: readonly PlayerOutfit[] = ['m_formal', 'f_coat'];

/** The level a tailor visit still needs (0: none): a new outfit that opens later than `level`. */
export function outfitLockLevel(level: number, before: Character, result: Character): number {
  if (result.outfit === before.outfit || !LEVEL_OUTFITS.includes(result.outfit)) return 0;
  const need = perkLevel('smartWear');
  return level < need ? need : 0;
}
