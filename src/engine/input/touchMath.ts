import { z } from 'zod';

/** Phone touch feel: move stick, look drag and steer pad. Distances in CSS px, fractions of the stick radius. */
export const TouchTuningSchema = z.object({
  stick: z.object({
    /** Thumb travel (px) from the landing point that counts as a full push (the ring's rim). */
    radiusPx: z.number().positive(),
    /** Below this fraction of the radius the stick reads as centred (thumb wobble). */
    deadZone: z.number().min(0).max(0.5),
    /** Pushes below this fraction walk; at or above it the player jogs. */
    walkUntil: z.number().min(0).max(1),
    /** Pushing this far past the rim (fraction of the radius, > 1) sprints, like holding Sprint. */
    sprintAt: z.number().min(1),
    /** The landing point is dragged along once the thumb is this far away, so turning back responds at once. */
    followAt: z.number().min(1),
  }),
  look: z.object({
    /** Radians of camera turn per px dragged (before the Look sensitivity setting). */
    radPerPx: z.number().positive(),
    /** Vertical drag is damped against horizontal, so panning around doesn't tilt the view. */
    pitchScale: z.number().positive(),
    /** A lift faster than this (px/s) keeps the camera turning and coasting to a stop. */
    flingMinPxPerS: z.number().nonnegative(),
    /** The fling's speed ceiling (px/s): one hard swipe must not spin the view round. */
    flingMaxPxPerS: z.number().positive(),
    /** Coasting decay rate (1/s): higher stops sooner. */
    flingDecay: z.number().positive(),
    /** A thumb held still this long (ms) before lifting doesn't fling. */
    flingHoldMs: z.number().positive(),
  }),
  steer: z.object({
    /** The pad's width maps to −gain..gain steering before clamping, so full lock is reached short of the edge. */
    gain: z.number().positive(),
    /** Steering this close to centre reads as straight (a thumb resting mid-pad). */
    deadZone: z.number().min(0).max(0.5),
  }),
});
export type TouchTuning = z.infer<typeof TouchTuningSchema>;

export const TOUCH_TUNING: TouchTuning = TouchTuningSchema.parse({
  stick: { radiusPx: 60, deadZone: 0.15, walkUntil: 0.55, sprintAt: 1.35, followAt: 1.7 },
  look: {
    radPerPx: 0.006,
    pitchScale: 0.75,
    flingMinPxPerS: 600,
    flingMaxPxPerS: 2500,
    flingDecay: 7,
    flingHoldMs: 60,
  },
  steer: { gain: 1.25, deadZone: 0.08 },
});

export interface StickOutput {
  forward: number;
  right: number;
  walk: boolean;
  sprint: boolean;
}

/**
 * Move stick reading from the thumb's offset (px, screen y down) from where it landed. Direction is always unit
 * length; how far the thumb is pushed picks the pace (walk, jog, sprint past the rim), GTA-mobile style.
 */
export function stickOutput(dx: number, dy: number, s: TouchTuning['stick']): StickOutput {
  const len = Math.hypot(dx, dy);
  const m = len / s.radiusPx;
  if (m < s.deadZone || len === 0) return { forward: 0, right: 0, walk: false, sprint: false };
  return { forward: -dy / len, right: dx / len, walk: m < s.walkUntil, sprint: m >= s.sprintAt };
}

/** The stick's landing point, pulled along behind a thumb that has gone past `followAt` radii. */
export function followOrigin(
  x0: number,
  y0: number,
  x: number,
  y: number,
  s: TouchTuning['stick'],
): { x0: number; y0: number } {
  const max = s.followAt * s.radiusPx;
  const len = Math.hypot(x - x0, y - y0);
  if (len <= max) return { x0, y0 };
  const k = max / len;
  return { x0: x - (x - x0) * k, y0: y - (y - y0) * k };
}

export type TouchRole = 'move' | 'look' | null;

/**
 * Which job a new finger on the canvas takes: the move half (left, or right when left-handed) or the look half, and
 * none when that half already has its finger (a second thumb on the same side is ignored, never stolen).
 */
export function routeTouch(
  x: number,
  width: number,
  leftHanded: boolean,
  moveBusy: boolean,
  lookBusy: boolean,
): TouchRole {
  const moveSide = x < width / 2 !== leftHanded;
  if (moveSide) return moveBusy ? null : 'move';
  return lookBusy ? null : 'look';
}

/** Steering −1..1 from where the thumb is across the pad (0 = left edge, 1 = right edge). */
export function padSteer(u: number, s: TouchTuning['steer']): number {
  const v = Math.max(-1, Math.min(1, (u * 2 - 1) * s.gain));
  const a = Math.abs(v);
  if (a < s.deadZone) return 0;
  // Rescaled past the dead zone, so steering still starts from zero rather than jumping in.
  return (Math.sign(v) * (a - s.deadZone)) / (1 - s.deadZone);
}

/** Fling speed (px/s, per axis) to start from the drag's last velocity, or zero when it was too slow. */
export function flingStart(vx: number, vy: number, l: TouchTuning['look']): { vx: number; vy: number } {
  const sp = Math.hypot(vx, vy);
  if (sp < l.flingMinPxPerS) return { vx: 0, vy: 0 };
  const k = sp > l.flingMaxPxPerS ? l.flingMaxPxPerS / sp : 1;
  return { vx: vx * k, vy: vy * k };
}

/** One coasting step of `dt` s: the px travelled (exact integral of the decay) and the speed left. */
export function flingStep(v: number, dt: number, decay: number): { travel: number; v: number } {
  const left = v * Math.exp(-decay * dt);
  return { travel: (v - left) / decay, v: left };
}
