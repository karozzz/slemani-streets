import { WEAPON_SWAP, type WeaponSwapTuning } from '../../content/weaponSwap';
import type { WeaponId } from '../../content/combat';

type Phase = 'idle' | 'lower' | 'raise';

/** Whether a weapon slot puts a gun in the hand (bare fists and the holstered state do not). */
export function hasGun(weapon: WeaponId | null): boolean {
  return weapon !== null && weapon !== 'fists';
}

/** Smoothstep of a clamped 0..1 value. */
function ease(u: number): number {
  const t = u < 0 ? 0 : u > 1 ? 1 : u;
  return t * t * (3 - 2 * t);
}

/**
 * Render-side weapon swap timeline: the old gun lowers out, then the new one raises in. `level` is how far the
 * hands are lowered (0 = ready, 1 = fully down) and `shown` is the weapon drawn in the hand right now: the old one
 * while lowering, the new one while raising. Pure and allocation-free.
 */
export class WeaponSwap {
  private phase: Phase = 'idle';
  /** Linear lowered amount, 0..1. */
  private u = 0;
  private from: WeaponId | null = null;
  private to: WeaponId | null = null;

  constructor(private readonly tuning: WeaponSwapTuning = WEAPON_SWAP) {}

  get active(): boolean {
    return this.phase !== 'idle';
  }

  /** Lowered amount (eased) while swapping, or −1 when no swap is running. */
  get level(): number {
    return this.phase === 'idle' ? -1 : ease(this.u);
  }

  /** The weapon to draw: the old one during the lower phase, otherwise `current` (the new one). */
  shown(current: WeaponId | null): WeaponId | null {
    return this.phase === 'lower' ? this.from : current;
  }

  /** The weapon in hand changed from `from` to `to`. A swap already running turns around from where it is. */
  change(from: WeaponId | null, to: WeaponId | null): void {
    if (this.phase === 'idle') {
      this.from = from;
      this.to = to;
      if (hasGun(from)) {
        this.phase = 'lower';
        this.u = 0;
      } else {
        this.phase = 'raise';
        this.u = 1;
      }
      return;
    }
    if (this.phase === 'raise') this.from = this.to;
    this.to = to;
    this.phase = 'lower';
  }

  /** Drops any running swap (knockout, teleport, mode change). */
  cancel(): void {
    this.phase = 'idle';
    this.u = 0;
    this.from = null;
    this.to = null;
  }

  /** Advances by `dt` seconds; holding aim runs the swap `aimSpeedUp` times faster. */
  update(dtRaw: number, aiming: boolean): void {
    if (this.phase === 'idle') return;
    const t = this.tuning;
    const dt = Number.isFinite(dtRaw) ? Math.min(Math.max(dtRaw, 0), 0.25) : 0;
    const k = dt * (aiming ? t.aimSpeedUp : 1);
    if (this.phase === 'lower') {
      this.u += k / t.lowerTime;
      if (this.u >= 1) {
        this.u = 1;
        this.phase = 'raise';
      }
    } else {
      this.u -= k / t.raiseTime;
      if (this.u <= 0) this.cancel();
    }
  }
}
