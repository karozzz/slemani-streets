import { z } from 'zod';
import { FeatureSaveSchema } from './features.js';

/**
 * Player character and saved progress (shared by the game client and the `/api` server functions).
 * Appearance is stored as small indices into the palettes below, so saves stay tiny and always valid.
 */

type Rgb = readonly [number, number, number];

/**
 * Number of skin tones in `SKIN_TONES` (content/pedestrians.ts). Kept as a constant so this file has no local
 * imports — the `/api` server functions load it directly (a unit test keeps the two in sync).
 */
export const SKIN_TONE_COUNT = 5;

/** Outfits the player can wear (adult ped models; GDD §6.2: modern or traditional). */
export const PLAYER_OUTFITS = [
  'm_modern_casual',
  'm_tracksuit',
  'm_formal',
  'm_rank_choxa',
  'f_modern',
  'f_modern_hijab',
  'f_kras',
  'f_abaya',
  // Realistic-cast outfits (ADR-045): offered while `?chars=real` is on; drawn with their base outfit's procedural body
  // otherwise. Append-only (saves store the id).
  'm_shirt',
  'm_jacket',
  'm_rank_choxa_stripe',
  'f_coat',
] as const;
export type PlayerOutfit = (typeof PLAYER_OUTFITS)[number];

/** The outfits the procedural people are built for (the first eight player outfits). */
export type BaseOutfit = Exclude<PlayerOutfit, 'm_shirt' | 'm_jacket' | 'm_rank_choxa_stripe' | 'f_coat'>;
const BASE_OF: Readonly<Record<Exclude<PlayerOutfit, BaseOutfit>, BaseOutfit>> = {
  m_shirt: 'm_modern_casual',
  m_jacket: 'm_modern_casual',
  m_rank_choxa_stripe: 'm_rank_choxa',
  f_coat: 'f_modern_hijab',
};

/** The procedural outfit drawn for a player outfit (itself, or the nearest one for a realistic-cast outfit). */
export function baseOutfit(outfit: PlayerOutfit): BaseOutfit {
  return outfit in BASE_OF ? BASE_OF[outfit as keyof typeof BASE_OF] : (outfit as BaseOutfit);
}

/**
 * Hair styles (ignored by outfits that cover the hair: hijab, abaya; the jamana keeps its own). Append-only: saves
 * store the id, so the first four keep their meaning.
 */
