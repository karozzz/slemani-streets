import { z } from 'zod';
import { LIGHTING } from './lighting';
import { POSTFX } from './postfx';

/**
 * Day and night cycle (ADR-034). The look is keyed by the sun's elevation in degrees, not by the clock, so dawn and
 * dusk share their colours and the cycle stays right on any day of the year. Every colour is a linear RGB triple
 * (lights included; they are set with `Color.setRGB` in the linear working space). The daytime keys reuse
 * `LIGHTING` and `POSTFX`, so the noon look has one source.
 */
const Linear = z.tuple([z.number().min(0).max(4), z.number().min(0).max(4), z.number().min(0).max(4)]);
const Tint = z.tuple([z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5)]);
const PerTier = <T extends z.ZodType>(item: T) => z.object({ high: item, medium: item, low: item });

const Grade = z.object({
  contrast: z.number().min(0.5).max(1.6),
  saturation: z.number().min(0).max(2),
  shadowTint: Tint,
  highlightTint: Tint,
  lift: z.number().min(-0.05).max(0.05),
});

const Key = z.object({
  /** Sun elevation above the horizon (degrees) this key belongs to. */
  elevation: z.number().min(-90).max(90),
  zenith: Linear,
  horizon: Linear,
  /** Fog colour: a little darker than the sky's horizon at night, so the mountains keep their silhouette. */
  haze: Linear,
  /** Colour of the sun glow in the sky. */
  glow: Linear,
  sunColor: Linear,
  /** Direct sunlight (0 once the sun is below the horizon; the moon takes over). */
  sunIntensity: z.number().min(0),
  hemiSky: Linear,
  hemiGround: Linear,
  hemiIntensity: z.number().min(0),
  exposure: z.number().positive(),
  /** Cloud tops and undersides. */
  cloudLit: Linear,
  cloudShadow: Linear,
  /** Visibility of the stars, 0..1. */
  stars: z.number().min(0).max(1),
  grade: Grade,
});
export type TimeOfDayKey = z.infer<typeof Key>;

export const TimeOfDaySchema = z.object({
  /** Real minutes per in-game day at each speed setting. */
  dayMinutes: z.object({ slow: z.number().positive(), normal: z.number().positive(), fast: z.number().positive() }),
  /** In-game hour a new session starts at, and the hour probes (`?probe`) are frozen at unless `?time=` says. */
  startHour: z.number().min(0).max(24),
  probeHour: z.number().min(0).max(24),
  /** Night hours (wrapping past midnight) run `speed` times faster, so a session spends less of its time in the dark. */
  nightClock: z.object({
    from: z.number().min(0).max(24),
    to: z.number().min(0).max(24),
    speed: z.number().min(1).max(8),
  }),
  /** Slemani's latitude (°N), the day of the year the sun path is drawn for, and the clock hour of solar noon. */
  latitude: z.number().min(-90).max(90),
  dayOfYear: z.number().int().min(1).max(366),
  solarNoonHour: z.number().min(10).max(14),
  /** Hours the moon trails the sun by (12 = full moon, up all night) and its orbit's tilt from the sun's path (°). */
  moonLagHours: z.number().min(0).max(24),
  moonTiltDeg: z.number().min(-30).max(30),
  /** Light from the moon at full night (linear RGB, intensity). */
  moonColor: Linear,
  moonIntensity: z.number().min(0),
  /** The shadow-casting light never drops below this elevation (°): grazing shadows only add acne. */
  minLightElevation: z.number().min(0).max(45),
  /** Night factor: 0 at or above `nightStart`, 1 at or below `nightFull` (sun elevation, °). */
  nightStart: z.number(),
  nightFull: z.number(),
  /** Street lamps, headlights and lit windows switch on above this night factor. */
  lightsOnAt: z.number().min(0).max(1),
  /** Sky details: stars (grid cells per unit direction, share of cells with a star), moon disc and halo. */
  starDensity: z.number().positive(),
  starShare: z.number().min(0).max(0.2),
  starBrightness: z.number().min(0),
  moonDiscPower: z.number().positive(),
  moonDiscStrength: z.number().min(0),
  moonHaloPower: z.number().positive(),
  moonHaloStrength: z.number().min(0),
  moonDiscColor: Linear,
  /** Height band above the horizon (view y) over which the sky fades into the haze colour. */
  horizonBand: z.number().min(0).max(0.3),
  /** Lit windows: share of rooms with the light on by the clock (hour, share), interpolated, wrapping at 24 h. */
  windowShare: z.array(z.tuple([z.number().min(0).max(24), z.number().min(0).max(1)])).min(2),
  /** Extra emissive on lit windows at full night, near and far (multiplies the facade's interior glow). */
  windowGlow: z.number().min(0),
  farWindowGlow: z.number().min(0),
  /** Colour multipliers on window and shopfront glow at full night (warm tungsten / LED shop light). */
  windowTint: Linear,
  shopTint: Linear,
  /** Share of open shops by the clock (hour, share), interpolated, wrapping at 24 h. */
  shopShare: z.array(z.tuple([z.number().min(0).max(24), z.number().min(0).max(1)])).min(2),
  /** Extra emissive on open shopfronts and backlit signs at full night. */
  shopGlow: z.number().min(0),
  signGlow: z.number().min(0),
  /** Window reflections of the sky follow the sky's brightness, but never below this share of the daytime value. */
  reflectionFloor: z.number().min(0).max(1),
  /** The image-based sky light is re-baked (top tier only) when the sky moved this much, at most this often (s). */
  environmentRebake: z.object({ change: z.number().positive(), minSeconds: z.number().positive() }),
  keys: z.array(Key).min(2),
});
export type TimeOfDayConfig = z.infer<typeof TimeOfDaySchema>;

