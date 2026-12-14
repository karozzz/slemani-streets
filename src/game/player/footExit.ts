import type { FootAnimation } from '../../content/footAnimation';

/** Tunables of the step-out animation. */
export type ExitTuning = FootAnimation['exit'];

/** Smoothstep ease-in-out of a 0..1 progress. */
export function easeInOut(p: number): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
  return t * t * (3 - 2 * t);
}

/**
 * Advances the step-out progress by `dt`. Normally it takes `duration` seconds; once the player moves or jumps
 * (`cancelled`) it speeds up so the rest finishes within `cancelTime`, without ever jumping.
 */
export function advanceExit(progress: number, dt: number, cancelled: boolean, x: ExitTuning): number {
  const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  const rate = cancelled ? Math.max(1 / x.duration, 1 / x.cancelTime) : 1 / x.duration;
  return Math.min(1, progress + step * rate);
}

/** Writes the drawn body position, from the seat (progress 0) to the standing feet (progress 1), into `out`. */
export function lerpExit<T extends { x: number; y: number; z: number }>(
  out: T,
  seat: { readonly x: number; readonly y: number; readonly z: number },
  feet: { readonly x: number; readonly y: number; readonly z: number },
  progress: number,
): T {
  const e = easeInOut(progress);
  out.x = seat.x + (feet.x - seat.x) * e;
  out.y = seat.y + (feet.y - seat.y) * e;
  out.z = seat.z + (feet.z - seat.z) * e;
  return out;
}

/**
 * Body yaw while stepping out: from the seat's yaw to the standing yaw by the shortest way, plus a turn towards
 * the door side (`doorTurn`, rad) that peaks mid-swing and is gone at both ends.
 */
export function exitYaw(seatYaw: number, bodyYaw: number, progress: number, doorTurn: number): number {
  const e = easeInOut(progress);
  const d = Math.atan2(Math.sin(bodyYaw - seatYaw), Math.cos(bodyYaw - seatYaw));
  return seatYaw + d * e + doorTurn * Math.sin(Math.PI * e);
}
