import type { GameMode } from '../state/GameStore';

/** One step's worth of travel for the stats: metres walked, metres driven. */
export interface TravelDelta {
  walked: number;
  driven: number;
}

/**
 * Measures distance walked and driven from successive player positions. A jump longer than `teleportM` in one step
 * (fast travel, respawn, a car reset) and any change of mode only re-anchor; flying never counts.
 */
export class TravelMeter {
  private x = 0;
  private z = 0;
  private mode: GameMode | null = null;
  private readonly out: TravelDelta = { walked: 0, driven: 0 };

  constructor(private readonly teleportM: number) {}

  /** The returned object is reused on every call. */
  step(mode: GameMode, x: number, z: number): TravelDelta {
    this.out.walked = 0;
    this.out.driven = 0;
    if (this.mode === mode && mode !== 'fly') {
      const d = Math.hypot(x - this.x, z - this.z);
      if (d > 0 && d <= this.teleportM) {
        if (mode === 'foot') this.out.walked = d;
        else this.out.driven = d;
      }
    }
    this.mode = mode;
    this.x = x;
    this.z = z;
    return this.out;
  }

  /** Forget the anchor (the next step only re-anchors). */
  reset(): void {
    this.mode = null;
  }
}

/**
 * Top speed that a single physics spike (a crash) can't set: the speed is low-passed with time constant `tau` (s)
 * before it counts.
 */
export class SpeedFilter {
  private value = 0;

  constructor(private readonly tau: number) {}

  step(dt: number, speed: number): number {
    const a = dt <= 0 ? 0 : 1 - Math.exp(-dt / this.tau);
    this.value += (speed - this.value) * a;
    return this.value;
  }

  reset(): void {
    this.value = 0;
  }
}
