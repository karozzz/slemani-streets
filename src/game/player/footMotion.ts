import type { FootMovement } from '../../content/footMovement';

/** Mutable horizontal velocity (m/s). */
export interface Vel2 {
  x: number;
  z: number;
}

/** Moves `v` towards (tx, tz) by at most `maxDelta` as a vector, so a reversal passes through zero. */
export function approachVelocity(v: Vel2, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - v.x;
  const dz = tz - v.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= maxDelta || dist < 1e-9) {
    v.x = tx;
    v.z = tz;
    return;
  }
  const k = maxDelta / dist;
  v.x += dx * k;
  v.z += dz * k;
}

/**
 * One step of horizontal velocity towards the target (tx, tz). On the ground: `groundAccel` towards the target,
 * `groundDecel` with no input, `turnAroundAccel` when the target opposes the current velocity, a straight skid at `skidDecel` for a sharp turn
 * above `skidUntilSpeed`. In the air: steering at
 * `airAccel`; speed already carried is kept (momentum) unless the input pushes against it, and with no input
 * nothing changes.
 */
export function stepFootVelocity(
  v: Vel2,
  tx: number,
  tz: number,
  dt: number,
  grounded: boolean,
  m: FootMovement,
): void {
  const noInput = tx * tx + tz * tz < 1e-6;
  if (!grounded) {
    if (noInput) return;
    const before = Math.hypot(v.x, v.z);
    // Pushing against the carried velocity brakes it (weakly); steering along or across it keeps the speed.
    const opposing = v.x * tx + v.z * tz < 0;
    approachVelocity(v, tx, tz, m.airAccel * dt);
    const after = Math.hypot(v.x, v.z);
    if (!opposing && after < before && after > 1e-6) {
      const k = before / after;
      v.x *= k;
      v.z *= k;
    }
    return;
  }
  const speed = Math.hypot(v.x, v.z);
  if (
    !noInput &&
    speed > m.skidUntilSpeed &&
    v.x * tx + v.z * tz < Math.cos(m.skidAngle) * speed * Math.hypot(tx, tz)
  ) {
    // Sharp turn above a run: the feet plant and the body skids along its old line before it pushes off the new way.
    const k = Math.max(0, speed - m.skidDecel * dt) / speed;
    v.x *= k;
    v.z *= k;
    return;
  }
  const rate = noInput ? m.groundDecel : v.x * tx + v.z * tz < 0 ? m.turnAroundAccel : m.groundAccel;
  approachVelocity(v, tx, tz, rate * dt);
}

/**
 * Drawn-minus-physical height (m) after one fixed step: a stair snap of `snap` metres (the capsule jumped up or down
 * a step this step, 0 otherwise) is held back in full, then the lag eases to zero at `rate` (1/s). Clamped to `max`
 * so a run of stairs never leaves the body far from the capsule.
 */
export function easeStepLag(lag: number, snap: number, dt: number, rate: number, max: number): number {
  const held = Math.max(-max, Math.min(max, lag - snap));
  return held * Math.exp(-rate * dt);
}

/** Body turn rate (rad/s) for a horizontal speed: `walkTurnRate` when slow, `sprintTurnRate` when fast, blended between. */
export function turnRateForSpeed(speed: number, m: FootMovement): number {
  const span = m.turnFastSpeed - m.turnSlowSpeed;
  const t = span > 0 ? Math.min(1, Math.max(0, (speed - m.turnSlowSpeed) / span)) : speed >= m.turnFastSpeed ? 1 : 0;
  return m.walkTurnRate + (m.sprintTurnRate - m.walkTurnRate) * t;
}

/**
 * Coyote time and jump buffering. Call `step` once per fixed step before moving the body with whether the body is
 * grounded now and whether a jump was pressed this step; a true result means "jump this step" and consumes both
 * windows (no double jump). A grounded body with a fresh press always jumps, even with zero-length windows.
 */
export class JumpAssist {
  private coyote = 0;
  private buffer = 0;
  /**
   * After a jump the coyote window only refills once the body has been seen airborne, or once it has stayed grounded
   * for a whole coyote window (the jump was blocked, e.g. by a low ceiling) so jumping is never locked out.
   */
  private launched = false;
  private sinceLaunch = 0;

  constructor(
    private readonly coyoteTime: number,
    private readonly bufferTime: number,
  ) {}

  reset(): void {
    this.coyote = 0;
    this.buffer = 0;
    this.launched = false;
    this.sinceLaunch = 0;
  }

  step(dt: number, grounded: boolean, pressed: boolean): boolean {
    this.buffer = pressed ? this.bufferTime : Math.max(0, this.buffer - dt);
    if (this.launched) {
      this.sinceLaunch += dt;
      if (!grounded || this.sinceLaunch > this.coyoteTime) this.launched = false;
    }
    if (!grounded) this.coyote = Math.max(0, this.coyote - dt);
    else if (!this.launched) this.coyote = this.coyoteTime;
    const canJump = (grounded && !this.launched) || this.coyote > 0;
    if ((pressed || this.buffer > 0) && canJump) {
      this.buffer = 0;
      this.coyote = 0;
      this.launched = true;
      this.sinceLaunch = 0;
      return true;
    }
    return false;
  }
}
