import { footstepInterval, footstepWeight, type StepSurface } from '../../../engine/audio/mapping';
import { FEEDBACK_FX } from '../../../content/feedbackFx';
import type { ModuleHost, StepGround } from '../host';
import type { FeatureModule } from '../module';

/** A pavement point this close (m) means the foot is on the pavement; otherwise the road. */
const PAVEMENT_REACH = 0.9;
/**
 * Rising or falling faster than this (m/s), and steeper than any street, is a jump or a fall: no steps in the air.
 * ponytail: guessed from the height change (the feature world has no grounded flag); a step can still land at the top
 * of a running jump. Add `grounded` to `FeatureWorld` if that is heard.
 */
const AIRBORNE_SPEED = 2.5;
const AIRBORNE_SLOPE = 0.8;
/** Climbing steeper than this (rise per metre walked) is a flight of steps, not a street: stone treads. */
const STAIR_SLOPE = 0.35;

/**
 * Ground under the feet: `stone` on stairs and in landmark precincts (citadel, mosque courtyards), then pavement
 * from the host's pavement lookup, then grass / earth from its ground query, else the road.
 */
export function stepSurface(
  indoors: boolean,
  onPavement: boolean,
  ground: StepGround = 'other',
  stone = false,
): StepSurface {
  if (indoors) return 'indoor';
  if (stone && ground !== 'grass') return 'stone';
  if (onPavement) return 'pavement';
  return ground === 'grass' ? 'grass' : ground === 'earth' ? 'earth' : 'asphalt';
}

/** Which footfall (counting from phase 0) a gait phase is at: a foot lands at π/2 + kπ. */
export function footfall(phase: number): number {
  return Math.floor((phase - Math.PI / 2) / Math.PI);
}

/**
 * Backlog G22: footsteps on foot, by surface, quieter when slow (crouched or creeping). They sound when the animated
 * body puts a foot down (`gaitPhase`); a timer at the gait's usual cadence only without one.
 */
export default function createFootsteps(): FeatureModule {
  let host: ModuleHost | null = null;
  let until = 0;
  let lastY = Number.NaN;
  let lastFall = Number.NaN;
  return {
    id: 'footsteps',
    bind(h) {
      host = h;
      until = 0;
      lastY = Number.NaN;
      lastFall = Number.NaN;
    },
    step(dt, w) {
      const vy = Number.isNaN(lastY) || dt <= 0 ? 0 : (w.y - lastY) / dt;
      lastY = w.y;
      const interval = footstepInterval(w.speed);
      if (!host || w.mode !== 'foot' || w.travelling || w.knockedOut || interval === Infinity) {
        // The first step after standing still lands a moment after moving off, not at once.
        until = 0.12;
        lastFall = w.gaitPhase !== undefined && Number.isFinite(w.gaitPhase) ? footfall(w.gaitPhase) : Number.NaN;
        return;
      }
      if (Math.abs(vy) > Math.max(AIRBORNE_SPEED, AIRBORNE_SLOPE * w.speed)) return;
      if (w.gaitPhase !== undefined && Number.isFinite(w.gaitPhase)) {
        // one step per foot put down by the animation (a jump of several footfalls in one frame sounds once)
        const fall = footfall(w.gaitPhase);
        const landed = Number.isFinite(lastFall) && fall > lastFall;
        lastFall = fall;
        if (!landed) return;
      } else {
        until -= dt;
        if (until > 0) return;
        until += interval;
        if (until < 0) until = interval;
      }
      const onPavement = !w.indoors && host.pavement(w.x, w.z, PAVEMENT_REACH) !== null;
      const ground = w.indoors ? 'other' : host.ground(w.x, w.z);
      const stone =
        Math.abs(vy) > STAIR_SLOPE * w.speed || host.zones().some((z) => Math.hypot(w.x - z.x, w.z - z.z) < z.r);
      const surface = stepSurface(w.indoors, onPavement, ground, stone);
      const weight = footstepWeight(w.speed);
      host.sound(`step-${surface}-${weight}`);
      if (surface === 'earth' && weight !== 'soft') host.dust(w.x, w.y, w.z, FEEDBACK_FX.earthStep[weight]);
    },
  };
}
