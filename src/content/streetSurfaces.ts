import { z } from 'zod';

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
const Share = z.number().min(0).max(1);

const ClassCode = z.number().int().min(0).max(7);

/**
 * Junction overlay (src/game/world/junctionGeometry.ts): an asphalt polygon over the overlapping road ribbons where
 * three or more lane-graph edges meet, with zebra crosswalks and stop lines. Distances in metres; per-class arrays
 * are indexed by the nav road class code (trunk 0, primary 1, secondary 2, tertiary 3, residential 4, unclassified 5,
 * living street 6, service 7).
 */
export const JunctionLookSchema = z.object({
  /** Fewest road arms that make a junction surface. */
  minArms: z.number().int().min(3),
  /** Curb radius per class code (rounded asphalt corners). */
  curbRadius: z.array(z.number().positive()).length(8),
  /** Arms closer than this angle (radians) count as one arm (the wider one is kept). */
  mergeAngle: z.number().positive(),
  /** Largest depth a corner may reach along an arm, as a multiple of the widest half width (plus `mouthPad`). */
  mouthPerHalfWidth: z.number().positive(),
  mouthPad: z.number().nonnegative(),
  /** Share of an arm's edge the surface may use. */
  edgeShare: z.number().positive().max(1),
  /** Points per rounded corner (excluding the tangent points). */
  arcSteps: z.number().int().min(1).max(12),
  /** Surface triangles are subdivided to about this size so they follow the terrain. */
  cell: z.number().positive(),
  /** Lift of the surface above the highest baked ribbon, and of the paint above the ribbon beneath it. */
  surfaceLift: z.number().positive(),
  markLift: z.number().positive(),
  /** Asphalt colours matching the baked ribbons: arterial (class <= `majorMaxClass`) and minor streets. */
  asphaltMajor: Rgb,
  asphaltMinor: Rgb,
  majorMaxClass: ClassCode,
  crosswalk: z.object({
    /** A junction gets crosswalks when its best road class code is at most this (primary, secondary, tertiary). */
    junctionMaxClass: ClassCode,
    /** Arms of a qualifying junction get one when their own class code is at most this. */
    approachMaxClass: ClassCode,
    minRoadWidth: z.number().positive(),
    barWidth: z.number().positive(),
    barGap: z.number().positive(),
    /** Bar length along the road. */
    length: z.number().positive(),
    /** Gap between the end of the corner rounding and the crosswalk. */
    setback: z.number().nonnegative(),
    /** Unpainted margin at each curb. */
    edgeMargin: z.number().nonnegative(),
  }),
  stopLine: z.object({
    width: z.number().positive(),
    /** Distance from the crosswalk to the stop line (on the driver's side). */
    gap: z.number().nonnegative(),
    /** Margin left next to the centre line and at the curb. */
    centreMargin: z.number().nonnegative(),
    edgeMargin: z.number().nonnegative(),
    /** Longest paint quad, so long lines follow the terrain. */
    segment: z.number().positive(),
  }),
  /** Share of an arm's edge that the last marking may reach, when the far end is another junction / a plain split. */
  markingRoomBusy: z.number().positive().max(1),
  markingRoomOpen: z.number().positive().max(1),
  paint: Rgb,
  /** Opacity of fully worn paint (1 = never see through). */
  minAlpha: z.number().min(0).max(1),
  /** Streaming of the overlay: per-frame budget, and how far from the player chunks are built. */
  build: z.object({
    frameBudgetMs: z.number().positive(),
    radius: z.number().positive(),
    tierRadiusShare: z.number().positive().max(1),
    /** Wait after the last neighbouring chunk arrived before building (bursts of loads build once). */
    settleSeconds: z.number().nonnegative(),
  }),
});
export type JunctionLook = z.infer<typeof JunctionLookSchema>;

/**
 * Look of asphalt, sidewalks and curbs drawn by RoadMaterial.ts (linear RGB, metres).
 * Research and what is still UNVERIFIED for Slemani: docs/slemani-streets-look.md.
 */