export const HAIR_STYLES = [
  'short',
  'long',
  'none',
  'elder',
  'sidepart',
  'full',
  'buzz',
  'ponytail',
  'bun',
  'braid',
  'bob',
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const HAIR_COLORS: readonly Rgb[] = [
  [0.06, 0.05, 0.04],
  [0.14, 0.09, 0.06],
  [0.26, 0.16, 0.09],
  [0.42, 0.28, 0.16],
  [0.55, 0.53, 0.5],
  [0.82, 0.8, 0.76],
];

/** Clothing colours for top, bottom and shoes (one palette, any slot). */
export const CLOTH_COLORS: readonly Rgb[] = [
  [0.92, 0.92, 0.9],
  [0.1, 0.1, 0.12],
  [0.16, 0.13, 0.12],
  [0.2, 0.3, 0.5],
  [0.17, 0.22, 0.34],
  [0.55, 0.12, 0.12],
  [0.35, 0.42, 0.3],
  [0.62, 0.62, 0.6],
  [0.45, 0.4, 0.32],
  [0.6, 0.45, 0.25],
  [0.12, 0.3, 0.32],
  [0.5, 0.3, 0.45],
];

export const CharacterSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(20)
    // Letters, marks, digits and the zero-width non-joiner some Kurdish and Persian keyboards type inside words.
    .regex(/^[\p{L}\p{M}\p{N}\u200C '_.-]+$/u),
  outfit: z.enum(PLAYER_OUTFITS),
  skin: z
    .number()
    .int()
    .min(0)
    .max(SKIN_TONE_COUNT - 1),
  hair: z.enum(HAIR_STYLES),
  hairColor: z
    .number()
    .int()
    .min(0)
    .max(HAIR_COLORS.length - 1),
  moustache: z.boolean(),
  /**
   * Full beard (with the moustache; a beard without one reads as moustache + beard). Added after saves existed:
   * older saves have neither field and take the default, so they still parse clean.
   */
  beard: z.boolean().default(false),
  /** Body build, index into `REALISTIC_HUMANS.builds` (slim, average, heavy); only the realistic bodies show it. */
  build: z.number().int().min(0).max(2).default(1),
  top: z
    .number()
    .int()
    .min(0)
    .max(CLOTH_COLORS.length - 1),
  bottom: z
    .number()
    .int()
    .min(0)
    .max(CLOTH_COLORS.length - 1),
  shoes: z
    .number()
    .int()
    .min(0)
    .max(CLOTH_COLORS.length - 1),
});
export type Character = z.infer<typeof CharacterSchema>;

export const FACIAL_HAIR = ['none', 'moustache', 'beard'] as const;
export type FacialHair = (typeof FACIAL_HAIR)[number];

/** The creator's one facial hair choice over the two saved flags (a beard always comes with its moustache). */
export function facialHairOf(c: Pick<Character, 'moustache' | 'beard'>): FacialHair {
  return c.beard ? 'beard' : c.moustache ? 'moustache' : 'none';
}

export function withFacialHair<T extends Character>(c: T, f: FacialHair): T {
  return { ...c, moustache: f !== 'none', beard: f === 'beard' };
}

export const DEFAULT_CHARACTER: Character = CharacterSchema.parse({
  name: 'Karwan',
  outfit: 'm_modern_casual',
  skin: 2,
  hair: 'short',
  hairColor: 0,
  moustache: false,
  beard: false,
  build: 1,
  top: 2,
  bottom: 4,
  shoes: 1,
});

/**
 * Rebuilds a character from a possibly damaged save: every field that still validates is kept and each broken or
 * missing one takes the default's value (an outfit id renamed between builds must not throw away the name and
 * look). Null when nothing at all is usable (not an object, or no valid field), which means "no character yet" and
 * opens the creator.
 */
export function salvageCharacter(raw: unknown): Character | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const rebuilt: Record<string, unknown> = {};
  let valid = 0;
  for (const key of Object.keys(CharacterSchema.shape) as (keyof Character)[]) {
    const parsed = CharacterSchema.shape[key].safeParse(source[key]);
    // A field with a default (added later) parses even when absent: it alone doesn't make a save usable.
    if (parsed.success && source[key] !== undefined) valid++;
    rebuilt[key] = parsed.success ? parsed.data : DEFAULT_CHARACTER[key];
  }
  return valid > 0 ? CharacterSchema.parse(rebuilt) : null;
}

/** Upper bounds the server enforces on saved progress (basic sanity, not anti-cheat). */
export const PROGRESS_LIMITS = {
  cash: 1_000_000_000,
  xp: 100_000_000,
  missions: 500,
  playSeconds: 315_360_000,
} as const;

/** Highest step index a saved mission checkpoint may carry. */
export const CHECKPOINT_MAX_STEP = 64;

const MissionIdSchema = z
  .string()
  .regex(/^[a-z0-9_]+$/)
  .max(64);

/** Where an unfinished mission resumes after a reload (optional: old saves and old servers don't have one). */
export const CheckpointSchema = z.object({
  mission: MissionIdSchema,
  step: z.number().int().min(0).max(CHECKPOINT_MAX_STEP),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

export const ProgressSchema = z.object({
  cash: z.number().int().min(0).max(PROGRESS_LIMITS.cash),
  xp: z.number().int().min(0).max(PROGRESS_LIMITS.xp),
  /** Ids of finished missions. */
  completed: z.array(MissionIdSchema).max(PROGRESS_LIMITS.missions),
  checkpoint: CheckpointSchema.optional(),
  /** Total time played (s), shown on the title screen's Continue card. Optional: saves from before it existed. */
  playSeconds: z.number().int().min(0).max(PROGRESS_LIMITS.playSeconds).optional(),
  /** Feature layer (ADR-036): stats, milestones, collectibles. Optional: saves from before it existed. */
  extras: FeatureSaveSchema.optional(),
});
export type Progress = z.infer<typeof ProgressSchema>;

export const NEW_PROGRESS: Progress = { cash: 500, xp: 0, completed: [] };

/** Level curve: XP to go from level L to L+1 is `base · L^exponent`. */
export const LEVEL_CURVE = z
  .object({ base: z.number().positive(), exponent: z.number().positive(), maxLevel: z.number().int().positive() })
  .parse({ base: 100, exponent: 1.35, maxLevel: 50 });
