import { z } from 'zod';

/**
 * Crowd content (handoff §6.7, §9.2, Appendix B). Outfit palettes and district mixes are DATA that G tunes to what
 * he sees on the street. Colours are linear-ish RGB 0–1. Parts: skin, hair, top, bottom, shoes, accent, headwear.
 */
const RGB = z.tuple([z.number(), z.number(), z.number()]);
const Palette = z.array(RGB).min(1);

export const OutfitSchema = z.object({
  id: z.enum([
    'm_rank_choxa',
    'm_modern_casual',
    'm_tracksuit',
    'm_formal',
    'f_kras',
    'f_modern',
    'f_modern_hijab',
    'f_abaya',
    'k_child',
  ]),
  /** Same cloth family for top and bottom (rank u choxa is one fabric). */
  matchingSuit: z.boolean(),
  top: Palette,
  bottom: Palette,
  shoes: Palette,
  accent: Palette,
  headwear: Palette,
  hair: Palette,
  /** Walk speed range m/s. */
  speed: z.tuple([z.number(), z.number()]),
  scale: z.tuple([z.number(), z.number()]),
});
export type Outfit = z.infer<typeof OutfitSchema>;
export type OutfitId = Outfit['id'];

/** Body build of an adult figure; children share the man's (the whole model is scaled down). */
export const BODY_SEXES = ['man', 'woman'] as const;
export type BodySex = (typeof BODY_SEXES)[number];

export const BodyShapeSchema = z.object({
  /** Torso half widths (rx, m) at the shoulder (y 1.36), chest (1.25), waist (1.08) and hip (0.92) rings. */
  shoulder: z.number().positive(),
  chest: z.number().positive(),
  waist: z.number().positive(),
  hip: z.number().positive(),
  /** Half width of the trouser band at the hips. */
  pelvis: z.number().positive(),
  /** Extra chest depth (m) at y 1.27 (kept tiny: no bust shaping). */
  chestDepth: z.number().min(0).max(0.01),
  /** Leg centre offset from the middle line, thigh / calf / ankle half widths. */
  legX: z.number().positive(),
  thigh: z.number().positive(),
  calf: z.number().positive(),
  ankle: z.number().positive(),
  /** Arm centre offset, and arm / hand / shoe size relative to the man's. */
  armX: z.number().positive(),
  armScale: z.number().positive(),
  handScale: z.number().positive(),
  shoeScale: z.number().positive(),
  /** Neck radius and the jaw width factor of the head (1 = no taper). */
  neck: z.number().positive(),
  jaw: z.number().positive().max(1),
  /** Ear size relative to the man's. */
  ear: z.number().positive(),
});
export type BodyShape = z.infer<typeof BodyShapeSchema>;

export const BODY_SHAPES: Readonly<Record<BodySex, BodyShape>> = z
  .object({ man: BodyShapeSchema, woman: BodyShapeSchema })
  .parse({
    man: {
      shoulder: 0.215,
      chest: 0.185,
      waist: 0.155,
      hip: 0.16,
      pelvis: 0.168,
      chestDepth: 0,
      legX: 0.088,
      thigh: 0.078,
      calf: 0.056,
      ankle: 0.04,
      armX: 0.225,
      armScale: 1,
      handScale: 1,
      shoeScale: 1,
      neck: 0.048,
      jaw: 0.88,
      ear: 1,
    },
    woman: {
      shoulder: 0.172,
      chest: 0.162,
      // Waist / hip ≈ 0.71: a clearly female but modest outline (CLAUDE.md), the bust bump well under its cap.
      waist: 0.13,
      hip: 0.182,
      pelvis: 0.178,
      chestDepth: 0.006,
      legX: 0.082,
      thigh: 0.084,
      calf: 0.05,
      ankle: 0.034,
      armX: 0.195,
      armScale: 0.85,
      handScale: 0.85,
      shoeScale: 0.85,
      neck: 0.034,
      jaw: 0.8,
      ear: 0.85,
    },
  });

/** Which build an outfit wears (women's outfits are `f_`; men and the child use the man's). */
export const bodySexOf = (outfit: string): BodySex => (outfit.startsWith('f_') ? 'woman' : 'man');

