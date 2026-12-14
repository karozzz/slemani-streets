import { describe, expect, it } from 'vitest';
import { FOOT_MOVEMENT as M, FootMovementSchema } from '../../src/content/footMovement';
import {
  JumpAssist,
  approachVelocity,
  easeStepLag,
  stepFootVelocity,
  turnRateForSpeed,
} from '../../src/game/player/footMotion';

const RUN = 4.2;
const SPRINT = 6.8;

function simulate(
  v: { x: number; z: number },
  tx: number,
  tz: number,
  seconds: number,
  hz: number,
  grounded: boolean,
): void {
  const n = Math.round(seconds * hz);
  for (let i = 0; i < n; i++) stepFootVelocity(v, tx, tz, 1 / hz, grounded, M);
}

describe('foot velocity', () => {
  it('tunables are validated', () => {
    expect(() => FootMovementSchema.parse({ ...M, groundAccel: 0 })).toThrow();
  });

  it('approach moves by at most the limit and lands exactly on the target', () => {
    const v = { x: 0, z: 0 };
    approachVelocity(v, 3, 4, 1);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(1, 6);
    approachVelocity(v, 3, 4, 10);
    expect(v).toEqual({ x: 3, z: 4 });
  });

  it('reaches run speed in about 0.15 to 0.2 s', () => {
    const v = { x: 0, z: 0 };
    simulate(v, 0, -RUN, 0.1, 60, true);
    expect(Math.hypot(v.x, v.z)).toBeLessThan(RUN);
    simulate(v, 0, -RUN, 0.1, 60, true);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(RUN, 5);
  });

  it('stops from a run within 0.15 s without overshooting or reversing', () => {
    const v = { x: 0, z: -RUN };
    for (let i = 0; i < 9; i++) {
      stepFootVelocity(v, 0, 0, 1 / 60, true, M);
      expect(v.z).toBeLessThanOrEqual(0);
    }
    expect(Math.hypot(v.x, v.z)).toBeLessThan(0.01);
  });

  it('a reversal decelerates through zero first', () => {
    const v = { x: 0, z: -RUN };
    let minSpeed = RUN;
    let steps = 0;
    while (v.z < RUN - 1e-6 && steps < 600) {
      stepFootVelocity(v, 0, RUN, 1 / 60, true, M);
      minSpeed = Math.min(minSpeed, Math.hypot(v.x, v.z));
      steps++;
    }
    expect(minSpeed).toBeLessThan(0.5);
    expect(steps / 60).toBeGreaterThan(0.15);
    expect(steps / 60).toBeLessThan(0.3);
  });

  it('plants and skids along the old line on a sharp turn from a sprint, then turns', () => {
    // Steering straight at the new heading swung a sprint through a right angle in 0.4 s with no skid.
    const v = { x: 0, z: -SPRINT };
    simulate(v, SPRINT, 0, 0.05, 60, true);
    expect(v.x).toBe(0);
    expect(-v.z).toBeLessThan(SPRINT - 0.5);
    let steps = 0;
    while (-v.z > M.skidUntilSpeed && steps < 60) {
      stepFootVelocity(v, SPRINT, 0, 1 / 60, true, M);
      steps++;
    }
    expect(steps / 60).toBeGreaterThan(0.05);
    expect(steps / 60).toBeLessThan(0.15);
    simulate(v, SPRINT, 0, 0.6, 60, true);
    expect(v.x).toBeCloseTo(SPRINT, 5);
    // A run (below the skid speed) still turns at once.
    const w = { x: 0, z: -RUN };
    simulate(w, RUN, 0, 1 / 60, 60, true);
    expect(w.x).toBeGreaterThan(0);
  });

  it('keeps momentum in the air and steers only weakly', () => {
    const v = { x: 0, z: -SPRINT };
    simulate(v, 0, 0, 0.5, 60, false);
    expect(v).toEqual({ x: 0, z: -SPRINT });
    simulate(v, SPRINT, 0, 0.5, 60, false);
    expect(Math.hypot(v.x, v.z)).toBeGreaterThanOrEqual(SPRINT - 1e-9);
    expect(v.z).toBeLessThan(-SPRINT * 0.8);
    const w = { x: 0, z: 0 };
    simulate(w, RUN, 0, 0.1, 60, false);
    expect(Math.hypot(w.x, w.z)).toBeCloseTo(M.airAccel * 0.1, 5);
    expect(Math.hypot(w.x, w.z)).toBeLessThan(RUN / 4);
  });

  it('a sprint-jump keeps its speed when the sprint is released in the air', () => {
    const v = { x: 0, z: -SPRINT };
    simulate(v, 0, -RUN, 0.4, 60, false);
    expect(Math.hypot(v.x, v.z)).toBeCloseTo(SPRINT, 5);
  });

  it('is frame-rate independent', () => {
    const ends = [30, 60, 120].map((hz) => {
      const v = { x: 0, z: 0 };
      simulate(v, 3, -2, 0.3, hz, true);
      simulate(v, -3, 2, 0.3, hz, true);
      simulate(v, 0, 0, 0.1, hz, true);
      return v;
    });
    const first = ends[0];
    for (const e of ends) {
      expect(e.x).toBeCloseTo(first?.x ?? 0, 5);
      expect(e.z).toBeCloseTo(first?.z ?? 0, 5);
    }
  });

  it('turns faster when slow than when sprinting', () => {
    expect(turnRateForSpeed(0, M)).toBe(M.walkTurnRate);
    expect(turnRateForSpeed(SPRINT, M)).toBe(M.sprintTurnRate);
    const mid = turnRateForSpeed((M.turnSlowSpeed + M.turnFastSpeed) / 2, M);
    expect(mid).toBeLessThan(M.walkTurnRate);
    expect(mid).toBeGreaterThan(M.sprintTurnRate);
  });
});

