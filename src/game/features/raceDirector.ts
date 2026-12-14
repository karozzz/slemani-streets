/** Medal 0 none, 1 bronze, 2 silver, 3 gold. */
export type Medal = 0 | 1 | 2 | 3;

export type RacePhase = 'idle' | 'countdown' | 'running';

/** What a step changed: `go` at the end of the countdown, `checkpoint` (index passed), `finish` (time in seconds). */
export type RaceEvent =
  | { readonly kind: 'go' }
  | { readonly kind: 'checkpoint'; readonly index: number }
  | { readonly kind: 'finish'; readonly seconds: number };

export interface RaceMedals {
  readonly gold: number;
  readonly silver: number;
  readonly bronze: number;
}

/** The medal a time earns; a time exactly on a threshold still earns it. */
export function medalFor(seconds: number, m: RaceMedals): Medal {
  return seconds <= m.gold ? 3 : seconds <= m.silver ? 2 : seconds <= m.bronze ? 1 : 0;
}

/** A job, an errand or a story chapter is running: no time trial may start (the gate and the phone alike). */
export function raceBlocked(w: {
  readonly missionActive: boolean;
  readonly jobActive?: boolean;
  readonly errandActive?: boolean;
}): boolean {
  return w.missionActive || w.jobActive === true || w.errandActive === true;
}

/** Seconds as saved centiseconds (≥ 1, so 0 keeps meaning "no best yet"). */
export function toCentis(seconds: number): number {
  return Math.max(1, Math.round(seconds * 100));
}

/** The best to store: the run when there was none (0) or it is faster, otherwise the saved one. */
export function nextBest(savedCs: number, runCs: number): number {
  return savedCs <= 0 || runCs < savedCs ? runCs : savedCs;
}

/**
 * One checkpoint time trial (pure: no three.js, no DOM). The countdown, then checkpoints strictly in order — a
 * checkpoint only counts within `passRadius` of the next one, so skipping one never counts — and the clock.
 */
export class RaceDirector {
  phase: RacePhase = 'idle';
  /** Index of the next checkpoint to pass (0 is the start gate, passed at "go"). */
  next = 0;
  countdown = 0;
  elapsed = 0;
  private points: ReadonlyArray<{ readonly x: number; readonly z: number }> = [];

  constructor(private readonly passRadius: number) {}

  get total(): number {
    return this.points.length;
  }

  start(points: ReadonlyArray<{ readonly x: number; readonly z: number }>, countdownSeconds: number): void {
    this.points = points;
    this.phase = 'countdown';
    this.countdown = countdownSeconds;
    this.elapsed = 0;
    this.next = 1;
  }

  cancel(): void {
    this.phase = 'idle';
  }

  step(dt: number, x: number, z: number): RaceEvent | null {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown > 0) return null;
      this.phase = 'running';
      return { kind: 'go' };
    }
    if (this.phase !== 'running') return null;
    this.elapsed += dt;
    const p = this.points[this.next];
    if (!p || Math.hypot(p.x - x, p.z - z) > this.passRadius) return null;
    const index = this.next++;
    if (this.next < this.points.length) return { kind: 'checkpoint', index };
    this.phase = 'idle';
    return { kind: 'finish', seconds: this.elapsed };
  }
}
