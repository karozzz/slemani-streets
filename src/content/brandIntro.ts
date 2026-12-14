import { z } from 'zod';

/**
 * The "Made by Outlier Devs" studio card shown when the game opens (ADR-032). It plays over the loading splash while the
 * city keeps loading behind it, and is skippable. Times in seconds.
 */
export const BrandMakerSchema = z.object({
  name: z.string().min(1),
  site: z.string().min(1),
  siteUrl: z.string().url(),
});
export type BrandMaker = z.infer<typeof BrandMakerSchema>;

export const BrandIntroSchema = z.object({
  /** `always`: the full card on every cold start; `firstVisit`: the full card once, then the short one. */
  mode: z.enum(['always', 'firstVisit']),
  /** Length of the full card and of the short one shown on later visits (`firstVisit` mode). */
  full: z.number().positive(),
  short: z.number().positive(),
  /** Crossfade into the splash / title. */
  fade: z.number().positive(),
  /** The studio's name (a proper name: never translated). */
  studio: z.string().min(1),
  /**
   * The people who made the game, as equal co-creators: shown side by side with the same size and weight, in
   * alphabetical order so the list itself ranks no one.
   */
  makers: z.array(BrandMakerSchema).min(1),
});
export type BrandIntro = z.infer<typeof BrandIntroSchema>;

export const BRAND_INTRO: BrandIntro = BrandIntroSchema.parse({
  mode: 'firstVisit',
  full: 3.6,
  short: 1.8,
  fade: 0.6,
  studio: 'Outlier Devs',
  makers: [
    { name: 'Karoz', site: 'karoz.codes', siteUrl: 'https://karoz.codes' },
    { name: 'Rawa', site: 'rawadara.com', siteUrl: 'https://www.rawadara.com/' },
  ],
});

/** How long the card stays up this time: the full length unless `firstVisit` mode and it has been seen before. */
export function brandIntroSeconds(intro: BrandIntro, seenBefore: boolean): number {
  return intro.mode === 'firstVisit' && seenBefore ? intro.short : intro.full;
}
