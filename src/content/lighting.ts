import { z } from 'zod';

/**
 * Sun, sky, tone mapping and shadow look (ADR-012). Sky and haze colours are linear RGB triples (the haze is also
 * the fog colour, so far terrain meets the horizon without a seam); light colours are sRGB hex.
 */
const Linear = z.tuple([z.number().min(0).max(4), z.number().min(0).max(4), z.number().min(0).max(4)]);
const Hex = z.number().int().min(0).max(0xffffff);
const Vec3 = z.tuple([z.number(), z.number(), z.number()]);

const Octaves = z.number().int().min(1).max(8);

const TierShadow = z.object({
  /** World-space normal offset (m) for the base shadow extent: about 0.4 x the shadow texel size. */
  normalBias: z.number().min(0).max(1),
  bias: z.number().min(-0.01).max(0.01),
  /** The shadow map is redrawn every Nth frame (its box only moves on those frames); 1 = every frame. */
  refreshEvery: z.number().int().min(1).max(4),
});

/** Cascade far ends (m), nearest first. */
const Splits = z
  .array(z.number().positive())
  .max(4)
  .refine((d) => d.every((v, i) => i === 0 || v > (d[i - 1] ?? 0)), 'cascade splits must ascend');

export const LightingSchema = z.object({
  toneMapping: z.enum(['aces', 'neutral', 'agx']),
  exposure: z.number().positive(),
  hemi: z.object({ sky: Hex, ground: Hex, intensity: z.number().min(0) }),
  sun: z.object({
    color: Hex,
    intensity: z.number().min(0),
    /** Direction towards the sun (normalised on load). */
    direction: Vec3,
  }),
  sky: z.object({
    zenith: Linear,
    horizon: Linear,
    /** Colour added by the sun glow. */
    glowColor: Linear,
    /** Broad halo: strength and exponent. */
    haloStrength: z.number().min(0),
    haloPower: z.number().positive(),
    /** Sun disc: strength and exponent. */
    discStrength: z.number().min(0),
    discPower: z.number().positive(),
    /** Exponent of the zenith blend: lower = the blue climbs faster. */
    gradientPower: z.number().positive(),
    /** Brightness of the ground-side hemisphere relative to the horizon colour. */
    belowHorizon: z.number().min(0).max(1),
  }),
  /**
   * Procedural cloud layer painted into the sky node. The view direction is projected onto a virtual plane
   * (`dir.xz / (dir.y + altitude)`), so clouds shrink and crowd towards the horizon, then fade out before it.
   */
  clouds: z
    .object({
      /** Share of the sky above the threshold, 0 = clear, 1 = overcast. */
      coverage: z.number().min(0).max(1),
      /** Extra coverage towards the horizon (added at y = 0, fading to nothing overhead). */
      horizonDensity: z.number().min(0).max(1),
      /** Width of the smoothstep that turns noise into density: larger = fluffier, fewer hard edges. */
      softness: z.number().min(0.01).max(0.5),
      /** Noise frequency per unit of plane coordinate: larger = smaller clouds. */
      scale: z.number().positive(),
      /** Projection offset k in `dir.xz / (dir.y + k)`: small = strong foreshortening, large = flat dome. */
      altitude: z.number().min(0.02).max(2),
      /** Domain warp strength in noise units (0 = none; skipped on the low tier). */
      warp: z.number().min(0).max(2),
      /** Drift speed in plane units per second and its direction in degrees (0 = towards +x, 90 = towards +z). */
      windSpeed: z.number().min(0).max(1),
      windDirectionDeg: z.number().min(0).max(360),
      /** Colour of sunlit cloud tops, and of the shaded undersides (linear RGB, may exceed 1 before tone mapping). */
      sunlitColor: Linear,
      shadowColor: Linear,
      /** Peak opacity of dense cloud. */
      opacity: z.number().min(0).max(1),
      /** Distance of the sun-side density probe in noise units, and how strongly it darkens. */
      selfShadowOffset: z.number().min(0).max(1),
      selfShadowStrength: z.number().min(0).max(1),
      /** Brightening of thin cloud edges near the sun. */
      silverStrength: z.number().min(0).max(4),
      silverPower: z.number().positive(),
      /** Clouds are invisible at or below `horizonFadeStart` (view-direction y) and full at `horizonFadeEnd`. */
      horizonFadeStart: z.number().min(0).max(1),
      horizonFadeEnd: z.number().min(0).max(1),
      /** Noise octaves of the cloud shape per quality tier. */
      octaves: z.object({ high: Octaves, medium: Octaves, low: Octaves }),
    })
    .refine((c) => c.horizonFadeEnd > c.horizonFadeStart, { message: 'horizonFadeEnd must exceed horizonFadeStart' }),
  /**
   * Strength of the image-based light baked from the sky, per quality tier. 0 switches it off: every lit fragment
   * pays for the extra cube-map lookups, so only the top tier carries it.
   */
  environmentIntensity: z.object({ high: z.number().min(0), medium: z.number().min(0), low: z.number().min(0) }),
  /** Resolution of the environment cube faces. */
  environmentSize: z.number().int().min(16).max(512),
  /**
   * Squared-exponential haze density (per metre) per tier: Slemani's mountain air stays clear enough for Goyzha and
   * Azmar on the skyline (Erbil's dust haze is ~5x this); lower tiers have a shorter view, so thicker haze hides the far
   * plane sooner. Rain thickens it (WEATHER.overcast.fog).
   */
  hazeDensity: z.object({ high: z.number().min(0), medium: z.number().min(0), low: z.number().min(0) }),
  /** Share of the camera far distance over which geometry fades fully into the haze (start, end). */
  farFade: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).refine(([a, b]) => b > a, 'end <= start'),
  shadow: z.object({
    high: TierShadow,
    medium: TierShadow,
    low: TierShadow,
    /**
     * Cascaded sun shadows (three's CSMShadowNode) per tier: the far end (m) of each cascade, nearest first, each
     * with the tier's map size; empty = the single box below. A short first cascade is what makes the shadows of
     * kerbs, door reveals and people crisp.
     */
    cascades: z.object({ high: Splits, medium: Splits, low: Splits.length(0) }),
    /**
     * From this cascade (0 = nearest) on, only large casters (building shells, landmark models) draw into the shadow
     * map: at 90 to 350 m a texel is ~17 cm, so props, trees and people would add draws without visible shadow.
     */
    bigCastersFromCascade: z.number().int().min(1),
    /** Half-width (m) of the shadow box on the ground. */
    halfExtent: z.number().positive(),
    /** Half-width (m) of the shadow box when flying high. */
    flyHalfExtent: z.number().positive(),
    /** Fly mode switches to the large box above this height over the ground (m), and back below the exit height. */
    flyEnterAltitude: z.number().positive(),
    flyExitAltitude: z.number().positive(),
    /** The box centre moves ahead of the camera by this fraction of the half-extent. */
    forwardOffset: z.number().min(0).max(0.9),
    /**
     * Horizontal length of the unit view vector at which the lead reaches its full size; looking more steeply down
     * than this shrinks it, so a top-down view keeps the box centred under the camera.
     */
    forwardFullAt: z.number().min(0.05).max(1),
  }),
});
export type Lighting = z.infer<typeof LightingSchema>;

