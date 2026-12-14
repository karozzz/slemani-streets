import { z } from 'zod';
import { facialHairOf, FACIAL_HAIR, PLAYER_OUTFITS, type Character, type HairStyle } from './character';
import { OutfitSchema } from './pedestrians';

/**
 * Realistic characters (ADR-045), behind the `?chars=real` switch until the owner approves the whole cast. Built by
 * `tools/characters/build_character.py` (MakeHuman CC0 bodies and clothes, hand-built traditional and modest
 * garments) and `npm run character -- <id>`.
 */
export const REALISTIC_IDS = [
  'man_casual',
  'man_shirt',
  'man_jacket',
  'man_suit',
  'man_shal',
  'man_shal_stripe',
  'woman_hijab',
  'woman_coat',
  'woman_modern',
  'woman_kras',
] as const;
export type RealisticId = (typeof REALISTIC_IDS)[number];

const ModelSchema = z.object({
  id: z.enum(REALISTIC_IDS),
  url: z.string().endsWith('.glbz'),
  albedoUrl: z.string().endsWith('.ktx2'),
  normalUrl: z.string().endsWith('.ktx2'),
  sex: z.enum(['m', 'f']),
  /** Crowd outfits this model stands in for: it takes their colours and a share of their place in the mix. */
  crowd: z.array(OutfitSchema.shape.id).min(1),
  /** Player outfits worn with this model (creator and tailor); the others keep the procedural body. */
  player: z.array(z.enum(PLAYER_OUTFITS)),
  /**
   * Ankle-length skirt, dress or coat: in the crowd the legs swing about a pivot just above the knee, so the feet
   * stay under the hem (the swing about the hip would kick them out past it).
   */
  longSkirt: z.boolean(),
  /** Hair styles the crowd model carries (tags 1..n; 0 under a headwrap or scarf). */
  hairStyles: z.number().int().min(0).max(3),
  /** Facial hair weights (none, moustache, moustache + beard), or null for a model built without it. */
  beard: z.tuple([z.number().min(0), z.number().min(0), z.number().min(0)]).nullable(),
});
export type RealisticSpec = z.infer<typeof ModelSchema>;

export const RealisticHumansSchema = z.object({
  models: z.array(ModelSchema).min(1),
  /**
   * Share (0..1) of each crowd outfit that has realistic models, drawn with them when the switch is on. All of it: 320
   * people on desktop High cost +0.6–1.6 ms over the procedural crowd (+0.3 ms at Medium), inside the +3 ms budget.
   */
  crowdShare: z.number().min(0).max(1),
  /** How far tinted cloth moves to the person's colour (0 = texture as authored, 1 = fully tinted). */
  tintAmount: z.number().min(0).max(1),
  /** Brightness gain of the tint (the atlas cloth luminance averages about 0.4). */
  tintGain: z.number().positive(),
  /** Texels brighter than this (white shirts, light stripes, coins) start keeping their own colour... */
  keepWhiteFrom: z.number().min(0).max(1),
  /** ...and keep it fully from this brightness. */
  keepWhiteTo: z.number().min(0).max(1),
  /** Leg pivot height above the knee joint (m) for long-skirt bodies in the crowd. */
  skirtPivotAboveKnee: z.number().min(0),
  /**
   * The player in a long skirt: most thigh swing and swing-phase knee flex (rad). Her legs are skinned bones that swing
   * about the hip, so a full stride or a running heel kick puts the shoe out behind the hem.
   */
  skirtThighMax: z.number().positive(),
  skirtKneeMax: z.number().min(0),
  /** Woven wool and cotton (every cloth slot): matte, no sheen. */
  clothRoughness: z.number().min(0).max(1),
  /**
   * Sequins, embroidery, gold braid and coins: the build marks them with an albedo alpha below 1, fully shiny at this
   * alpha (`SHINE_ALPHA` in build_character.py).
   */
  shineAlpha: z.number().min(0.5).max(1),
  shineRoughness: z.number().min(0).max(1),
  shineMetalness: z.number().min(0).max(1),
  /**
   * Hair textures are levelled to one mean brightness (`HAIR_LUMA` 0.25 sRGB in the build, about 0.055 once sampled
   * linear): its inverse maps the strand texture to the person's hair colour on average.
   */
  hairGain: z.number().positive(),
  /** Crowd builds: model width (x and z) for slim to heavy people, drawn by weight (height comes from the outfit scale). */
  builds: z
    .array(z.object({ width: z.number().min(0.8).max(1.25), weight: z.number().min(0) }))
    .min(1)
    .max(3),
});

/** Modern men on the street: about a third clean-shaven, a third with a moustache, a third bearded. */
const MEN_BEARDS: RealisticSpec['beard'] = [0.35, 0.3, 0.35];
/** Older men in shal u shapik: moustaches and beards are the norm. */
const ELDER_BEARDS: RealisticSpec['beard'] = [0.15, 0.45, 0.4];

const model = (
  id: RealisticId,
  crowd: RealisticSpec['crowd'],
  player: RealisticSpec['player'],
  longSkirt = false,
  hairStyles = 0,
  beard: RealisticSpec['beard'] = null,
): RealisticSpec => ({
  id,
  url: `/models/characters/${id}.glbz`,
  albedoUrl: `/models/characters/${id}_albedo.ktx2`,
  normalUrl: `/models/characters/${id}_normal.ktx2`,
  sex: id.startsWith('woman') ? 'f' : 'm',
  crowd,
  player,
  longSkirt,
  hairStyles,
  beard,
});