export const StreetLightsSchema = z.object({
  /** Lamp head emissive at full night (linear RGB, already multiplied). */
  headColor: Linear,
  headGlow: z.number().min(0),
  /** Light pool on the ground under each lamp: radius (m), colour, peak strength. Off on tiers set to false. */
  pool: z.object({
    radius: z.number().positive(),
    color: Linear,
    strength: z.number().min(0),
    /** Height of the pool above the estimated ground (m), so the raised sidewalk does not cut it. */
    lift: z.number().min(0).max(1),
  }),
  /** Soft camera-facing halo around each lamp head: size (m), colour, strength. */
  halo: z.object({ size: z.number().positive(), color: Linear, strength: z.number().min(0) }),
  /** Real point lights on the nearest lamps: count, intensity (cd), range (m). */
  pointLights: z.object({ intensity: z.number().min(0), distance: z.number().positive(), decay: z.number().min(0) }),
  tiers: PerTier(z.object({ pools: z.boolean(), halos: z.boolean(), pointLights: z.number().int().min(0).max(8) })),
  /** Lamp head identification in the merged props mesh: vertex colour and per-channel tolerance. */
  headVertexColor: Linear,
  headColorTolerance: z.number().min(0).max(0.1),
  /** Lamp head centre above the ground (m), from the baked unit lamp (base +0.25, head at 7.75..7.91). */
  headHeight: z.number().positive(),
});
export type StreetLightsConfig = z.infer<typeof StreetLightsSchema>;

const g = POSTFX.grade;
const dayGrade = {
  contrast: g.contrast,
  saturation: g.saturation,
  shadowTint: g.shadowTint,
  highlightTint: g.highlightTint,
  lift: g.lift,
};
const s = LIGHTING.sky;
const c = LIGHTING.clouds;
const nightGrade = {
  contrast: 1.02,
  saturation: 0.86,
  shadowTint: [0.93, 0.99, 1.12],
  highlightTint: [1.08, 1.0, 0.88],
  lift: 0.003,
};

