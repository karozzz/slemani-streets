import { z } from 'zod';

/** Zod schemas for all content data (ADR-012). Content stores translation keys, never user-facing text. */

export const ZoneFlagSchema = z.enum(['noWeapons', 'sacred', 'memorial', 'safe', 'vendorHub']);
export type ZoneFlag = z.infer<typeof ZoneFlagSchema>;

export const LandmarkSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  nameKey: z.string().startsWith('world:landmark.'),
  slice: z.enum(['A', 'B', 'C', 'D']),
  /** Expected position from research (Appendix A). `null` = unknown, the pipeline reports what it finds. */
  expected: z.object({ lat: z.number(), lon: z.number() }).nullable(),
  /** Patterns matched against map feature names (any language) to locate the landmark in the data. */
  match: z.array(z.string()).min(1),
  /** Which baked feature layers to search. */
  layers: z.array(z.enum(['places', 'buildings', 'land_use', 'segments'])).min(1),
  modelId: z.string(),
  zones: z.array(ZoneFlagSchema),
  /** Radius of its no-weapon zone (m) when the place is larger than the default circle (the Citadel's mound). */
  zoneRadius: z.number().positive().optional(),
});
export type Landmark = z.infer<typeof LandmarkSchema>;