/** Natural Kurdish skin tones (no caricature). */
export const SKIN_TONES: ReadonlyArray<readonly [number, number, number]> = [
  [0.86, 0.7, 0.58],
  [0.8, 0.62, 0.5],
  [0.74, 0.56, 0.43],
  [0.68, 0.5, 0.38],
  [0.9, 0.76, 0.65],
];

const HAIR_DARK: Array<[number, number, number]> = [
  [0.06, 0.05, 0.05],
  [0.12, 0.08, 0.06],
  [0.2, 0.14, 0.1],
];
const HAIR_ELDER: Array<[number, number, number]> = [
  [0.55, 0.55, 0.53],
  [0.75, 0.74, 0.72],
  [0.3, 0.28, 0.26],
];

export const OUTFITS: readonly Outfit[] = z.array(OutfitSchema).parse([
  {
    id: 'm_rank_choxa',
    matchingSuit: true,
    // Grey, brown, olive, khaki, cream, charcoal (Appendix B.1).
    top: [
      [0.42, 0.4, 0.37],
      [0.4, 0.31, 0.22],
      [0.38, 0.38, 0.27],
      [0.6, 0.54, 0.4],
      [0.78, 0.73, 0.62],
      [0.2, 0.2, 0.21],
    ],
    bottom: [[0, 0, 0]],
    shoes: [[0.93, 0.92, 0.88]],
    // Pishtên sash: contrasting, plain or striped.
    accent: [
      [0.62, 0.52, 0.3],
      [0.3, 0.22, 0.16],
      [0.5, 0.1, 0.1],
      [0.18, 0.25, 0.4],
      [0.7, 0.68, 0.62],
    ],
    // Jamana: Slemani black / grey / white checks read as a mid grey or near-black/off-white from a distance.
    headwear: [
      [0.15, 0.15, 0.16],
      [0.5, 0.5, 0.5],
      [0.82, 0.82, 0.8],
      [0.32, 0.32, 0.33],
    ],
    hair: [...HAIR_ELDER, ...HAIR_DARK],
    speed: [0.9, 1.25],
    scale: [0.94, 1.06],
  },
  {
    id: 'm_modern_casual',
    matchingSuit: false,
    top: [
      [0.9, 0.9, 0.88],
      [0.1, 0.1, 0.12],
      [0.2, 0.3, 0.5],
      [0.55, 0.12, 0.12],
      [0.35, 0.42, 0.3],
      [0.62, 0.62, 0.6],
    ],
    bottom: [
      [0.15, 0.2, 0.32],
      [0.1, 0.1, 0.11],
      [0.45, 0.4, 0.32],
      [0.3, 0.32, 0.36],
    ],
    shoes: [
      [0.9, 0.9, 0.9],
      [0.1, 0.1, 0.1],
      [0.35, 0.25, 0.18],
    ],
    accent: [[0.2, 0.2, 0.2]],
    headwear: [[0.1, 0.1, 0.1]],
    hair: HAIR_DARK,
    speed: [1.1, 1.5],
    scale: [0.95, 1.07],
  },
  {
    id: 'm_tracksuit',
    matchingSuit: false,
    top: [
      [0.08, 0.08, 0.1],
      [0.12, 0.18, 0.4],
      [0.45, 0.45, 0.47],
      [0.1, 0.3, 0.18],
    ],
    bottom: [
      [0.08, 0.08, 0.1],
      [0.12, 0.18, 0.4],
      [0.45, 0.45, 0.47],
    ],
    shoes: [
      [0.92, 0.92, 0.92],
      [0.1, 0.1, 0.1],
    ],
    accent: [
      [0.92, 0.92, 0.92],
      [0.8, 0.1, 0.1],
    ],
    headwear: [[0.1, 0.1, 0.1]],
    hair: HAIR_DARK,
    speed: [1.2, 1.6],
    scale: [0.95, 1.05],
  },
  {
    id: 'm_formal',
    matchingSuit: true,
    top: [
      [0.1, 0.1, 0.12],
      [0.18, 0.19, 0.24],
      [0.28, 0.28, 0.3],
      [0.22, 0.17, 0.13],
    ],
    bottom: [[0, 0, 0]],
    shoes: [
      [0.05, 0.05, 0.05],
      [0.2, 0.12, 0.08],
    ],
    accent: [
      [0.4, 0.08, 0.1],
      [0.12, 0.18, 0.36],
      [0.3, 0.3, 0.32],
    ],
    headwear: [[0.1, 0.1, 0.1]],
    hair: [...HAIR_DARK, ...HAIR_ELDER],
    speed: [1.1, 1.4],
    scale: [0.96, 1.06],
  },
  {
    id: 'f_kras',
    matchingSuit: false,
    // Jewel tones: turquoise, crimson, gold, emerald, burgundy, violet (Appendix B.2).
    top: [[0, 0, 0]],
    bottom: [
      [0.1, 0.55, 0.58],
      [0.65, 0.08, 0.15],
      [0.78, 0.6, 0.15],
      [0.08, 0.45, 0.25],
      [0.42, 0.06, 0.14],
      [0.35, 0.15, 0.5],
    ],
    shoes: [[0.12, 0.1, 0.1]],
    accent: [
      [0.75, 0.58, 0.2],
      [0.08, 0.1, 0.25],
      [0.5, 0.05, 0.1],
      [0.05, 0.25, 0.15],
    ],
    headwear: [
      [0.9, 0.86, 0.8],
      [0.8, 0.7, 0.5],
    ],
    hair: HAIR_DARK,
    speed: [0.85, 1.15],
    scale: [0.92, 1.02],
  },
  {
    id: 'f_modern',
    matchingSuit: false,
    top: [
      [0.92, 0.9, 0.86],
      [0.12, 0.12, 0.14],
      [0.7, 0.45, 0.5],
      [0.3, 0.4, 0.55],
      [0.55, 0.45, 0.32],
    ],
    bottom: [
      [0.15, 0.2, 0.32],
      [0.1, 0.1, 0.11],
      [0.6, 0.55, 0.48],
    ],
    shoes: [
      [0.1, 0.1, 0.1],
      [0.85, 0.85, 0.85],
      [0.4, 0.25, 0.18],
    ],
    accent: [
      [0.3, 0.18, 0.12],
      [0.1, 0.1, 0.1],
      [0.75, 0.6, 0.45],
    ],
    headwear: [[0.1, 0.1, 0.1]],
    hair: [...HAIR_DARK, [0.32, 0.2, 0.12]],
    speed: [1.0, 1.4],
    scale: [0.92, 1.03],
  },
  {
    id: 'f_modern_hijab',
    matchingSuit: false,
    top: [
      [0.2, 0.2, 0.24],
      [0.45, 0.35, 0.3],
      [0.62, 0.58, 0.52],
      [0.25, 0.3, 0.42],
      [0.15, 0.25, 0.2],
    ],
    bottom: [
      [0.1, 0.1, 0.12],
      [0.2, 0.22, 0.3],
      [0.35, 0.3, 0.26],
    ],
    shoes: [[0.1, 0.1, 0.1]],
    accent: [
      [0.3, 0.18, 0.12],
      [0.1, 0.1, 0.1],
    ],
    headwear: [
      [0.85, 0.82, 0.78],
      [0.12, 0.12, 0.14],
      [0.55, 0.4, 0.42],
      [0.3, 0.4, 0.5],
      [0.62, 0.55, 0.45],
      [0.35, 0.13, 0.2],
      [0.43, 0.42, 0.3],
    ],
    hair: HAIR_DARK,
    speed: [0.95, 1.3],
    scale: [0.92, 1.02],
  },
  {
    id: 'f_abaya',
    matchingSuit: false,
    top: [
      [0.04, 0.04, 0.05],
      [0.08, 0.08, 0.1],
    ],
    bottom: [[0.05, 0.05, 0.06]],
    shoes: [[0.05, 0.05, 0.05]],
    accent: [[0.05, 0.05, 0.05]],
    headwear: [
      [0.04, 0.04, 0.05],
      [0.1, 0.1, 0.12],
    ],
    hair: HAIR_DARK,
    speed: [0.85, 1.15],
    scale: [0.92, 1.02],
  },
  {
    id: 'k_child',
    matchingSuit: false,
    top: [
      [0.85, 0.2, 0.2],
      [0.2, 0.45, 0.8],
      [0.95, 0.8, 0.2],
      [0.3, 0.65, 0.35],
      [0.92, 0.92, 0.92],
    ],
    bottom: [
      [0.15, 0.2, 0.32],
      [0.1, 0.1, 0.11],
      [0.5, 0.45, 0.4],
    ],
    shoes: [
      [0.9, 0.9, 0.9],
      [0.2, 0.3, 0.7],
    ],
    accent: [[0.2, 0.2, 0.2]],
    headwear: [[0.1, 0.1, 0.1]],
    hair: HAIR_DARK,
    speed: [1.0, 1.6],
    scale: [0.85, 1.05],
  },
]);