export const LIGHTING: Lighting = LightingSchema.parse({
  toneMapping: 'aces',
  exposure: 0.95,
  hemi: { sky: 0xa9c4e4, ground: 0x8f7a5c, intensity: 1.2 },
  sun: { color: 0xfff0d8, intensity: 3.1, direction: [-0.45, 0.7, 0.55] },
  sky: {
    zenith: [0.15, 0.32, 0.66],
    horizon: [0.78, 0.74, 0.65],
    glowColor: [1.0, 0.82, 0.55],
    haloStrength: 0.25,
    haloPower: 8,
    discStrength: 6,
    discPower: 900,
    gradientPower: 0.45,
    belowHorizon: 0.9,
  },
  clouds: {
    coverage: 0.4,
    horizonDensity: 0.18,
    softness: 0.085,
    scale: 2.3,
    altitude: 0.28,
    warp: 0.18,
    windSpeed: 0.004,
    windDirectionDeg: 25,
    sunlitColor: [1.25, 1.18, 1.05],
    shadowColor: [0.4, 0.48, 0.64],
    opacity: 0.97,
    selfShadowOffset: 0.22,
    selfShadowStrength: 0.75,
    silverStrength: 0.9,
    silverPower: 5,
    horizonFadeStart: 0.0,
    horizonFadeEnd: 0.2,
    octaves: { high: 5, medium: 4, low: 2 },
  },
  environmentIntensity: { high: 0.5, medium: 0.3, low: 0 },
  environmentSize: 128,
  hazeDensity: { high: 0.000045, medium: 0.00006, low: 0.00009 },
  farFade: [0.6, 0.97],
  shadow: {
    high: { refreshEvery: 1, normalBias: 0.055, bias: -0.0004 },
    medium: { refreshEvery: 2, normalBias: 0.11, bias: -0.0004 },
    low: { refreshEvery: 1, normalBias: 0.11, bias: -0.0004 },
    // Medium keeps the single shadow map: cascades cost phones ~2 ms (owner chose High-only, 2026-11-14).
    cascades: { high: [22, 90, 350], medium: [], low: [] },
    bigCastersFromCascade: 2,
    halfExtent: 140,
    flyHalfExtent: 220,
    flyEnterAltitude: 25,
    flyExitAltitude: 20,
    forwardOffset: 0.45,
    forwardFullAt: 0.35,
  },
});

/** Shadow texel size (m) for a map of `mapSize` texels covering `2 x halfExtent` metres. */
export function shadowTexel(mapSize: number, halfExtent: number): number {
  return (2 * halfExtent) / Math.max(1, mapSize);
}

function normalized(v: readonly [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Unit vector towards the sun. */
export const SUN_DIRECTION: readonly [number, number, number] = normalized(LIGHTING.sun.direction);
/** Distant haze colour: the fog colour and the sky at the horizon. */
export const HAZE: readonly [number, number, number] = LIGHTING.sky.horizon;