export const StreetSurfacesSchema = z
  .object({
    asphalt: z.object({
      /** Size of the aggregate grain cells (fine / coarse). */
      grain: z.tuple([z.number().positive(), z.number().positive()]),
      /** Share of 7 m road cells carrying a rectangular repair patch. */
      patches: Share,
      /** Crack density (0 = none); cracks run along the wheel tracks and the edges. */
      cracks: Share,
      /** Darkening of the tyre-polished wheel tracks. */
      wheelTracks: Share,
      /** Share of lane-centre oil drip blotches. */
      oil: Share,
      /** Width of the dusty gutter along the curb. */
      gutterWidth: z.number().positive(),
      gutterDust: Rgb,
      /** Paint loss of the markings (0 = new paint). */
      markingWear: Share,
      /**
       * Lane layout drawn from the carriageway width: roads narrower than `centreMinWidth` (residential, living
       * streets) get no centre line; from `arterialMinWidth` the lanes are an even count of about `arterialLane`
       * metres per two lanes so the double centre line always falls between lanes (never inside one).
       */
      lanes: z.object({
        centreMinWidth: z.number().positive(),
        arterialMinWidth: z.number().positive(),
        arterialPairWidth: z.number().positive(),
        laneWidth: z.number().positive(),
      }),
      /**
       * Soft paint chips: two value-noise octaves (cell size along × across, metres) mixed by `coarseShare`; paint
       * darkens to `dark` of its tone where the noise falls under `threshold × markingWear` (smooth over `soft`).
       * They fade out with grain distance (no distant sparkle).
       */
      chips: z.object({
        coarse: z.tuple([z.number().positive(), z.number().positive()]),
        fine: z.tuple([z.number().positive(), z.number().positive()]),
        coarseShare: Share,
        threshold: Share,
        soft: z.number().positive(),
        dark: Share,
      }),
    }),
    sidewalk: z.object({
      /** Interlocking paver size, along × across the street (running bond). */
      paver: z.tuple([z.number().positive(), z.number().positive()]),
      /** Paver colours; the first is the field colour, the rest are accent bands. */
      paverField: z.array(Rgb).min(1),
      paverAccent: z.array(Rgb).min(1),
      /** Distance between accent bands across the sidewalk, along the street. */
      accentEvery: z.number().positive(),
      /** Share of areas paved with older grooved square cement tiles instead of pavers. */
      tileAreas: Share,
      /** Side of the square cement tiles. */
      tile: z.number().positive(),
      /** Share of cracked / sunken pavers. */
      broken: Share,
      /** Width of the curb stone seen from above. */
      curbTop: z.number().positive(),
    }),
    curb: z.object({
      /** Length of one painted stripe. */
      stripe: z.number().positive(),
      /** Area shares of black/yellow and black/white painted curbs; the rest stays bare concrete. */
      yellowBlack: Share,
      whiteBlack: Share,
      yellow: Rgb,
      white: Rgb,
      black: Rgb,
      /** Paint loss (0 = fresh). */
      wear: Share,
      /** Wear patches run in strips per block: noise frequency along the curb (per metre) and softness of the edge. */
      wearScale: z.number().positive(),
      wearSoft: z.number().positive(),
      /** Stripe edge anti-aliasing width limits, as a share of the stripe length. */
      stripeAa: z.tuple([z.number().positive(), z.number().positive()]),
      /** Size of the areas that share one curb scheme. */
      areaSize: z.number().positive(),
    }),
    junctions: JunctionLookSchema,
    /** Fine detail (grain, joints, bump) fades out between these distances. */
    fineFade: z.tuple([z.number().positive(), z.number().positive()]),
    /** Steepest procedural bump tilt (tan of the angle off the surface normal); see bumpNormal. */
    bumpMaxSlope: z.number().positive().max(4),
  })
  .refine((s) => s.curb.yellowBlack + s.curb.whiteBlack <= 1, 'curb paint shares exceed 1');
export type StreetSurfaces = z.infer<typeof StreetSurfacesSchema>;