export const TIME_OF_DAY: TimeOfDayConfig = TimeOfDaySchema.parse({
  dayMinutes: { slow: 48, normal: 32, fast: 16 },
  startHour: 10,
  probeHour: 15.5,
  nightClock: { from: 20.5, to: 5, speed: 3 },
  latitude: 35.56,
  dayOfYear: 120,
  solarNoonHour: 11.95,
  moonLagHours: 12,
  moonTiltDeg: 8,
  moonColor: [0.42, 0.52, 0.78],
  moonIntensity: 0.6,
  minLightElevation: 10,
  nightStart: 4,
  nightFull: -9,
  lightsOnAt: 0.18,
  starDensity: 150,
  starShare: 0.035,
  starBrightness: 0.9,
  moonDiscPower: 6000,
  moonDiscStrength: 1.6,
  moonHaloPower: 40,
  moonHaloStrength: 0.12,
  moonDiscColor: [0.85, 0.88, 0.95],
  horizonBand: 0.035,
  windowShare: [
    [0, 0.24],
    [3, 0.08],
    [5.5, 0.12],
    [8, 0.035],
    [17, 0.035],
    [19.5, 0.3],
    [22, 0.36],
  ],
  windowGlow: 2.6,
  farWindowGlow: 0.7,
  windowTint: [1.0, 0.68, 0.36],
  shopTint: [1.0, 0.84, 0.62],
  shopShare: [
    [0, 0.45],
    [2, 0.18],
    [6, 0.12],
    [8.5, 1],
    [22.5, 1],
  ],
  shopGlow: 1.1,
  signGlow: 1.4,
  reflectionFloor: 0.06,
  environmentRebake: { change: 0.04, minSeconds: 4 },
  keys: [
    {
      elevation: -90,
      zenith: [0.008, 0.013, 0.034],
      horizon: [0.06, 0.055, 0.065],
      haze: [0.022, 0.022, 0.03],
      glow: [0, 0, 0],
      sunColor: [1, 0.5, 0.2],
      sunIntensity: 0,
      hemiSky: [0.13, 0.16, 0.26],
      hemiGround: [0.13, 0.1, 0.07],
      hemiIntensity: 0.85,
      exposure: 2.0,
      cloudLit: [0.035, 0.04, 0.055],
      cloudShadow: [0.045, 0.034, 0.03],
      stars: 1,
      grade: nightGrade,
    },
    {
      elevation: -12,
      zenith: [0.011, 0.02, 0.052],
      horizon: [0.075, 0.066, 0.08],
      haze: [0.028, 0.028, 0.038],
      glow: [0.02, 0.012, 0.01],
      sunColor: [1, 0.5, 0.2],
      sunIntensity: 0,
      hemiSky: [0.13, 0.16, 0.26],
      hemiGround: [0.13, 0.1, 0.07],
      hemiIntensity: 0.85,
      exposure: 2.0,
      cloudLit: [0.04, 0.045, 0.062],
      cloudShadow: [0.05, 0.038, 0.032],
      stars: 0.9,
      grade: nightGrade,
    },
    {
      elevation: -6,
      zenith: [0.025, 0.05, 0.15],
      horizon: [0.17, 0.14, 0.19],
      haze: [0.1, 0.095, 0.13],
      glow: [0.3, 0.12, 0.08],
      sunColor: [1, 0.45, 0.2],
      sunIntensity: 0,
      hemiSky: [0.16, 0.2, 0.36],
      hemiGround: [0.12, 0.09, 0.07],
      hemiIntensity: 0.65,
      exposure: 1.45,
      cloudLit: [0.2, 0.15, 0.2],
      cloudShadow: [0.1, 0.09, 0.13],
      stars: 0.25,
      grade: {
        contrast: 1.03,
        saturation: 0.95,
        shadowTint: [0.95, 0.99, 1.08],
        highlightTint: [1.06, 1.0, 0.9],
        lift: 0.003,
      },
    },
    {
      elevation: -1.5,
      zenith: [0.06, 0.1, 0.28],
      horizon: [0.6, 0.33, 0.22],
      haze: [0.42, 0.3, 0.26],
      glow: [1.0, 0.4, 0.14],
      sunColor: [1, 0.42, 0.15],
      sunIntensity: 0,
      hemiSky: [0.3, 0.3, 0.45],
      hemiGround: [0.2, 0.13, 0.08],
      hemiIntensity: 0.8,
      exposure: 1.2,
      cloudLit: [0.9, 0.45, 0.32],
      cloudShadow: [0.22, 0.17, 0.24],
      stars: 0,
      grade: {
        contrast: 1.05,
        saturation: 1.05,
        shadowTint: [0.97, 0.99, 1.06],
        highlightTint: [1.07, 1.0, 0.9],
        lift: 0.002,
      },
    },
    {
      elevation: 3,
      zenith: [0.08, 0.17, 0.44],
      horizon: [0.88, 0.55, 0.34],
      haze: [0.78, 0.55, 0.4],
      glow: [1.0, 0.5, 0.2],
      sunColor: [1, 0.5, 0.2],
      sunIntensity: 1.5,
      hemiSky: [0.38, 0.4, 0.55],
      hemiGround: [0.26, 0.17, 0.09],
      hemiIntensity: 0.95,
      exposure: 1.05,
      cloudLit: [1.25, 0.7, 0.42],
      cloudShadow: [0.34, 0.28, 0.36],
      stars: 0,
      grade: {
        contrast: 1.06,
        saturation: 1.1,
        shadowTint: [0.98, 0.99, 1.05],
        highlightTint: [1.08, 1.0, 0.88],
        lift: 0.002,
      },
    },
    {
      elevation: 10,
      zenith: [0.1, 0.24, 0.62],
      horizon: [0.82, 0.72, 0.6],
      haze: [0.8, 0.72, 0.62],
      glow: [1.0, 0.68, 0.4],
      sunColor: [1, 0.72, 0.45],
      sunIntensity: 2.6,
      hemiSky: [0.38, 0.5, 0.7],
      hemiGround: [0.27, 0.19, 0.1],
      hemiIntensity: 1.1,
      exposure: 0.97,
      cloudLit: [1.3, 1.02, 0.78],
      cloudShadow: [0.4, 0.42, 0.55],
      stars: 0,
      grade: {
        contrast: 1.05,
        saturation: 1.1,
        shadowTint: [0.985, 1, 1.03],
        highlightTint: [1.06, 1.0, 0.92],
        lift: 0.002,
      },
    },
    {
      elevation: 35,
      zenith: s.zenith,
      horizon: s.horizon,
      haze: s.horizon,
      glow: s.glowColor,
      sunColor: [1, 0.871, 0.686],
      sunIntensity: LIGHTING.sun.intensity,
      hemiSky: [0.397, 0.552, 0.776],
      hemiGround: [0.275, 0.195, 0.107],
      hemiIntensity: LIGHTING.hemi.intensity,
      exposure: LIGHTING.exposure,
      cloudLit: c.sunlitColor,
      cloudShadow: c.shadowColor,
      stars: 0,
      grade: dayGrade,
    },
    {
      elevation: 90,
      zenith: s.zenith,
      horizon: s.horizon,
      haze: s.horizon,
      glow: s.glowColor,
      sunColor: [1, 0.871, 0.686],
      sunIntensity: LIGHTING.sun.intensity,
      hemiSky: [0.397, 0.552, 0.776],
      hemiGround: [0.275, 0.195, 0.107],
      hemiIntensity: LIGHTING.hemi.intensity,
      exposure: LIGHTING.exposure,
      cloudLit: c.sunlitColor,
      cloudShadow: c.shadowColor,
      stars: 0,
      grade: dayGrade,
    },
  ],
});