export const REALISTIC_HUMANS = RealisticHumansSchema.parse({
  models: [
    model('man_casual', ['m_modern_casual'], ['m_modern_casual'], false, 3, MEN_BEARDS),
    model('man_shirt', ['m_modern_casual'], ['m_shirt'], false, 3, MEN_BEARDS),
    model('man_jacket', ['m_modern_casual'], ['m_jacket'], false, 3, MEN_BEARDS),
    model('man_suit', ['m_formal'], ['m_formal'], false, 3, MEN_BEARDS),
    model('man_shal', ['m_rank_choxa'], ['m_rank_choxa'], false, 0, ELDER_BEARDS),
    model('man_shal_stripe', ['m_rank_choxa'], ['m_rank_choxa_stripe'], false, 2, ELDER_BEARDS),
    model('woman_hijab', ['f_modern_hijab'], ['f_modern_hijab'], true),
    model('woman_coat', ['f_abaya', 'f_modern_hijab'], ['f_abaya', 'f_coat'], true),
    model('woman_modern', ['f_modern'], ['f_modern'], false, 3),
    model('woman_kras', ['f_kras'], ['f_kras'], true, 1),
  ],
  crowdShare: 1,
  tintAmount: 0.75,
  tintGain: 2.2,
  keepWhiteFrom: 0.62,
  keepWhiteTo: 0.85,
  skirtPivotAboveKnee: 0.1,
  skirtThighMax: 0.22,
  skirtKneeMax: 0.3,
  clothRoughness: 0.96,
  shineAlpha: 0.7,
  shineRoughness: 0.42,
  shineMetalness: 0.35,
  hairGain: 18,
  builds: [
    { width: 0.93, weight: 0.3 },
    { width: 1, weight: 0.4 },
    { width: 1.09, weight: 0.3 },
  ],
});

function weighted(weights: readonly number[], rnd: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rnd() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i] ?? 0;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/** A crowd person's look, as the shader reads it from the instance's free colour slot (`encodeLook`). */
export interface Look {
  /** Hair style tag, 1..hairStyles (0 when the model has none). */
  hair: number;
  /** 0 none, 1 moustache, 2 moustache + beard. */
  beard: number;
  /** Index into `builds`. */
  build: number;
}

/** Draws a person's hair style (uniform), facial hair and build (by weight) for a realistic crowd model. */
export function pickLook(spec: RealisticSpec, rnd: () => number): Look {
  return {
    hair: spec.hairStyles > 0 ? 1 + Math.min(spec.hairStyles - 1, Math.floor(rnd() * spec.hairStyles)) : 0,
    beard: spec.beard ? weighted(spec.beard, rnd) : 0,
    build: weighted(
      REALISTIC_HUMANS.builds.map((b) => b.weight),
      rnd,
    ),
  };
}

/** Packs a look into one float (hair + 4 beard + 16 build), decoded in `createRealisticCrowdMaterial`. */
export function encodeLook(look: Look): number {
  return look.hair + 4 * look.beard + 16 * look.build;
}

/**
 * The realistic hair (look tag) each creator style is worn as: tag 1 is the model's own cut, 2 and 3 its alternates
 * (men: other short cuts; woman_modern: bob, ponytail). 0 shows no hair (shaved head; the brows stay).
 */
const REAL_HAIR: Readonly<Record<HairStyle, number>> = {
  short: 1,
  long: 1,
  none: 0,
  elder: 1,
  sidepart: 2,
  full: 3,
  buzz: 1,
  ponytail: 3,
  bun: 3,
  braid: 1,
  bob: 2,
};

/** The player's look on a realistic model: the creator's hair style, facial hair (men) and build. */
export function playerLook(spec: RealisticSpec, c: Character): Look {
  const tag = REAL_HAIR[c.hair];
  return {
    hair: spec.hairStyles === 0 ? 0 : tag > spec.hairStyles ? 1 : tag,
    beard: spec.beard ? FACIAL_HAIR.indexOf(facialHairOf(c)) : 0,
    build: c.build,
  };
}

/** Whether a piece with look tag `tag` (0 always, 1–3 hair style, 4 moustache, 5 beard) shows for `look`. */
export function lookShows(tag: number, look: Look): boolean {
  return tag === 0 || (tag <= 3 ? tag === look.hair : tag === 4 ? look.beard > 0 : look.beard > 1);
}

/** The realistic model a player outfit is worn with, if any. */
export function realisticFor(outfit: (typeof PLAYER_OUTFITS)[number]): RealisticSpec | undefined {
  return REALISTIC_HUMANS.models.find((m) => m.player.includes(outfit));
}

/** The cast split for streaming: the player's own model first (0.5 MB, before play), the other nine after the ring. */
export function splitCast(outfit: (typeof PLAYER_OUTFITS)[number]): {
  readonly player: readonly RealisticSpec[];
  readonly rest: readonly RealisticSpec[];
} {
  const own = realisticFor(outfit);
  return {
    player: own ? [own] : [],
    rest: REALISTIC_HUMANS.models.filter((m) => m !== own),
  };
}