export const STREET_SURFACES: StreetSurfaces = StreetSurfacesSchema.parse({
  asphalt: {
    grain: [0.05, 0.16],
    patches: 0.22,
    cracks: 0.55,
    wheelTracks: 0.1,
    oil: 0.3,
    gutterWidth: 0.55,
    gutterDust: [0.46, 0.42, 0.36],
    markingWear: 0.4,
    lanes: { centreMinWidth: 7.5, arterialMinWidth: 12, arterialPairWidth: 6.6, laneWidth: 3.3 },
    chips: {
      coarse: [0.35, 0.12],
      fine: [0.09, 0.05],
      coarseShare: 0.6,
      threshold: 0.3,
      soft: 0.12,
      dark: 0.85,
    },
  },
  sidewalk: {
    paver: [0.2, 0.1],
    paverField: [
      [0.6, 0.58, 0.54],
      [0.66, 0.62, 0.55],
    ],
    paverAccent: [
      [0.52, 0.28, 0.22],
      [0.68, 0.54, 0.32],
    ],
    accentEvery: 4,
    tileAreas: 0.3,
    tile: 0.4,
    broken: 0.03,
    curbTop: 0.18,
  },
  curb: {
    stripe: 1,
    yellowBlack: 0.4,
    whiteBlack: 0.3,
    yellow: [0.85, 0.66, 0.08],
    white: [0.88, 0.88, 0.85],
    black: [0.07, 0.07, 0.07],
    wear: 0.35,
    wearScale: 1.5,
    wearSoft: 0.25,
    stripeAa: [0.01, 0.5],
    areaSize: 320,
  },
  junctions: {
    minArms: 3,
    curbRadius: [6, 5.5, 5, 4.5, 3.5, 3.5, 3, 2.5],
    mergeAngle: 0.14,
    mouthPerHalfWidth: 2.2,
    mouthPad: 6,
    edgeShare: 0.45,
    arcSteps: 4,
    cell: 3.5,
    surfaceLift: 0.03,
    markLift: 0.035,
    asphaltMajor: [0.2, 0.2, 0.21],
    asphaltMinor: [0.27, 0.27, 0.27],
    majorMaxClass: 3,
    crosswalk: {
      junctionMaxClass: 3,
      approachMaxClass: 4,
      minRoadWidth: 5.5,
      barWidth: 0.5,
      barGap: 0.5,
      length: 3.5,
      setback: 0.6,
      edgeMargin: 0.4,
    },
    stopLine: { width: 0.35, gap: 1.5, centreMargin: 0.15, edgeMargin: 0.3, segment: 2 },
    markingRoomBusy: 0.5,
    markingRoomOpen: 0.9,
    paint: [0.86, 0.86, 0.82],
    minAlpha: 0.5,
    build: { frameBudgetMs: 2, radius: 600, tierRadiusShare: 0.9, settleSeconds: 0.5 },
  },
  fineFade: [20, 60],
  bumpMaxSlope: 0.6,
});

/** Lateral position across a sidewalk ribbon (0 = outer edge, 1 = curb) recovered from the baked vertex colour. */
export const SIDEWALK_BAKED = {
  /** tools/city/06-roads.ts SIDEWALK and CURB colours (blue channel): the shader recovers the lateral position. */
  sidewalkBlue: 0.63,
  curbBlue: 0.74,
} as const;

/** CPU mirror of the shader's lateral recovery, clamped to [0, 1]. */
export function sidewalkLateral(blue: number): number {
  const t = (blue - SIDEWALK_BAKED.sidewalkBlue) / (SIDEWALK_BAKED.curbBlue - SIDEWALK_BAKED.sidewalkBlue);
  return Math.min(1, Math.max(0, t));
}

/** Curb scheme for an area hash in [0, 1): CPU mirror of the shader's choice. */
export function curbScheme(s: StreetSurfaces['curb'], h: number): 'yellowBlack' | 'whiteBlack' | 'bare' {
  if (h < s.yellowBlack) return 'yellowBlack';
  if (h < s.yellowBlack + s.whiteBlack) return 'whiteBlack';
  return 'bare';
}
