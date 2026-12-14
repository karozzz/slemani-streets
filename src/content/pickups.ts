import { z } from 'zod';

/**
 * World pickups (FEATURE_GAP #3, ADR-036): a glass of tea at teahouses and parks ("Chayak?", GDD §6.2), first-aid
 * kits, and armour vests in the fictional crews' turf. Positions are lat/lon GUESSES near real places, snapped at
 * runtime to the nearest walkable spot within `snapRadius`. Never inside mosques, shrines or Amna Suraka; vests
 * only near crew turf. The kit is a green box with a white leaf — no red cross / crescent (protected emblems).
 */

export const PickupKindSchema = z.enum(['tea', 'firstAid', 'armour']);
export type PickupKind = z.infer<typeof PickupKindSchema>;

export const PickupRuleSchema = z.object({
  /** Health restored (tea, first aid) — `Infinity` is not allowed; use the max health for "full". */
  health: z.number().nonnegative(),
  armor: z.number().nonnegative(),
  /** Seconds until it is back after being taken. */
  respawnSeconds: z.number().positive(),
  /** Stat counted when taken. */
  stat: z.enum(['teaCups', 'firstAid', 'armour']),
});
export type PickupRule = z.infer<typeof PickupRuleSchema>;

export const PICKUP_RULES: Readonly<Record<PickupKind, PickupRule>> = z
  .object({ tea: PickupRuleSchema, firstAid: PickupRuleSchema, armour: PickupRuleSchema })
  .parse({
    tea: { health: 25, armor: 0, respawnSeconds: 90, stat: 'teaCups' },
    firstAid: { health: 100, armor: 0, respawnSeconds: 240, stat: 'firstAid' },
    armour: { health: 0, armor: 100, respawnSeconds: 420, stat: 'armour' },
  });

export const PICKUP_TUNING = z
  .object({
    /** Walk within this distance (m, horizontal) on foot to take it. */
    reach: z.number().positive(),
    /** Snap the guessed position to a walkable spot within this radius (m). */
    snapRadius: z.number().positive(),
    /** Drawn only within this distance (m) of the player. */
    drawDistance: z.number().positive(),
    /** Spin (rad/s) and bob (m) of the floating pickup. */
    spin: z.number(),
    bob: z.number().nonnegative(),
    /** Height (m) of the pickup above the ground. */
    lift: z.number().nonnegative(),
  })
  .parse({ reach: 1.5, snapRadius: 60, drawDistance: 160, spin: 1.4, bob: 0.08, lift: 0.75 });

export const PickupSpotSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  kind: PickupKindSchema,
  lat: z.number().min(35.4).max(35.7),
  lon: z.number().min(45.3).max(45.6),
});
export type PickupSpot = z.infer<typeof PickupSpotSchema>;

export const PICKUP_SPOTS: readonly PickupSpot[] = z
  .array(PickupSpotSchema)
  .superRefine((list, ctx) => {
    const ids = new Set<string>();
    for (const p of list) {
      if (ids.has(p.id)) ctx.addIssue({ code: 'custom', message: `duplicate pickup ${p.id}` });
      ids.add(p.id);
    }
  })
  .parse([
    // Tea: teahouses, squares, parks.
    { id: 'tea_bazaar', kind: 'tea', lat: 35.55615, lon: 45.44245 },
    { id: 'tea_sara', kind: 'tea', lat: 35.55665, lon: 45.4434 },
    { id: 'tea_azadi', kind: 'tea', lat: 35.5603, lon: 45.433 },
    { id: 'tea_salim', kind: 'tea', lat: 35.5552, lon: 45.4322 },
    { id: 'tea_stadium', kind: 'tea', lat: 35.5474, lon: 45.4294 },
    { id: 'tea_sarchnar', kind: 'tea', lat: 35.5795, lon: 45.3955 },
    // First aid: busy streets around the centre.
    { id: 'aid_salim_east', kind: 'firstAid', lat: 35.5545, lon: 45.4365 },
    { id: 'aid_park_north', kind: 'firstAid', lat: 35.5585, lon: 45.4352 },
    { id: 'aid_south', kind: 'firstAid', lat: 35.5512, lon: 45.4402 },
    { id: 'aid_tower', kind: 'firstAid', lat: 35.563, lon: 45.418 },
    { id: 'aid_stadium', kind: 'firstAid', lat: 35.549, lon: 45.425 },
    // Armour: fictional crews' turf (depot backstreets, tower building sites, south-west yards).
    { id: 'vest_depot', kind: 'armour', lat: 35.5527, lon: 45.4378 },
    { id: 'vest_tower', kind: 'armour', lat: 35.565, lon: 45.4135 },
    { id: 'vest_stadium', kind: 'armour', lat: 35.5465, lon: 45.428 },
    { id: 'vest_southwest', kind: 'armour', lat: 35.5372, lon: 45.415 },
  ]);
