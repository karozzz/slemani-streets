import { z } from 'zod';

/**
 * Hidden collectibles (FEATURE_GAP #4, ADR-036): 24 loose poem pages, three for each of eight Slemani poets of the
 * past. Only poets who are no longer living (CLAUDE.md: no real living people), shown by their pen name with no
 * party, movement or family name. Pages carry no quoted verse — the in-game card shows the poet's name, century and
 * one line about them (`features:poet.<id>.*`, drafts for G). Page
 * positions are spread over the centre (≥ 250 m from the Great Mosque and Amna Suraka) and snapped at runtime to the
 * nearest pavement.
 */

export const PoetIdSchema = z.enum(['nali', 'salim', 'kurdi', 'mahwi', 'sheikh_raza', 'piramerd', 'goran', 'sherko']);
export type PoetId = z.infer<typeof PoetIdSchema>;

export const PoetSchema = z.object({
  id: PoetIdSchema,
  /** Century the poet is known for (shown instead of life years, which vary by source until G confirms them). */
  century: z.union([z.literal(19), z.literal(20)]),
  /** Only poets who are no longer living may appear (CLAUDE.md). */
  deceased: z.literal(true),
});
export type Poet = z.infer<typeof PoetSchema>;

/** In album order (roughly by birth). */
export const POETS: readonly Poet[] = z.array(PoetSchema).parse([
  { id: 'nali', century: 19, deceased: true },
  { id: 'salim', century: 19, deceased: true },
  { id: 'kurdi', century: 19, deceased: true },
  { id: 'mahwi', century: 19, deceased: true },
  { id: 'sheikh_raza', century: 19, deceased: true },
  { id: 'piramerd', century: 20, deceased: true },
  { id: 'goran', century: 20, deceased: true },
  { id: 'sherko', century: 20, deceased: true },
]);

export const PAGE_TUNING = z
  .object({
    reach: z.number().positive(),
    snapRadius: z.number().positive(),
    /** Hidden: drawn only this close (m). */
    drawDistance: z.number().positive(),
    lift: z.number().nonnegative(),
  })
  .parse({ reach: 1.8, snapRadius: 45, drawDistance: 70, lift: 0.9 });

export const PageSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  poet: PoetIdSchema,
  lat: z.number().min(35.5).max(35.6),
  lon: z.number().min(45.38).max(45.48),
});
export type PoemPage = z.infer<typeof PageSchema>;

const POSITIONS: ReadonlyArray<readonly [number, number]> = [
  [35.54695, 45.44145],
  [35.56105, 45.43429],
  [35.56624, 45.43542],
  [35.55715, 45.42603],
  [35.5421, 45.43062],
  [35.55956, 45.42036],
  [35.56581, 45.4259],
  [35.54898, 45.41944],
  [35.57193, 45.44312],
  [35.57056, 45.43053],
  [35.54575, 45.44955],
  [35.55559, 45.43677],
  [35.57106, 45.44839],
  [35.56464, 45.44393],
  [35.54567, 45.4342],
  [35.55429, 45.43042],
  [35.54281, 45.42117],
  [35.56354, 45.45176],
  [35.55851, 45.44344],
  [35.55245, 45.44952],
  [35.57084, 45.43808],
  [35.56711, 45.41977],
  [35.54974, 45.42786],
  [35.54271, 45.43819],
];

/** Page n (1–3) of each poet, dealt round-robin over the positions so each poet's pages are far apart. */
export const POEM_PAGES: readonly PoemPage[] = z
  .array(PageSchema)
  .length(24)
  .parse(
    POSITIONS.map(([lat, lon], i) => {
      const poet = POETS[i % POETS.length] as Poet;
      return { id: `${poet.id}_${Math.floor(i / POETS.length) + 1}`, poet: poet.id, lat, lon };
    }),
  );

export const PAGES_PER_POET = POEM_PAGES.length / POETS.length;
