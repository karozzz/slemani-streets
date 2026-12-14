import { z } from 'zod';

/**
 * Open-world feature layer (ADR-036): lifetime stats, Slemani Milestones and what the player has found. Saved in
 * `Progress.extras`. Every tunable number here is zod-validated; names are i18n keys in the `features` namespace.
 */

export const STAT_IDS = [
  'walkedM',
  'drivenM',
  'topSpeedKmh',
  'chapters',
  'sideJobs',
  'cashEarned',
  'highestHeat',
  'heatEscapes',
  'knockouts',
  'teaCups',
  'firstAid',
  'armour',
  'pages',
  'photos',
  'streetHelp',
  'fares',
  'deliveries',
  'races',
  'dominoWins',
  // Named by the gameplay backlog's specs (docs/GAMEPLAY_BACKLOG.md §5), added at once in the seams package (S0) so
  // the feature lanes never edit this file. Route ids of the laps (G11): `RACE_ROUTES` in content/races.ts.
  'meals',
  'd_day',
  'd_b0',
  'd_b1',
  'd_b2',
  'd_done',
  'd_streak',
  'welcome',
  'greetings',
  'repairs',
  'resprays',
  'fitted',
  'lap_r60_cs',
  'lap_r60_m',
  'lap_r100_cs',
  'lap_r100_m',
  'lap_gulan_cs',
  'lap_gulan_m',
  'lap_airport_cs',
  'lap_airport_m',
  'ammo_pistol',
  'ammo_smg',
  'ammo_shotgun',
  'ammo_rifle',
  'homeStart',
  'nights',
  'teaRuns',
  'glasses',
] as const;
export const StatIdSchema = z.enum(STAT_IDS);
export type StatId = z.infer<typeof StatIdSchema>;

/** How a stat is shown on the stats page. */
export const StatFormatSchema = z.enum(['count', 'km', 'kmh', 'cash', 'level']);
export type StatFormat = z.infer<typeof StatFormatSchema>;

export const StatDefSchema = z.object({
  id: StatIdSchema,
  format: StatFormatSchema,
  /** Kept as the highest value seen (top speed, highest heat) instead of a running total. */
  peak: z.boolean(),
  /** The feature module that writes it (`src/game/features/modules/<module>.ts`); the row hides while it is absent. */
  module: z.string().optional(),
  /** On the stats page (false: bookkeeping such as baselines and best times, shown by the feature's own UI). */
  shown: z.boolean().default(true),
});
export type StatDef = z.infer<typeof StatDefSchema>;

/** Stats in display order; the label key is `stats.<id>` in the `features` namespace. */
export const STAT_DEFS: readonly StatDef[] = z.array(StatDefSchema).parse([
  { id: 'walkedM', format: 'km', peak: false },
  { id: 'drivenM', format: 'km', peak: false },
  { id: 'topSpeedKmh', format: 'kmh', peak: true },
  { id: 'chapters', format: 'count', peak: false },
  { id: 'sideJobs', format: 'count', peak: false },
  { id: 'fares', format: 'count', peak: false },
  { id: 'deliveries', format: 'count', peak: false },
  { id: 'races', format: 'count', peak: false, module: 'races' },
  { id: 'dominoWins', format: 'count', peak: false },
  { id: 'cashEarned', format: 'cash', peak: false },
  { id: 'teaCups', format: 'count', peak: false },
  { id: 'firstAid', format: 'count', peak: false },
  { id: 'armour', format: 'count', peak: false },
  { id: 'pages', format: 'count', peak: false },
  { id: 'photos', format: 'count', peak: false },
  { id: 'streetHelp', format: 'count', peak: false },
  { id: 'highestHeat', format: 'level', peak: true },
  { id: 'heatEscapes', format: 'count', peak: false },
  { id: 'knockouts', format: 'count', peak: false },
  { id: 'meals', format: 'count', peak: false, module: 'food' },
  { id: 'greetings', format: 'count', peak: false, module: 'barks' },
  { id: 'repairs', format: 'count', peak: false, module: 'workshop' },
  { id: 'resprays', format: 'count', peak: false, module: 'workshop' },
  { id: 'fitted', format: 'count', peak: false, module: 'workshop' },
  { id: 'nights', format: 'count', peak: false, module: 'homes' },
  { id: 'teaRuns', format: 'count', peak: false, module: 'teaTray' },
  { id: 'glasses', format: 'count', peak: false, module: 'teaTray' },
  ...(['d_day', 'd_b0', 'd_b1', 'd_b2', 'd_done', 'd_streak', 'welcome'] as const).map((id) => ({
    id,
    format: 'count',
    peak: false,
    module: 'dayList',
    shown: false,
  })),
  ...(['r60', 'r100', 'gulan', 'airport'] as const).flatMap((route) => [
    { id: `lap_${route}_cs`, format: 'count', peak: false, module: 'races', shown: false },
    { id: `lap_${route}_m`, format: 'count', peak: false, module: 'races', shown: false },
  ]),
  ...(['pistol', 'smg', 'shotgun', 'rifle'] as const).map((w) => ({
    id: `ammo_${w}`,
    format: 'count',
    peak: false,
    module: 'armoury',
    shown: false,
  })),
  { id: 'homeStart', format: 'count', peak: false, module: 'homes', shown: false },
]);

/** Upper bound of all module save slices together, as JSON characters. */
export const SLICES_MAX_CHARS = 3000;

/** Upper bound of any stored stat (keeps saves sane). */
export const STAT_MAX = 1_000_000_000;

