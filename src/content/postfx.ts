import { z } from 'zod';

/**
 * Output stage: anti-aliasing per quality tier plus a subtle warm colour grade. The grade runs on linear scene
 * colour before tone mapping; every value is neutral at 1 (multipliers) or 0 (offsets). Tints are linear RGB
 * multipliers, so a shadow tint of [1.03, 1, 0.96] nudges the darks a touch warm.
 */
const Linear3 = z.tuple([z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5)]);

const PerTier = <T extends z.ZodType>(item: T) => z.object({ high: item, medium: item, low: item });

const AntiAlias = z.discriminatedUnion('mode', [
  /** Multisampled scene target: best edges, costs memory bandwidth (tiers with a strong GPU only). */
  z.object({ mode: z.literal('msaa'), samples: z.number().int().min(2).max(8) }),
  /** One full-screen pass over the tone-mapped image: cheap, a little soft. */
  z.object({ mode: z.literal('fxaa') }),
  z.object({ mode: z.literal('none') }),
]);

const Ao = z
  .object({
    /** GTAO samples per pixel. */
    samples: z.number().int().min(4).max(32),
    /** World radius (m) the occlusion looks around. */
    radius: z.number().positive(),
    /** Darkening strength (1 = full GTAO). */
    strength: z.number().min(0).max(1),
    /** Render scale of the AO pass (0.5 = quarter the pixels). */
    resolution: z.number().min(0.25).max(1),
  })
  .nullable();

export const PostFxSchema = z.object({
  antiAlias: PerTier(AntiAlias),
  /** Screen-space ambient occlusion (GTAO) per tier; null = off. */
  ao: PerTier(Ao),
  grade: z.object({
    /** Power contrast around mid grey (0.18 linear): 1 = unchanged. */
    contrast: z.number().min(0.5).max(1.6),
    /** 0 = grey, 1 = unchanged. */
    saturation: z.number().min(0).max(2),
    /** Multiplier on the darks / the brights, blended by luminance. */
    shadowTint: Linear3,
    highlightTint: Linear3,
    /** Linear offset added after toning; lifts the blacks a hair so shadows never crush. */
    lift: z.number().min(-0.05).max(0.05),
    vignette: z.object({
      /** Darkening at the corners (0 disables). Per tier: phones skip it. */
      strength: PerTier(z.number().min(0).max(0.6)),
      /** Distance from the centre (0 centre, 1 corner) where the darkening starts. */
      radius: z.number().min(0).max(0.99),
    }),
  }),
});
export type PostFx = z.infer<typeof PostFxSchema>;
export type AntiAliasMode = z.infer<typeof AntiAlias>['mode'];

export const POSTFX: PostFx = PostFxSchema.parse({
  antiAlias: {
    high: { mode: 'msaa', samples: 4 },
    medium: { mode: 'fxaa' },
    low: { mode: 'fxaa' },
  },
  ao: {
    high: { samples: 16, radius: 3, strength: 1, resolution: 0.5 },
    // Contact shadows are a desktop High extra (owner, 2026-11-14): Medium runs on phones.
    medium: null,
    low: null,
  },
  grade: {
    // Matched to the Citadel photos (refs sheet-1 05/09, inside sheet-2): sun-bleached, a touch less saturated,
    // warm highlights on the brick, shadows lifted and only faintly cool.
    contrast: 1.08,
    saturation: 0.97,
    shadowTint: [1.0, 1.0, 1.02],
    highlightTint: [1.07, 1.01, 0.9],
    lift: 0.006,
    vignette: {
      strength: { high: 0.16, medium: 0.1, low: 0 },
      radius: 0.55,
    },
  },
});