/**
 * Crowd mix by area (fractions, normalised at load). `core` = old town / bazaar / Sara Square;
 * `city` = everywhere else. Default numbers from handoff §9.2 — **G tunes these**.
 */
export const CROWD_MIX: Record<'core' | 'city', Partial<Record<OutfitId, number>>> = {
  core: {
    m_modern_casual: 0.3,
    m_rank_choxa: 0.2,
    m_tracksuit: 0.07,
    m_formal: 0.05,
    f_modern: 0.13,
    f_modern_hijab: 0.12,
    f_abaya: 0.04,
    f_kras: 0.03,
    k_child: 0.06,
  },
  city: {
    m_modern_casual: 0.3,
    m_rank_choxa: 0.1,
    m_tracksuit: 0.1,
    m_formal: 0.05,
    f_modern: 0.15,
    f_modern_hijab: 0.14,
    f_abaya: 0.03,
    f_kras: 0.02,
    k_child: 0.11,
  },
};

/** Old-core radius around Sara Square for the `core` mix. */
export const CORE_RADIUS_M = 700;

export const AnimalSchema = z.object({
  id: z.enum(['cat', 'dog']),
  coat: Palette,
  secondary: Palette,
  speed: z.tuple([z.number(), z.number()]),
  scale: z.tuple([z.number(), z.number()]),
  /** Share of animals of this kind in the old core vs elsewhere. */
  coreShare: z.number().min(0).max(1),
  cityShare: z.number().min(0).max(1),
});
export type Animal = z.infer<typeof AnimalSchema>;

