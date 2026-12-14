import { describe, expect, it } from 'vitest';
import { FixedStepAccumulator, FrameStats, Loop, TimeScale } from '../../src/engine/core/Loop';

describe('fixed-step accumulator (ADR-008)', () => {
  it('runs the same number of steps at 30, 60 and 120 Hz display rates', () => {
    for (const hz of [30, 60, 120]) {
      const acc = new FixedStepAccumulator(1 / 60, 5);
      let steps = 0;
      for (let i = 0; i < hz * 2; i++) steps += acc.advance(1 / hz).steps;
      expect(Math.abs(steps - 120)).toBeLessThanOrEqual(1);
    }
  });

  it('caps catch-up after a long stall (no spiral of death)', () => {
    const acc = new FixedStepAccumulator(1 / 60, 5);
    expect(acc.advance(2).steps).toBe(5);
    expect(acc.advance(1 / 60).steps).toBeLessThanOrEqual(2);
  });

  it('reports an interpolation alpha in [0, 1)', () => {
    const acc = new FixedStepAccumulator(1 / 60, 5);
    const { alpha } = acc.advance(1 / 144);
    expect(alpha).toBeGreaterThanOrEqual(0);
    expect(alpha).toBeLessThan(1);
  });
});

describe('frame stats', () => {
  it('averages FPS over the window', () => {
    const s = new FrameStats(1);
    for (let i = 0; i < 120; i++) s.push(1 / 60);
    expect(s.fps).toBeCloseTo(60, 0);
  });
});

describe('loop hold (photo mode)', () => {
  it('keeps rendering with a constant alpha but runs no steps while held, and resumes without a burst', () => {
    let steps = 0;
    const alphas: number[] = [];
    const loop = new Loop({ step: () => steps++, render: (a) => alphas.push(a) });
    loop.start();
    loop.frame(0);
    loop.frame(25);
    const before = steps;
    const heldAlpha = alphas[alphas.length - 1];
    loop.hold(true);
    loop.frame(1000);
    loop.frame(2000);
    expect(steps).toBe(before);
    expect(alphas.slice(-2)).toEqual([heldAlpha, heldAlpha]);
    loop.hold(false);
    loop.frame(9000);
    loop.frame(9017);
    expect(steps - before).toBeLessThanOrEqual(1);
  });
});

describe('frame-rate cap', () => {
  it('draws every other frame of a 60 Hz display at a 30 FPS cap, and every frame without a cap', () => {
    let renders = 0;
    const loop = new Loop({ step: () => undefined, render: () => renders++ });
    loop.start();
    loop.minFrameMs = 1000 / 30;
    for (let i = 0; i <= 60; i++) loop.frame(i * (1000 / 60));
    expect(renders).toBe(31);
    renders = 0;
    loop.minFrameMs = 0;
    for (let i = 61; i <= 120; i++) loop.frame(i * (1000 / 60));
    expect(renders).toBe(60);
  });
});

describe('time scale (weapon wheel slow motion)', () => {
  it('eases to the target over the ease time, then holds it', () => {
    const ts = new TimeScale(0.15);
    ts.set(0.2);
    ts.update(0.075);
    expect(ts.value).toBeGreaterThan(0.2);
    expect(ts.value).toBeLessThan(1);
    ts.update(0.075);
    expect(ts.value).toBeCloseTo(0.2, 9);
    ts.update(1);
    expect(ts.value).toBeCloseTo(0.2, 9);
  });

  it('eases back from wherever it is, and reset restores normal speed at once', () => {
    const ts = new TimeScale(0.15);
    ts.set(0.2);
    ts.update(0.05);
    const mid = ts.value;
    ts.set(1);
    ts.update(0.001);
    expect(Math.abs(ts.value - mid)).toBeLessThan(0.01);
    ts.update(0.2);
    expect(ts.value).toBe(1);
    ts.set(0.2);
    ts.update(0.2);
    ts.reset();
    expect(ts.value).toBe(1);
    ts.update(1);
    expect(ts.value).toBe(1);
  });

  it('ignores a broken target or frame time', () => {
    const ts = new TimeScale(0.15);
    ts.set(0);
    ts.set(Number.NaN);
    ts.update(1);
    expect(ts.value).toBe(1);
    ts.set(0.5);
    ts.update(Number.NaN);
    expect(ts.value).toBe(1);
  });

  it('runs the same fixed steps in slow motion, just fewer per real second', () => {
    const run = (scale: number, realSeconds: number): { steps: number; dts: Set<number> } => {
      const dts = new Set<number>();
      let steps = 0;
      const ts = new TimeScale(0.15);
      const loop = new Loop(
        {
          step: (dt) => {
            steps++;
            dts.add(dt);
          },
          render: () => undefined,
        },
        60,
        ts,
      );
      ts.set(scale);
      ts.update(1);
      loop.start();
      for (let i = 0; i <= realSeconds * 60; i++) loop.frame((i * 1000) / 60);
      return { steps, dts };
    };
    const normal = run(1, 2);
    const slow = run(0.2, 2);
    expect(slow.dts).toEqual(normal.dts);
    expect(Math.abs(slow.steps - normal.steps * 0.2)).toBeLessThanOrEqual(1);
  });

  it('hands render the scaled game time and the real frame time', () => {
    const got: Array<[number, number]> = [];
    const ts = new TimeScale(0.15);
    const loop = new Loop({ step: () => undefined, render: (_a, dt, real) => got.push([dt, real]) }, 60, ts);
    ts.set(0.2);
    ts.update(1);
    loop.start();
    loop.frame(0);
    loop.frame(100);
    const last = got[got.length - 1];
    expect(last?.[0]).toBeCloseTo(0.02, 9);
    expect(last?.[1]).toBeCloseTo(0.1, 9);
  });
});