export const STREET_LIGHTS: StreetLightsConfig = StreetLightsSchema.parse({
  headColor: [1.0, 0.78, 0.48],
  headGlow: 6,
  pool: { radius: 9, color: [1.0, 0.72, 0.42], strength: 0.42, lift: 0.18 },
  halo: { size: 2.2, color: [1.0, 0.7, 0.38], strength: 0.32 },
  pointLights: { intensity: 60, distance: 22, decay: 1.6 },
  tiers: {
    high: { pools: true, halos: true, pointLights: 4 },
    medium: { pools: true, halos: true, pointLights: 0 },
    low: { pools: false, halos: false, pointLights: 0 },
  },
  headVertexColor: [0.95, 0.92, 0.8],
  headColorTolerance: 0.012,
  headHeight: 8.08,
});

export const CarLightsSchema = z.object({
  /** Additive headlight pool on the road ahead of the player car while its headlights are on (no real light). */
  pool: z.object({
    length: z.number().positive(),
    width: z.number().positive(),
    /** Width at the nose as a share of `width` (the cone opens out ahead). */
    nearWidth: z.number().min(0.05).max(1),
    color: Linear,
    strength: z.number().min(0),
    lift: z.number().min(0).max(0.5),
  }),
  /** Night emissive multipliers on the traffic shell's head and tail lamp faces (scaled by `NIGHT.lightsOn`). */
  trafficHead: z.number().min(0),
  trafficTail: z.number().min(0),
  /** Emissive on a traffic car's tail lamps while it brakes or waits (day and night, on top of `trafficTail`). */
  trafficBrake: z.number().min(0),
  /** Per-channel tolerance when finding the lamp faces by their vertex colour. */
  colorTolerance: z.number().min(0).max(0.1),
  /** Player car tail lamps with the headlights on (position lights), emissive intensity. */
  tailOn: z.number().min(0),
});
export type CarLightsConfig = z.infer<typeof CarLightsSchema>;

export const CAR_LIGHTS: CarLightsConfig = CarLightsSchema.parse({
  pool: { length: 16, width: 7, nearWidth: 0.35, color: [1.0, 0.95, 0.82], strength: 0.55, lift: 0.06 },
  trafficHead: 3.2,
  trafficTail: 1.6,
  trafficBrake: 2.4,
  colorTolerance: 0.02,
  tailOn: 0.9,
});
