import { describe, expect, it } from 'vitest';
import {
  flingStart,
  flingStep,
  followOrigin,
  padSteer,
  routeTouch,
  stickOutput,
  TOUCH_TUNING,
} from '../../src/engine/input/touchMath';

const S = TOUCH_TUNING.stick;
const R = S.radiusPx;

describe('touch move stick', () => {
  it('ignores a thumb resting inside the dead zone', () => {
    expect(stickOutput(R * S.deadZone * 0.9, 0, S)).toEqual({ forward: 0, right: 0, walk: false, sprint: false });
  });

  it('walks on a small push, jogs on a full one, sprints past the rim', () => {
    const small = stickOutput(0, -R * (S.walkUntil - 0.05), S);
    expect(small).toMatchObject({ walk: true, sprint: false });
    expect(small.forward).toBeCloseTo(1);
    expect(stickOutput(0, -R, S)).toMatchObject({ walk: false, sprint: false });
    expect(stickOutput(0, -R * S.sprintAt, S)).toMatchObject({ walk: false, sprint: true });
  });

  it('gives a unit direction on diagonals (no faster corner)', () => {
    const d = stickOutput(R, R, S);
    expect(Math.hypot(d.forward, d.right)).toBeCloseTo(1);
    expect(d.forward).toBeLessThan(0);
    expect(d.right).toBeGreaterThan(0);
  });

  it('drags the landing point behind a thumb that runs off, keeping the direction', () => {
    const o = followOrigin(0, 0, R * 5, 0, S);
    expect(o.y0).toBe(0);
    expect(R * 5 - o.x0).toBeCloseTo(S.followAt * R);
    expect(followOrigin(10, 20, 15, 25, S)).toEqual({ x0: 10, y0: 20 });
  });
});

describe('touch gesture routing', () => {
  it('sends the left half to move and the right to look, swapped when left-handed', () => {
    expect(routeTouch(100, 800, false, false, false)).toBe('move');
    expect(routeTouch(700, 800, false, false, false)).toBe('look');
    expect(routeTouch(100, 800, true, false, false)).toBe('look');
  });

  it('never gives a busy half to a second finger', () => {
    expect(routeTouch(100, 800, false, true, false)).toBeNull();
    expect(routeTouch(700, 800, false, false, true)).toBeNull();
  });
});

describe('touch steer pad', () => {
  const T = TOUCH_TUNING.steer;
  it('is straight around the centre and full lock before the edges', () => {
    expect(padSteer(0.5, T)).toBe(0);
    expect(padSteer(0.5 + T.deadZone / (2 * T.gain) - 0.001, T)).toBe(0);
    expect(padSteer(1, T)).toBe(1);
    expect(padSteer(0, T)).toBe(-1);
    expect(padSteer(0.9, T)).toBe(1);
  });
});

describe('touch look fling', () => {
  const L = TOUCH_TUNING.look;
  it('does not coast after a slow drag, and caps a hard swipe', () => {
    expect(flingStart(L.flingMinPxPerS * 0.5, 0, L)).toEqual({ vx: 0, vy: 0 });
    const f = flingStart(L.flingMaxPxPerS * 4, 0, L);
    expect(f.vx).toBeCloseTo(L.flingMaxPxPerS);
  });

  it('coasts the same distance whatever the frame rate, and slows down', () => {
    const one = flingStep(1000, 0.1, L.flingDecay);
    let v = 1000;
    let travel = 0;
    for (let i = 0; i < 10; i++) {
      const s = flingStep(v, 0.01, L.flingDecay);
      travel += s.travel;
      v = s.v;
    }
    expect(travel).toBeCloseTo(one.travel);
    expect(one.v).toBeLessThan(1000);
    expect(flingStep(1000, 10, L.flingDecay).travel).toBeCloseTo(1000 / L.flingDecay);
  });
});