export const ANIMALS: readonly Animal[] = z.array(AnimalSchema).parse([
  {
    id: 'cat',
    coat: [
      [0.85, 0.5, 0.2],
      [0.08, 0.08, 0.08],
      [0.9, 0.88, 0.84],
      [0.45, 0.42, 0.38],
      [0.55, 0.4, 0.28],
    ],
    secondary: [
      [0.95, 0.93, 0.9],
      [0.2, 0.18, 0.16],
    ],
    speed: [0.5, 1.2],
    scale: [0.85, 1.1],
    coreShare: 0.85,
    cityShare: 0.6,
  },
  {
    id: 'dog',
    coat: [
      [0.7, 0.55, 0.35],
      [0.4, 0.28, 0.18],
      [0.12, 0.1, 0.09],
      [0.85, 0.8, 0.7],
    ],
    secondary: [
      [0.92, 0.88, 0.8],
      [0.2, 0.15, 0.12],
    ],
    speed: [0.8, 1.6],
    scale: [0.85, 1.1],
    coreShare: 0.15,
    cityShare: 0.4,
  },
]);

/** Crowd motion tunables: lanes, personal space, turning, idle life and hit flinch (WalkerCrowd). */
export const CrowdMotionSchema = z.object({
  /** Keep-right lane offset range from the path centre line (m); capped by the kind's `lateral`. */
  laneMin: z.number().positive(),
  laneMax: z.number().positive(),
  /** How fast (rad/s) the lane offset swings round a path corner. */
  laneTurnRate: z.number().positive(),
  /** Neighbours closer than this (m) push each other apart. */
  personalSpace: z.number().positive(),
  /** Separation push gain (1/s). */
  separationGain: z.number().positive(),
  /** A neighbour inside this distance (m) straight ahead slows the walker. */
  aheadDistance: z.number().positive(),
  /** Half width (m) of the corridor ahead that counts as straight ahead. */
  aheadHalfWidth: z.number().positive(),
  /** Speed factor while someone is straight ahead. */
  aheadSlow: z.number().min(0).max(1),
  /** Sideways speed (m/s) used to step around someone straight ahead. */
  sidestepSpeed: z.number().nonnegative(),
  /** Turn rates (rad/s) when walking and when fleeing or panicking. */
  turnRateWalk: z.number().positive(),
  turnRateFlee: z.number().positive(),
  /** Standing time (s) at a dead end before walking back: base plus random spread. */
  deadEndIdleBase: z.number().nonnegative(),
  /** A path-end hop longer than this (m) crosses a road: the walker waits at the kerb while a car is coming. */
  crossMinGap: z.number().positive(),
  /** A car that reaches the crossing within this many seconds makes the walker wait. */
  crossWaitSeconds: z.number().positive(),
  /** Seconds between looks while waiting at the kerb. */
  crossWaitStep: z.number().positive(),
  deadEndIdleSpread: z.number().nonnegative(),
  /** Step-in-place gait amplitude while the heading differs by more than `turnInPlaceAngle` (rad). */
  turnInPlaceAmp: z.number().nonnegative(),
  turnInPlaceAngle: z.number().positive(),
  /** Gait phase speed (rad/s) while stepping in place. */
  turnInPlaceRate: z.number().positive(),
  /** Idle sway: gait amplitude range and phase speed range (rad/s). */
  idleAmp: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
  idleRate: z.tuple([z.number().positive(), z.number().positive()]),
  /** Seconds between looking around while standing, and the look range either side of the path heading (deg). */
  lookInterval: z.tuple([z.number().positive(), z.number().positive()]),
  lookRangeDeg: z.number().nonnegative(),
  /** Hit flinch: duration (s), speed factor, forward hunch (rad) and push away from the shooter (m). */
  hurtSeconds: z.number().positive(),
  hurtSpeed: z.number().min(0).max(1),
  hurtPitch: z.number().nonnegative(),
  hurtPush: z.number().nonnegative(),
  /** A shopkeeper's greeting nod: duration (s) and forward bow (rad). */
  nodSeconds: z.number().positive(),
  nodPitch: z.number().nonnegative(),
  /** Smallest gait stride (m per cycle) the phase maths divides by. */
  minStride: z.number().positive(),
  /** Speed (m/s) below which a walker counts as standing, and the width of the blend into walking. */
  standSpeed: z.number().nonnegative(),
  standBlend: z.number().positive(),
  /** On-foot player as a person in the way: body radius (m) inside which a walker is pushed clear. */
  personBody: z.number().positive(),
  /** Corridor ahead (length and half width, m) in which the player slows a walker and makes it step to its right. */
  personAheadDistance: z.number().positive(),
  personAheadHalfWidth: z.number().positive(),
  /** Speed factor while the player is in that corridor, and the sideways speed (m/s) used to step around. */
  personAheadSlow: z.number().min(0).max(1),
  personSidestepSpeed: z.number().nonnegative(),
  /** Player speed (m/s) above which they count as running at a walker, how far ahead (m) it matters and how wide (m). */
  personRunSpeed: z.number().positive(),
  personRunReach: z.number().positive(),
  personRunHalfWidth: z.number().positive(),
  /** Sideways speed (m/s) of a walker dodging a player who runs at it. */
  personRunSidestep: z.number().nonnegative(),
  /** Player with a gun up: radius (m) of the wider berth and the peak speed (m/s) of the push away. */
  armedRadius: z.number().positive(),
  armedPush: z.number().nonnegative(),
  /** Animals keep this far (m) from the player, backing off at up to this speed (m/s). */
  animalRadius: z.number().positive(),
  animalPush: z.number().nonnegative(),
  /** Chance a spawned adult walks in a group; chance a group has a third member; chance a companion is a child. */
  groupChance: z.number().min(0).max(1),
  groupTrioChance: z.number().min(0).max(1),
  groupFamilyChance: z.number().min(0).max(1),
  /**
   * A child picked for a solo spawn is owed to the next family instead (an adult spawns in its place), up to this
   * many owed at once; past that children spawn alone. Keeps the overall child share at `CROWD_MIX`.
   */
  familyChildCredit: z.number().int().nonnegative(),
  /** Sideways spacing (m) between group members (wider than `personalSpace`), and the rate (1/s) it eases to. */
  groupGap: z.number().positive(),
  groupEase: z.number().positive(),
  /**
   * Fastest a walker closes the gap back to its path (m/s): after a dodge, or the jump onto the next path at a path
   * end (up to 16 m across a street; 40 m for a pulled-out driver). Without it the gap closed in a fraction of a
   * second and people skated across roads.
   */
  driftBackSpeed: z.number().positive(),
  /** Two standing loners closer than this (m) may turn to face each other, with this chance at idle start. */
  chatRadius: z.number().positive(),
  chatChance: z.number().min(0).max(1),
  /** Knock-down animation: stagger before the body goes (s), the ease-in fall (s) and the settle bounce (s). */
  fallStagger: z.number().positive(),
  fallSeconds: z.number().positive(),
  fallSettle: z.number().positive(),
  /** Lean (rad) of the stagger, away from the shooter, and height (m, scale 1) of the settle bounce. */
  fallStaggerLean: z.number().nonnegative(),
  fallBounce: z.number().nonnegative(),
  /** How far (m, scale 1) a crumple sinks on buckling knees, and the clearance of a body resting on its side. */
  crumpleSink: z.number().nonnegative(),
  crumpleSideLift: z.number().positive(),
  /** Chance a knockout shot from the front falls forwards / crumples (the rest fall backwards). */
  fallForwardChance: z.number().min(0).max(1),
  fallCrumpleChance: z.number().min(0).max(1),
  /** Chance a knockout shot from behind crumples instead of falling forwards. */
  fallBehindCrumpleChance: z.number().min(0).max(1),
  /** A hit from the side leans the walker away from it (roll, rad at the peak). */
  hurtLean: z.number().nonnegative(),
  /**
   * Street stools (old core only, allowed outfits only): chance a long idle stop becomes a seat, the shortest stop
   * (s) that can, how long they stay seated (s), the seconds the body takes to lower onto the stool and to rise, the
   * heading error (rad) at which the sit starts after turning to face the road, and how far (m) the road may be.
   */
  sitChance: z.number().min(0).max(1),
  sitMinIdle: z.number().positive(),
  sitSeconds: z.tuple([z.number().positive(), z.number().positive()]),
  sitLowerSeconds: z.number().positive(),
  sitRiseSeconds: z.number().positive(),
  sitTurnTolerance: z.number().positive(),
  sitRoadRange: z.number().positive(),
  /**
   * Seats go on sidewalks only, this far (m) from the sidewalk's centre line on the building side, so the walkway in
   * front stays clear; the sitter sidesteps there at `sitShuffleSpeed` (m/s) while turning to face the road.
   */
  sitEdgeOffset: z.number().nonnegative(),
  sitShuffleSpeed: z.number().positive(),
  /** Animals standing still this long (s) settle into their rest pose (a cat sits, a dog lies); seconds to ease down / get up. */
  restDelay: z.number().nonnegative(),
  restLowerSeconds: z.number().positive(),
  restRiseSeconds: z.number().positive(),
  /** A standing adult glances at the on-foot player passing within this distance (m), for this long (s), once per pass. */
  glanceRadius: z.number().positive(),
  glanceSeconds: z.number().positive(),
  /**
   * Idle spots (open food stalls and shops): a loner walking past within `spotAhead` (m) along its path and
   * `spotSide` (m) across stops there at `spotTryRate` per second; at most `stallPeople` stand at a stall (buyers) and
   * `shopPeople` at a shop (the first is the shopkeeper, facing the street), for `buyerSeconds` / `keeperSeconds`, a
   * `spotGap` (m) apart along the path. Shops keep `shopHours` (clock hours).
   */
  spotAhead: z.number().positive(),
  spotSide: z.number().positive(),
  spotTryRate: z.number().positive(),
  stallPeople: z.number().int().nonnegative(),
  shopPeople: z.number().int().nonnegative(),
  buyerSeconds: z.tuple([z.number().positive(), z.number().positive()]),
  keeperSeconds: z.tuple([z.number().positive(), z.number().positive()]),
  spotGap: z.number().positive(),
  shopHours: z.tuple([z.number().min(0).max(24), z.number().min(0).max(24)]),
  /** Street stools are also allowed within this distance (m) of an open food stall (tea outside the old core). */
  stallSitRadius: z.number().nonnegative(),
  /**
   * Calm flee: someone farther than `calmFleeShare` of a panic radius walks briskly away at `briskSpeed` times their
   * pace instead of running.
   */
  calmFleeShare: z.number().min(0).max(1),
  briskSpeed: z.number().positive(),
  /** Chance an idle loner looks at their phone (a light two-hands pose blend of `phoneWeight`). */
  phoneChance: z.number().min(0).max(1),
  phoneWeight: z.number().min(0).max(1),
});
export type CrowdMotion = z.infer<typeof CrowdMotionSchema>;

