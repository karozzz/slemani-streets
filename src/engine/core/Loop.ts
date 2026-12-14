/**
 * Fixed-timestep simulation loop with interpolated rendering (ADR-008).
 * `step` runs at a fixed rate; `render` receives the interpolation factor alpha ∈ [0, 1).
 */
export interface LoopCallbacks {
  step(dt: number): void;
  /** `frameDt` is game time (scaled by the loop's time scale); `realDt` is wall-clock time. */
  render(alpha: number, frameDt: number, realDt: number): void;
}

/** Smoothstep of a clamped 0..1 value. */
function ease(u: number): number {
  const t = u < 0 ? 0 : u > 1 ? 1 : u;
  return t * t * (3 - 2 * t);
}

/**
 * Game speed (1 = normal), eased toward a target over `easeSeconds` of real time. The loop multiplies frame time by
 * it before the fixed-step accumulator, so slow motion runs the very same fixed steps, just fewer per real second.
 */
export class TimeScale {
  private current = 1;
  private from = 1;
  private target = 1;
  private u = 1;

  constructor(private readonly easeSeconds = 0.15) {}

  get value(): number {
    return this.current;
  }

  /** Eases toward `target` (> 0) from wherever the scale is now. */
  set(target: number): void {
    if (!(target > 0) || target === this.target) return;
    this.from = this.current;
    this.target = target;
    this.u = 0;
  }

  /** Back to normal speed at once (pause, menus, knockout): nothing may be left in slow motion. */
  reset(): void {
    this.current = this.from = this.target = 1;
    this.u = 1;
  }

  update(realDt: number): void {
    if (this.u >= 1) return;
    this.u = Number.isFinite(realDt) && realDt > 0 ? this.u + realDt / this.easeSeconds : this.u;
    this.current = this.from + (this.target - this.from) * ease(this.u);
  }
}

export class FixedStepAccumulator {
  private acc = 0;

  constructor(
    readonly stepSeconds: number,
    readonly maxStepsPerFrame: number,
  ) {}

  /** Advances by `frameDt` seconds, returns how many fixed steps to run and the leftover alpha. */
  advance(frameDt: number): { steps: number; alpha: number } {
    this.acc += Math.min(frameDt, this.stepSeconds * this.maxStepsPerFrame);
    let steps = 0;
    while (this.acc >= this.stepSeconds && steps < this.maxStepsPerFrame) {
      this.acc -= this.stepSeconds;
      steps++;
    }
    if (steps === this.maxStepsPerFrame) this.acc = Math.min(this.acc, this.stepSeconds);
    return { steps, alpha: this.acc / this.stepSeconds };
  }
}

const FRAME_CAP_SLACK_MS = 4;

export class Loop {
  private readonly fixed: FixedStepAccumulator;
  private last = -1;
  private running = false;
  private held = false;
  private lastAlpha = 0;
  /**
   * Frame-rate cap (settings): frames that arrive sooner than this after the last drawn one are skipped whole, so a
   * 60 or 120 Hz display draws every 2nd or 4th frame at a 30 FPS cap. 0 = draw every display frame.
   */
  minFrameMs = 0;

  constructor(
    private readonly callbacks: LoopCallbacks,
    hz = 60,
    readonly timeScale = new TimeScale(),
  ) {
    this.fixed = new FixedStepAccumulator(1 / hz, 5);
  }

  /** Called once per animation frame with a timestamp in ms. */
  frame(nowMs: number): void {
    if (!this.running) return;
    // A few ms of slack: display frames jitter around their interval and must not push a 30 FPS cap down to 20.
    if (this.minFrameMs > 0 && this.last >= 0 && nowMs - this.last < this.minFrameMs - FRAME_CAP_SLACK_MS) return;
    const realDt = this.last < 0 ? 0 : (nowMs - this.last) / 1000;
    this.last = nowMs;
    if (this.held) {
      this.callbacks.render(this.lastAlpha, realDt, realDt);
      return;
    }
    this.timeScale.update(realDt);
    const frameDt = realDt * this.timeScale.value;
    const { steps, alpha } = this.fixed.advance(frameDt);
    for (let i = 0; i < steps; i++) this.callbacks.step(this.fixed.stepSeconds);
    this.lastAlpha = alpha;
    this.callbacks.render(alpha, frameDt, realDt);
  }

  /**
   * Freezes the simulation while frames keep rendering (photo mode): no fixed steps run and the interpolation
   * factor stays where it was, so nothing in the scene moves. Releasing resumes without a catch-up burst.
   */
  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    if (!held) this.last = -1;
  }

  start(): void {
    this.running = true;
    this.last = -1;
  }

  stop(): void {
    this.running = false;
  }
}

/** Rolling FPS / frame-time statistics over a time window. */
export class FrameStats {
  private readonly samples: number[] = [];

  constructor(private readonly windowSeconds = 1) {}

  push(frameDt: number): void {
    if (frameDt <= 0) return;
    this.samples.push(frameDt);
    let total = 0;
    for (const s of this.samples) total += s;
    while (total > this.windowSeconds && this.samples.length > 1) total -= this.samples.shift() ?? 0;
  }

  get fps(): number {
    if (this.samples.length === 0) return 0;
    let total = 0;
    for (const s of this.samples) total += s;
    return this.samples.length / total;
  }

  get worstFrameMs(): number {
    return this.samples.length ? Math.max(...this.samples) * 1000 : 0;
  }
}