describe('jump assist', () => {
  const dt = 1 / 60;
  const fresh = (): JumpAssist => new JumpAssist(M.coyoteTime, M.jumpBuffer);

  it('jumps on a grounded press', () => {
    expect(fresh().step(dt, true, true)).toBe(true);
  });

  it('allows a jump shortly after leaving the ground, not after the coyote window', () => {
    const a = fresh();
    a.step(dt, true, false);
    for (let i = 0; i < 5; i++) a.step(dt, false, false);
    expect(a.step(dt, false, true)).toBe(true);
    const b = fresh();
    b.step(dt, true, false);
    for (let i = 0; i < 10; i++) b.step(dt, false, false);
    expect(b.step(dt, false, true)).toBe(false);
  });

  it('remembers a press just before landing, but not an old one', () => {
    const a = fresh();
    a.step(dt, false, false);
    expect(a.step(dt, false, true)).toBe(false);
    for (let i = 0; i < 5; i++) a.step(dt, false, false);
    expect(a.step(dt, true, false)).toBe(true);
    const b = fresh();
    b.step(dt, false, false);
    b.step(dt, false, true);
    for (let i = 0; i < 12; i++) b.step(dt, false, false);
    expect(b.step(dt, true, false)).toBe(false);
  });

  it('has no double jump: a jump consumes both windows', () => {
    const a = fresh();
    a.step(dt, true, false);
    expect(a.step(dt, true, true)).toBe(true);
    expect(a.step(dt, false, true)).toBe(false);
    expect(a.step(dt, false, true)).toBe(false);
  });

  it('does not refill coyote while still reported grounded right after a jump', () => {
    const a = fresh();
    expect(a.step(dt, true, true)).toBe(true);
    expect(a.step(dt, true, true)).toBe(false);
  });

  it('a jump that never leaves the ground (low ceiling) does not lock jumping out', () => {
    const a = fresh();
    expect(a.step(dt, true, true)).toBe(true);
    for (let i = 0; i < 30; i++) a.step(dt, true, false);
    expect(a.step(dt, true, true)).toBe(true);
  });

  it('still jumps from the ground with zero-length coyote and buffer windows', () => {
    const a = new JumpAssist(0, 0);
    expect(a.step(dt, true, true)).toBe(true);
    expect(a.step(dt, false, true)).toBe(false);
    a.step(dt, true, false);
    expect(a.step(dt, true, true)).toBe(true);
  });
});

describe('air braking', () => {
  it('pushing against the jump slows it a little but never reverses it within a jump', () => {
    const v = { x: 6.8, z: 0 };
    for (let i = 0; i < 36; i++) stepFootVelocity(v, -4.2, 0, 1 / 60, false, M);
    expect(v.x).toBeLessThan(6.8 - M.airAccel * 0.5);
    expect(v.x).toBeGreaterThan(0);
  });
});

describe('stair snap easing', () => {
  it('hides a step-up pop, then catches up with the capsule within 0.25 s', () => {
    const dt = 1 / 60;
    let lag = easeStepLag(0, 0.3, dt, M.stepEaseRate, M.stepLagMax);
    // The drawn feet move up only a little on the snap step itself.
    expect(0.3 + lag).toBeLessThan(0.1);
    for (let i = 0; i < 15; i++) lag = easeStepLag(lag, 0, dt, M.stepEaseRate, M.stepLagMax);
    expect(Math.abs(lag)).toBeLessThan(0.01);
  });

  it('never trails a run of stairs by more than the limit', () => {
    let lag = 0;
    for (let i = 0; i < 20; i++) lag = easeStepLag(lag, 0.3, 1 / 60, M.stepEaseRate, M.stepLagMax);
    expect(lag).toBeGreaterThanOrEqual(-M.stepLagMax);
  });
});