export const CROWD_MOTION: CrowdMotion = CrowdMotionSchema.parse({
  laneMin: 0.25,
  laneMax: 0.55,
  laneTurnRate: 3,
  personalSpace: 0.6,
  separationGain: 2,
  aheadDistance: 0.8,
  aheadHalfWidth: 0.4,
  aheadSlow: 0.5,
  sidestepSpeed: 1,
  turnRateWalk: 6,
  turnRateFlee: 12,
  deadEndIdleBase: 0.6,
  crossMinGap: 4,
  crossWaitSeconds: 4,
  crossWaitStep: 0.6,
  deadEndIdleSpread: 0.8,
  turnInPlaceAmp: 0.3,
  turnInPlaceAngle: 0.3,
  turnInPlaceRate: 5,
  idleAmp: [0.05, 0.08],
  idleRate: [0.5, 0.8],
  lookInterval: [4, 8],
  lookRangeDeg: 40,
  hurtSeconds: 0.3,
  hurtSpeed: 0.3,
  hurtPitch: 0.25,
  hurtPush: 0.1,
  nodSeconds: 0.6,
  nodPitch: 0.12,
  minStride: 0.3,
  standSpeed: 0.1,
  standBlend: 0.3,
  personBody: 0.6,
  personAheadDistance: 2.2,
  personAheadHalfWidth: 0.75,
  personAheadSlow: 0.45,
  personSidestepSpeed: 1.8,
  personRunSpeed: 3,
  personRunReach: 7,
  personRunHalfWidth: 1.8,
  personRunSidestep: 3,
  armedRadius: 4,
  armedPush: 1.6,
  animalRadius: 2.5,
  animalPush: 2.5,
  groupChance: 0.3,
  groupTrioChance: 0.25,
  groupFamilyChance: 0.35,
  familyChildCredit: 2,
  groupGap: 0.85,
  groupEase: 3,
  driftBackSpeed: 1.2,
  chatRadius: 2.5,
  chatChance: 0.6,
  fallStagger: 0.15,
  fallSeconds: 0.5,
  fallSettle: 0.3,
  fallStaggerLean: 0.12,
  fallBounce: 0.04,
  crumpleSink: 0.3,
  crumpleSideLift: 0.3,
  fallForwardChance: 0.2,
  fallCrumpleChance: 0.3,
  fallBehindCrumpleChance: 0.15,
  hurtLean: 0.35,
  sitChance: 0.5,
  sitMinIdle: 8,
  sitSeconds: [20, 60],
  sitLowerSeconds: 0.6,
  sitRiseSeconds: 0.4,
  sitTurnTolerance: 0.25,
  sitRoadRange: 30,
  sitEdgeOffset: 0.6,
  sitShuffleSpeed: 0.7,
  restDelay: 3,
  restLowerSeconds: 0.8,
  restRiseSeconds: 0.3,
  glanceRadius: 4,
  glanceSeconds: 1.6,
  spotAhead: 8,
  spotSide: 3.5,
  spotTryRate: 0.6,
  stallPeople: 3,
  shopPeople: 2,
  buyerSeconds: [15, 45],
  keeperSeconds: [90, 240],
  spotGap: 1.1,
  shopHours: [9, 21],
  stallSitRadius: 12,
  calmFleeShare: 0.6,
  briskSpeed: 1.6,
  phoneChance: 0.15,
  phoneWeight: 0.3,
});

