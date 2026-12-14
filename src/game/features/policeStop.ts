import type { ArrestRules } from '../../content/arrest';

/** Where a stop stands: not called, called and running, ended with a fine, or refused (it becomes a chase). */
export type StopPhase = 'none' | 'offered' | 'complied' | 'refused';

/** The running stop's clocks (one per wanted spell; `resetStop` when the heat is gone). */
export interface StopState {
  phase: StopPhase;
  /** Seconds the player has waited without a break. */
  waited: number;
  /** Seconds spent running away, added up over the stop. */
  fled: number;
  /** Seconds spent moving (not standing still) while it is called, added up: walking off slowly ignores it too. */
  ignored: number;
}

/** The player as the stop sees them this step. */
export interface StopInput {
  /** Distance to the nearest officer who sees the player (Infinity when none does). */
  readonly officerDistance: number;
  /** A gun (not fists) is raised. */
  readonly armed: boolean;
  /** m/s. */
  readonly speed: number;
  readonly inCar: boolean;
  /** Inside a quiet zone (places of worship and remembrance): no stop is called or counted there. */
  readonly quiet: boolean;
}

export function newStop(): StopState {
  return { phase: 'none', waited: 0, fled: 0, ignored: 0 };
}

export function resetStop(s: StopState): void {
  s.phase = 'none';
  s.waited = 0;
  s.fled = 0;
  s.ignored = 0;
}

/**
 * Advances the stop by `dt` and returns its phase. A stop is called once a seeing officer is within `offerRange`.
 * While called: a raised gun refuses it at once; running away adds to `fled` and refuses it at `fleeSeconds`;
 * moving at all adds to `ignored` and refuses it at `ignoreSeconds` (so walking off slowly cannot keep it open forever);
 * standing still within reach of an officer builds `waited` (any break starts it again) and complies at
 * `holdSeconds`. Inside a quiet zone the clocks stand still. A finished stop keeps its phase until `resetStop`. Pure.
 */
export function stepStop(s: StopState, dt: number, i: StopInput, r: ArrestRules): StopPhase {
  if (s.phase === 'complied' || s.phase === 'refused') return s.phase;
  if (i.quiet) return s.phase;
  if (s.phase === 'none') {
    if (i.officerDistance > r.offerRange) return s.phase;
    s.phase = 'offered';
  }
  if (i.armed) {
    s.phase = 'refused';
    return s.phase;
  }
  if (i.speed > (i.inCar ? r.fleeCar : r.fleeFoot)) {
    s.fled += dt;
    if (s.fled >= r.fleeSeconds) {
      s.phase = 'refused';
      return s.phase;
    }
  }
  const still = i.speed <= (i.inCar ? r.stillCar : r.stillFoot);
  if (!still) {
    s.ignored += dt;
    if (s.ignored >= r.ignoreSeconds) {
      s.phase = 'refused';
      return s.phase;
    }
  }
  const waiting = still && i.officerDistance <= (i.inCar ? r.reachCar : r.reachFoot);
  s.waited = waiting ? s.waited + dt : 0;
  if (s.waited >= r.holdSeconds) s.phase = 'complied';
  return s.phase;
}

/** The fine for `cash` IQD: `fineShare` of it, clamped to [fineMin, fineMax], never more than the player has. Pure. */
export function fineFor(cash: number, r: ArrestRules): number {
  const have = Math.max(0, Math.floor(cash));
  const share = Math.round(have * r.fineShare);
  return Math.min(have, Math.max(r.fineMin, Math.min(r.fineMax, share)));
}

/**
 * The stop as the police system and the `policeStop` module share it (written every step, like `livePose`; not store
 * state). The module tells the police where the player is (in a car, in a quiet zone) and that stops are on; the
 * police report the phase and the waiting progress.
 */
export const liveStop = {
  /** The `policeStop` module is bound: without it a level-one call stays the old firefight. */
  enabled: false,
  inCar: false,
  quiet: false,
  phase: 'none' as StopPhase,
  /** 0..1 of `holdSeconds` waited. */
  progress: 0,
};
