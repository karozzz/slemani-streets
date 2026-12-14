import { z } from 'zod';
import { HAIR_STYLES, PLAYER_OUTFITS } from './character';

/**
 * Character studio (ADR-032): which outfit cards exist for each look, which colour slots an outfit uses, the tabs of
 * the panel and the randomizer's weights. Pure data; the interface in `ui/onboarding/studio/` reads it.
 */

export const LOOKS = ['man', 'woman'] as const;
export type Look = (typeof LOOKS)[number];

export const COLOR_SLOTS = ['top', 'bottom', 'shoes'] as const;
export type ColorSlot = (typeof COLOR_SLOTS)[number];

/** Drawing used for an outfit's card (see `OutfitIcon`). */
export const SILHOUETTES = ['casual', 'tracksuit', 'suit', 'rank_choxa', 'modern', 'hijab', 'kras', 'abaya'] as const;
export type Silhouette = (typeof SILHOUETTES)[number];

export const OutfitCardSchema = z.object({
  outfit: z.enum(PLAYER_OUTFITS),
  look: z.enum(LOOKS),
  silhouette: z.enum(SILHOUETTES),
  /** Hijab and abaya cover the hair: the hair controls are replaced by a note. */
  coversHair: z.boolean(),
  /** One colour top to bottom (rank u choxa, abaya): no separate trousers / skirt colour. */
  oneColour: z.boolean(),
  /** Colour rows the outfit offers. */
  slots: z.array(z.enum(COLOR_SLOTS)).min(1),
  /** Relative chance in the randomizer. */
  weight: z.number().positive(),
  /** Realistic-cast outfit (ADR-045): offered only while the realistic switch is on. */
  realistic: z.boolean().default(false),
});
export type OutfitCard = z.infer<typeof OutfitCardSchema>;

const ALL_SLOTS = ['top', 'bottom', 'shoes'] as const;
const ONE_COLOUR_SLOTS = ['top', 'shoes'] as const;

export const OUTFIT_CARDS: readonly OutfitCard[] = z.array(OutfitCardSchema).parse([
  {
    outfit: 'm_modern_casual',
    look: 'man',
    silhouette: 'casual',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 3,
  },
  {
    outfit: 'm_tracksuit',
    look: 'man',
    silhouette: 'tracksuit',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
  },
  {
    outfit: 'm_formal',
    look: 'man',
    silhouette: 'suit',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
  },
  {
    outfit: 'm_rank_choxa',
    look: 'man',
    silhouette: 'rank_choxa',
    coversHair: false,
    oneColour: true,
    slots: ONE_COLOUR_SLOTS,
    weight: 2,
  },
  {
    outfit: 'f_modern',
    look: 'woman',
    silhouette: 'modern',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 3,
  },
  {
    outfit: 'f_modern_hijab',
    look: 'woman',
    silhouette: 'hijab',
    coversHair: true,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
  },
  {
    outfit: 'f_kras',
    look: 'woman',
    silhouette: 'kras',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
  },
  {
    outfit: 'f_abaya',
    look: 'woman',
    silhouette: 'abaya',
    coversHair: true,
    oneColour: true,
    slots: ONE_COLOUR_SLOTS,
    weight: 1,
  },
  {
    outfit: 'm_shirt',
    look: 'man',
    silhouette: 'casual',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
    realistic: true,
  },
  {
    outfit: 'm_jacket',
    look: 'man',
    silhouette: 'casual',
    coversHair: false,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
    realistic: true,
  },
  {
    outfit: 'm_rank_choxa_stripe',
    look: 'man',
    silhouette: 'rank_choxa',
    coversHair: false,
    oneColour: true,
    slots: ONE_COLOUR_SLOTS,
    weight: 1,
    realistic: true,
  },
  {
    outfit: 'f_coat',
    look: 'woman',
    silhouette: 'abaya',
    coversHair: true,
    oneColour: false,
    slots: ALL_SLOTS,
    weight: 2,
    realistic: true,
  },
]);

/** Hair styles on offer per look, with randomizer weights; the first is the default after switching look. */
export const HAIR_OPTIONS: Readonly<
  Record<Look, ReadonlyArray<{ readonly style: (typeof HAIR_STYLES)[number]; readonly weight: number }>>
> = z
  .object({
    man: z.array(z.object({ style: z.enum(HAIR_STYLES), weight: z.number().positive() })).min(1),
    woman: z.array(z.object({ style: z.enum(HAIR_STYLES), weight: z.number().positive() })).min(1),
  })
  .parse({
    man: [
      { style: 'short', weight: 4 },
      { style: 'sidepart', weight: 3 },
      { style: 'full', weight: 3 },
      { style: 'buzz', weight: 1 },
      { style: 'elder', weight: 2 },
      { style: 'none', weight: 1 },
    ],
    woman: [
      { style: 'long', weight: 4 },
      { style: 'ponytail', weight: 3 },
      { style: 'bun', weight: 2 },
      { style: 'braid', weight: 2 },
      { style: 'bob', weight: 2 },
    ],
  });

export const STUDIO_TABS = [
  { id: 'identity', labelKey: 'studio.tabs.identity' },
  { id: 'appearance', labelKey: 'studio.tabs.appearance' },
  { id: 'clothing', labelKey: 'studio.tabs.clothing' },
] as const;
export type StudioTabId = (typeof STUDIO_TABS)[number]['id'];

export const STUDIO_TUNING = z
  .object({
    /** Undo steps kept. */
    historyCap: z.number().int().positive(),
    /** Changes to the same control within this time (ms) count as one undo step. */
    coalesceMs: z.number().positive(),
    /** Chance a randomized man has a moustache. */
    moustacheChance: z.number().min(0).max(1),
    /** Chance a randomized man with a moustache also has a beard. */
    beardChance: z.number().min(0).max(1),
    /** Radians per press of a rotate button. */
    turnStep: z.number().positive(),
    /** Zoom change per wheel pixel and per pinch pixel (0..1 scale). */
    wheelZoom: z.number().positive(),
    pinchZoom: z.number().positive(),
  })
  .parse({
    historyCap: 50,
    coalesceMs: 700,
    moustacheChance: 0.4,
    beardChance: 0.5,
    turnStep: 0.5,
    wheelZoom: 0.0025,
    pinchZoom: 0.004,
  });