const HourPoints = z.array(z.tuple([z.number().min(0).max(24), z.number().min(0)])).min(2);

/**
 * Crowd density through the day (hour, factor of the quality tier's pedestrian target), wrapping at midnight.
 * The old core (Qaysari Bazaar, Citadel streets) is busy all day and empties after the shops shut; the wider city
 * peaks in the cool evening (parks, Shar Park) and is quiet late at night. `groups` is the chance an adult walks
 * with companions (families and friends out in the evening). First guesses for G.
 */
export const CrowdScheduleSchema = z.object({
  core: HourPoints,
  city: HourPoints,
  groups: z.array(z.tuple([z.number().min(0).max(24), z.number().min(0).max(1)])).min(2),
});
export type CrowdSchedule = z.infer<typeof CrowdScheduleSchema>;

export const CROWD_SCHEDULE: CrowdSchedule = CrowdScheduleSchema.parse({
  core: [
    [0, 0.25],
    [5, 0.15],
    [8, 0.7],
    [11, 1],
    [20, 1],
    [22, 0.6],
  ],
  city: [
    [0, 0.25],
    [5, 0.12],
    [8, 0.6],
    [13, 0.75],
    [15, 0.65],
    [18, 1],
    [21, 0.95],
    [23, 0.5],
  ],
  groups: [
    [0, 0.15],
    [9, 0.25],
    [13, 0.3],
    [17, 0.45],
    [21, 0.5],
    [23, 0.25],
  ],
});

