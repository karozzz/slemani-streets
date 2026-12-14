/**
 * Dynamic resolution (handoff §13): watches frame times and trades render resolution for a steady frame rate.
 * Pure logic, unit-tested; the game applies `scale` to the renderer's pixel ratio and steps the quality tier down
 * when even the minimum scale cannot hold the target.
 */
export interface GovernorOptions {
  /** Lowest render scale (fraction of the tier's pixel ratio). */
  readonly minScale: number;
  /** Below this average FPS the scale drops. */
  readonly lowFps: number;
  /** At or above this average FPS (sustained) the scale recovers. */
  readonly highFps: number;
  /** Seconds per evaluation window. */
  readonly window: number;
  /** Consecutive bad windows at the minimum scale before asking for a lower tier. */
  readonly tierDownWindows: number;
  /** Consecutive good windows before raising the scale. */
  readonly upWindows: number;
  /**
   * When the main thread's own work (simulation + draw submission) takes this fraction of the frame, the frame rate
   * is CPU-bound: lowering the resolution can't help, so slow windows count straight towards a lower tier (fewer
   * people and cars, smaller streaming radius).
   */
  readonly cpuBoundFraction: number;
  /**
   * After a scale drop the frame rate must rise by this fraction within `capProbeWindows`. If it doesn't and the rate
   * sits at one of `capRates`, it is held by the display or the browser (a 30 Hz rAF cap on battery saver, a 30 or
   * 50 Hz panel), not by the GPU: the scale is restored and that rate becomes the target instead of a reason to blur
   * the picture or drop a tier. At any other rate the drop stays and governing goes on as usual (further drops, then a
   * lower tier), so GPU work that resolution doesn't touch never parks the game below the target.
   */
  readonly capGain: number;
  /** Windows after a scale drop before deciding whether it helped. */
  readonly capProbeWindows: number;
  /** Frame rates a display or browser caps rAF at. */
  readonly capRates: readonly number[];
  /** How close (fraction) a measured rate must be to one of `capRates` to count as capped. */
  readonly capTolerance: number;
}

export const DEFAULT_GOVERNOR: GovernorOptions = {
  minScale: 0.6,
  lowFps: 50,
  highFps: 57,
  window: 0.5,
  tierDownWindows: 4,
  upWindows: 6,
  cpuBoundFraction: 0.7,
  capGain: 0.05,
  capProbeWindows: 2,
  capRates: [30, 50],
  capTolerance: 0.06,
};

/** Sharp phone graphics: hold ~30 FPS and never drop below 75 % resolution (a lower tier comes first). */
export const SHARP_PHONE_GOVERNOR: GovernorOptions = {
  ...DEFAULT_GOVERNOR,
  minScale: 0.75,
  lowFps: 27,
  highFps: 32,
};

export type GovernorDecision = 'none' | 'scale' | 'tierDown';

export class ResolutionGovernor {
  scale = 1;
  private frames = 0;
  private time = 0;
  private cpu = 0;
  private bad = 0;
  private good = 0;
  /** Frame rate the display/browser caps us at, once a scale drop failed to raise it (0 = no cap seen). */
  private cap = 0;
  /** An unconfirmed scale drop: the scale before it, the rate that caused it and the windows seen since. */
  private probe: { scale: number; fps: number; windows: number } | null = null;

  constructor(private readonly opts: GovernorOptions = DEFAULT_GOVERNOR) {}

  /** Forget history (after a teleport, a tier change or a pause). */
  reset(scale = this.scale): void {
    this.scale = Math.max(this.opts.minScale, Math.min(1, scale));
    this.frames = 0;
    this.time = 0;
    this.cpu = 0;
    this.bad = 0;
    this.good = 0;
    this.probe = null;
  }

  /** The frame-rate cap detected so far (0 when none): the governor aims for it instead of `lowFps`. */
  get capFps(): number {
    return this.cap;
  }

  /**
   * Feeds one frame (`cpuSeconds`: main-thread time spent on it, when known); returns what changed. Stalls over
   * 250 ms (tab switch, a GC) are ignored.
   */
  push(frameDt: number, cpuSeconds = 0): GovernorDecision {
    if (frameDt <= 0 || frameDt > 0.25) return 'none';
    this.frames++;
    this.time += frameDt;
    this.cpu += Math.min(cpuSeconds, frameDt);
    if (this.time < this.opts.window) return 'none';
    const fps = this.frames / this.time;
    const cpuBound = this.cpu >= this.time * this.opts.cpuBoundFraction;
    this.frames = 0;
    this.time = 0;
    this.cpu = 0;
    if (this.probe) {
      const p = this.probe;
      if (fps >= p.fps * (1 + this.opts.capGain)) {
        this.probe = null;
      } else if (++p.windows >= this.opts.capProbeWindows && !this.isCapRate(fps)) {
        // No gain, but not at a cap rate either: GPU work that doesn't scale with pixels, or a noisy window behind the
        // drop. Govern as usual (further drops, then a lower tier) instead of restoring and probing in a loop.
        this.probe = null;
      } else if (p.windows >= this.opts.capProbeWindows) {
        // The lower resolution bought nothing at a cap rate: the display holds us there. Undo it and aim for the cap.
        this.probe = null;
        this.cap = Math.max(this.cap, fps, p.fps);
        this.bad = 0;
        this.good = 0;
        if (this.scale !== p.scale) {
          this.scale = p.scale;
          return 'scale';
        }
        return 'none';
      } else {
        return 'none';
      }
    }
    // A detected cap lowers the targets to just under it; a rate clearly above it means the cap is gone.
    if (this.cap > 0 && fps > this.cap * (1 + 2 * this.opts.capGain)) this.cap = 0;
    const lowFps = this.cap > 0 ? Math.min(this.opts.lowFps, this.cap * 0.9) : this.opts.lowFps;
    const highFps = this.cap > 0 ? Math.min(this.opts.highFps, this.cap * 0.97) : this.opts.highFps;
    if (fps < lowFps) {
      this.good = 0;
      if (!cpuBound && this.scale > this.opts.minScale + 1e-6) {
        // Drop harder the further below target we are.
        const step = fps < lowFps * 0.7 ? 0.15 : 0.08;
        this.probe = { scale: this.scale, fps, windows: 0 };
        this.scale = Math.max(this.opts.minScale, this.scale - step);
        this.bad = 0;
        return 'scale';
      }
      this.bad++;
      if (this.bad >= this.opts.tierDownWindows) {
        this.bad = 0;
        return 'tierDown';
      }
      return 'none';
    }
    this.bad = 0;
    if (fps >= highFps && this.scale < 1) {
      this.good++;
      if (this.good >= this.opts.upWindows) {
        this.good = 0;
        this.scale = Math.min(1, this.scale + 0.05);
        return 'scale';
      }
    } else {
      this.good = 0;
    }
    return 'none';
  }

  private isCapRate(fps: number): boolean {
    return this.opts.capRates.some((r) => Math.abs(fps - r) <= r * this.opts.capTolerance);
  }
}
