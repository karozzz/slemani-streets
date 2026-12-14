import { z } from 'zod';

const pos = z.number().finite().positive();
const range = z
  .object({ min: z.number().finite(), max: z.number().finite(), initial: z.number().finite() })
  .refine(
    (r) => r.min < r.max && r.initial >= r.min && r.initial <= r.max,
    'range must be ordered with initial inside',
  );

export const PHOTO_LOOK_IDS = ['none', 'warm', 'cool', 'mono', 'film'] as const;
export const PhotoLookIdSchema = z.enum(PHOTO_LOOK_IDS);
export type PhotoLookId = z.infer<typeof PhotoLookIdSchema>;

const tint = z.tuple([z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5)]);

/**
 * A look is applied on top of the time-of-day colour grade (so it is baked into the rendered frame and the saved
 * PNG): contrast, saturation and the tints multiply, lift adds.
 */
export const PhotoLookSchema = z.object({
  contrast: z.number().min(0.5).max(1.6),
  saturation: z.number().min(0).max(2),
  shadowTint: tint,
  highlightTint: tint,
  lift: z.number().min(-0.05).max(0.05),
});
export type PhotoLook = z.infer<typeof PhotoLookSchema>;

/** Structural twin of the time-of-day grade (content does not import game code). */
export interface GradeLike {
  contrast: number;
  saturation: number;
  shadowTint: readonly [number, number, number];
  highlightTint: readonly [number, number, number];
  lift: number;
}

/** The base grade with a look on top; returns a new object. */
export function lookGrade(g: GradeLike, l: PhotoLook): GradeLike {
  const mul = (a: readonly [number, number, number], b: readonly [number, number, number]) =>
    [a[0] * b[0], a[1] * b[1], a[2] * b[2]] as const;
  return {
    contrast: g.contrast * l.contrast,
    saturation: g.saturation * l.saturation,
    shadowTint: mul(g.shadowTint, l.shadowTint),
    highlightTint: mul(g.highlightTint, l.highlightTint),
    lift: g.lift + l.lift,
  };
}

/** Photo mode ("Wênegir") tunables: the orbit camera limits, input feel, looks and the saved picture. */
export const PhotoModeSchema = z.object({
  /** Pitch in degrees; positive looks down from above. */
  pitchDeg: range,
  /** Orbit distance in metres. */
  distance: range,
  /** Roll in degrees (either side of level). */
  rollDeg: range,
  /** Vertical field of view in degrees. */
  fovDeg: range,
  /** The look-at point may be panned this far (metres) from the player. */
  panMax: pos,
  /** The camera never goes further than this from the player's head (metres). */
  maxFromPlayer: pos,
  /** Gap (metres) kept between the camera and a wall it would otherwise pass through. */
  wallMargin: pos,
  /** Panning speed (m/s). */
  panSpeed: pos,
  /** Two-finger touch pan: metres the view moves per pixel the fingers' midpoint moves. */
  touchPanMPerPx: pos,
  /** The camera stays at least this far above the ground (metres). */
  groundClearance: pos,
  /** Look-at height above the feet (metres), on foot and in a car. */
  focusHeightFoot: pos,
  focusHeightCar: pos,
  /** Radians of rotation per dragged pixel. */
  dragRadPerPx: pos,
  /** Distance multiplier per wheel notch (> 1). */
  wheelFactor: z.number().finite().gt(1),
  /** Roll speed while Q / E is held (degrees per second). */
  rollSpeedDeg: pos,
  /** Shutter flash length (ms). */
  flashMs: pos,
  /** How long the error chip stays up (ms). */
  errorMs: pos,
  /** Soft vignette strength 0..1 and the watermark size as a fraction of the picture height. */
  vignette: z.number().min(0).max(1),
  watermarkScale: z.number().positive().max(0.1),
  /** Gamepad: right stick turn rate (rad/s) and trigger zoom rate (distance factor per second). */
  padTurnRad: pos,
  padZoomRate: z.number().finite().gt(1),
  /** Colour grade per look. */
  looks: z.object({
    none: PhotoLookSchema,
    warm: PhotoLookSchema,
    cool: PhotoLookSchema,
    mono: PhotoLookSchema,
    film: PhotoLookSchema,
  }),
});
export type PhotoModeTuning = z.infer<typeof PhotoModeSchema>;

export const PHOTO_MODE: PhotoModeTuning = PhotoModeSchema.parse({
  pitchDeg: { min: -80, max: 80, initial: 12 },
  distance: { min: 1.2, max: 20, initial: 4.5 },
  rollDeg: { min: -30, max: 30, initial: 0 },
  fovDeg: { min: 20, max: 90, initial: 55 },
  panMax: 24,
  panSpeed: 6,
  touchPanMPerPx: 0.03,
  maxFromPlayer: 30,
  wallMargin: 0.3,
  groundClearance: 0.3,
  focusHeightFoot: 1.6,
  focusHeightCar: 1.1,
  dragRadPerPx: 0.0055,
  wheelFactor: 1.12,
  rollSpeedDeg: 30,
  flashMs: 220,
  errorMs: 4000,
  vignette: 0.32,
  watermarkScale: 0.032,
  padTurnRad: 2.4,
  padZoomRate: 2.5,
  looks: {
    none: { contrast: 1, saturation: 1, shadowTint: [1, 1, 1], highlightTint: [1, 1, 1], lift: 0 },
    warm: { contrast: 1.05, saturation: 1.15, shadowTint: [1.04, 1, 0.94], highlightTint: [1.1, 1.02, 0.86], lift: 0 },
    cool: { contrast: 1.04, saturation: 0.95, shadowTint: [0.94, 1, 1.08], highlightTint: [0.95, 1, 1.08], lift: 0 },
    mono: { contrast: 1.15, saturation: 0, shadowTint: [1, 1, 1], highlightTint: [1, 1, 1], lift: 0 },
    film: {
      contrast: 0.88,
      saturation: 0.75,
      shadowTint: [1.05, 1.02, 0.95],
      highlightTint: [1.06, 1.02, 0.9],
      lift: 0.02,
    },
  },
});