/** One quality tier's crowd level of detail: full-detail meshes inside `near` metres, the cheap mesh beyond. */
export const CrowdLodTierSchema = z.object({
  /** Metres from the viewer inside which a pedestrian uses the detailed mesh (0 = always the cheap mesh). */
  near: z.number().min(0),
  /** Whether the detailed (near) crowd casts shadows; the cheap crowd never does. */
  castShadowNear: z.boolean(),
});
export type CrowdLodTier = z.infer<typeof CrowdLodTierSchema>;

export const CrowdLodSchema = z.object({
  high: CrowdLodTierSchema,
  medium: CrowdLodTierSchema,
  low: CrowdLodTierSchema,
  /** A pedestrian goes back to the cheap mesh only this many metres beyond `near` (stops flicker at the boundary). */
  hysteresis: z.number().min(0),
  /** Mission givers are always detailed inside this distance (m), whatever the tier, so they read well when talked to. */
  giverNear: z.number().min(0),
  /** Givers and street-event people are drawn only inside this distance (m); beyond it they are a pixel or two. */
  singleDrawDistance: z.number().positive(),
});
export type CrowdLod = z.infer<typeof CrowdLodSchema>;

export const CROWD_LOD: CrowdLod = CrowdLodSchema.parse({
  high: { near: 40, castShadowNear: true },
  medium: { near: 20, castShadowNear: true },
  low: { near: 0, castShadowNear: false },
  hysteresis: 3,
  giverNear: 12,
  singleDrawDistance: 260,
});

/** Population targets per quality tier (handoff §13: visible peds 760 / 316 / 120; traffic 60 / 30 / 18). */
export const CROWD_TARGETS: Record<'high' | 'medium' | 'low', { peds: number; animals: number; cars: number }> = {
  high: { peds: 320, animals: 36, cars: 45 },
  medium: { peds: 170, animals: 20, cars: 26 },
  low: { peds: 80, animals: 10, cars: 14 },
};