export const STAT_TUNING = z
  .object({
    /** A single step moving further than this (m) is a teleport (fast travel, respawn), not travel. */
    teleportM: z.number().positive(),
    /** Distance and speed changes are written into the save at most this often (s); milestones save at once. */
    flushSeconds: z.number().positive(),
  })
  .parse({ teleportM: 25, flushSeconds: 60 });

/** Original badge glyphs (drawn in CSS/SVG by the UI): no trophy or medal art from other games. */
export const BadgeSchema = z.enum(['tea', 'road', 'boot', 'star', 'page', 'lens', 'hand', 'taxi', 'flag', 'sun']);
export type Badge = z.infer<typeof BadgeSchema>;

export const MilestoneSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    badge: BadgeSchema,
    /** Unlocked when this stat reaches `atLeast`. Never a stat that counts harm to people. */
    stat: StatIdSchema.optional(),
    /** Or when this many one-offs of a kind (`photo` for `photo:<id>`) are found. */
    found: z
      .string()
      .regex(/^[a-z]+$/)
      .optional(),
    atLeast: z.number().positive(),
    /** The feature module that makes it reachable; the milestone hides while that module is absent. */
    module: z.string().optional(),
  })
  .refine((m) => (m.stat === undefined) !== (m.found === undefined), 'a milestone counts a stat or a found kind');
export type Milestone = z.infer<typeof MilestoneSchema>;

/** Slemani Milestones; title `milestone.<id>.title`, line `milestone.<id>.text` in the `features` namespace. */
export const MILESTONES: readonly Milestone[] = z
  .array(MilestoneSchema)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const m of list) {
      if (seen.has(m.id)) ctx.addIssue({ code: 'custom', message: `duplicate milestone ${m.id}` });
      seen.add(m.id);
    }
  })
  .parse([
    { id: 'first_steps', badge: 'boot', stat: 'walkedM', atLeast: 500 },
    { id: 'city_walker', badge: 'boot', stat: 'walkedM', atLeast: 10_000 },
    { id: 'first_drive', badge: 'road', stat: 'drivenM', atLeast: 1_000 },
    { id: 'road_regular', badge: 'road', stat: 'drivenM', atLeast: 50_000 },
    { id: 'quick', badge: 'road', stat: 'topSpeedKmh', atLeast: 140 },
    { id: 'homecoming', badge: 'sun', stat: 'chapters', atLeast: 1 },
    { id: 'whole_story', badge: 'sun', stat: 'chapters', atLeast: 8 },
    { id: 'helping_hand', badge: 'hand', stat: 'sideJobs', atLeast: 5 },
    { id: 'first_tea', badge: 'tea', stat: 'teaCups', atLeast: 1 },
    { id: 'tea_lover', badge: 'tea', stat: 'teaCups', atLeast: 20 },
    { id: 'first_page', badge: 'page', stat: 'pages', atLeast: 1 },
    { id: 'poetry_reader', badge: 'page', stat: 'pages', atLeast: 12 },
    { id: 'all_pages', badge: 'page', stat: 'pages', atLeast: 24 },
    { id: 'first_photo', badge: 'lens', stat: 'photos', atLeast: 1 },
    { id: 'good_neighbour', badge: 'hand', stat: 'streetHelp', atLeast: 3 },
    { id: 'taxi_driver', badge: 'taxi', stat: 'fares', atLeast: 10 },
    { id: 'lay_low', badge: 'flag', stat: 'heatEscapes', atLeast: 1 },
    { id: 'domino_champion', badge: 'tea', stat: 'dominoWins', atLeast: 3 },
    { id: 'savings', badge: 'star', stat: 'cashEarned', atLeast: 10_000 },
    { id: 'first_meal', badge: 'tea', stat: 'meals', atLeast: 1, module: 'food' },
    // All six welcome tasks: `welcome` holds one bit per task, so 63 means every bit is set.
    { id: 'welcome_done', badge: 'star', stat: 'welcome', atLeast: 63, module: 'dayList' },
    { id: 'album_first', badge: 'lens', found: 'photo', atLeast: 1, module: 'album' },
    { id: 'album_seven', badge: 'lens', found: 'photo', atLeast: 7, module: 'album' },
  ]);

const IdSchema = z
  .string()
  .regex(/^[a-z0-9_]+$/)
  .max(64);

/**
 * What the feature layer saves. Capped so a full block (~10 KB) still fits the server's 16 KB request limit
 * together with the rest of the progress. Unknown stat ids and ids are kept (a newer build's data survives an older client);
 * every list is capped.
 */
export const FeatureSaveSchema = z.object({
  stats: z
    .record(
      z
        .string()
        .regex(/^[a-zA-Z0-9_]+$/)
        .max(64),
      z.number().min(0).max(STAT_MAX),
    )
    .refine((r) => Object.keys(r).length <= 64, 'too many stats'),
  milestones: z.array(IdSchema).max(64),
  /** Collected one-offs (poem pages, landmark photos …) as `<kind>:<id>`. */
  found: z
    .array(
      z
        .string()
        .regex(/^[a-z]+:[a-z0-9_]+$/)
        .max(40),
    )
    .max(160),
  /**
   * One opaque block per feature module (`module.save`), checked against that module's own schema whenever it is read
   * back. Capped as a whole so a buggy module can never push the save past the server limit.
   */
  slices: z
    .record(
      z
        .string()
        .regex(/^[a-zA-Z0-9]+$/)
        .max(40),
      z.unknown(),
    )
    .refine((r) => JSON.stringify(r).length <= SLICES_MAX_CHARS, 'feature slices too large')
    .optional(),
});
export type FeatureSave = z.infer<typeof FeatureSaveSchema>;

export const NEW_FEATURE_SAVE: FeatureSave = { stats: {}, milestones: [], found: [] };
