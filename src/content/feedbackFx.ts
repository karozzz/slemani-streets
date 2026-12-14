import { z } from 'zod';

const unit = z.number().min(0).max(1);

/** Game-feel tunables: camera shake comfort, crash and landing dust, HUD gain popups. */
export const FeedbackFxSchema = z.object({
  /** Shake share kept when the OS asks for reduced motion (the camera-shake setting off is always 0). */
  reducedMotionShake: unit,
  crash: z.object({
    /** Impact (0-1, `VehicleState.impact`) from which a hit throws up dust. */
    minImpact: unit,
    /** Puff size at the weakest and at a full-strength hit. */
    minSize: z.number().positive(),
    maxSize: z.number().positive(),
  }),
  land: z.object({
    /** Downward speed (m/s) at touchdown from which the feet kick up dust. */
    minSpeed: z.number().positive(),
    size: z.number().positive(),
  }),
  /** Dust puff size of a step on bare earth, walking and running (crept steps raise none). */
  earthStep: z.object({ walk: z.number().positive(), run: z.number().positive() }),
  /** Sparks off a hard hit on metal (car, lamp / signal / power pole, fence, railing); off on the Low tier. */
  sparks: z.object({
    /** Impact (0-1) from which a metal hit sparks. */
    minImpact: unit,
    /** Sparks at the weakest and at a full-strength hit. */
    minCount: z.number().int().positive(),
    maxCount: z.number().int().positive(),
    /** Pool size: past it the oldest live sparks are reused. */
    cap: z.number().int().positive(),
    /** Lifetime range (s). */
    minLife: z.number().positive(),
    maxLife: z.number().positive(),
    /** Launch speed (m/s) at a full-strength hit, and gravity (m/s²). */
    speed: z.number().positive(),
    gravity: z.number().positive(),
    /** Streak length per m/s of speed (s): the tail trails this far behind the head. */
    streak: z.number().positive(),
  }),
  pop: z.object({
    /** Gains of the same kind and sign this close together (ms) add into one popup. */
    stackMs: z.number().int().positive(),
  }),
});
export type FeedbackFx = z.infer<typeof FeedbackFxSchema>;

export const FEEDBACK_FX: FeedbackFx = FeedbackFxSchema.parse({
  reducedMotionShake: 0.35,
  crash: { minImpact: 0.25, minSize: 0.7, maxSize: 1.6 },
  land: { minSpeed: 5, size: 0.45 },
  earthStep: { walk: 0.12, run: 0.22 },
  sparks: {
    minImpact: 0.3,
    minCount: 6,
    maxCount: 28,
    cap: 64,
    minLife: 0.3,
    maxLife: 0.6,
    speed: 9,
    gravity: 14,
    streak: 0.025,
  },
  pop: { stackMs: 1200 },
});

/** Camera shake multiplier from the comfort setting and the OS reduced-motion preference. */
export function shakeScale(enabled: boolean, reducedMotion: boolean, fx: FeedbackFx = FEEDBACK_FX): number {
  if (!enabled) return 0;
  return reducedMotion ? fx.reducedMotionShake : 1;
}

/** Dust puff size for a crash of `impact` (0-1), or 0 below the threshold. */
export function crashDustSize(impact: number, fx: FeedbackFx = FEEDBACK_FX): number {
  const c = fx.crash;
  if (impact < c.minImpact) return 0;
  const k = Math.min(1, (impact - c.minImpact) / (1 - c.minImpact));
  return c.minSize + (c.maxSize - c.minSize) * k;
}

/** Sparks a crash of `impact` (0-1) throws: none off metal or below the threshold, more the harder the hit. */
export function sparkCount(impact: number, metal: boolean, fx: FeedbackFx = FEEDBACK_FX): number {
  const c = fx.sparks;
  if (!metal || impact < c.minImpact) return 0;
  const k = Math.min(1, (impact - c.minImpact) / (1 - c.minImpact));
  return Math.round(c.minCount + (c.maxCount - c.minCount) * k);
}

export interface GainPop {
  readonly id: number;
  readonly delta: number;
  /** `performance.now()` of the latest gain folded in. */
  readonly at: number;
}

/**
 * The popup after a gain of `delta` at `now`: a live popup of the same sign within the stack window grows (same id,
 * so it stays on screen and counts up); anything else starts a fresh one.
 */
export function stackPop(prev: GainPop | null, delta: number, now: number, fx: FeedbackFx = FEEDBACK_FX): GainPop {
  if (prev && now - prev.at <= fx.pop.stackMs && Math.sign(prev.delta) === Math.sign(delta)) {
    return { id: prev.id, delta: prev.delta + delta, at: now };
  }
  return { id: (prev?.id ?? 0) + 1, delta, at: now };
}
