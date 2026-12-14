import { describe, expect, it } from 'vitest';
import { POSTFX, PostFxSchema, type PostFx } from '../../src/content/postfx';
import type { WebGPURenderer } from 'three/webgpu';
import { GRADE_MAX, gradeColor, vignetteFactor } from '../../src/engine/render/ColorGrade';
import { buildProgramsInParallel } from '../../src/engine/render/PostFX';

const NEUTRAL: PostFx['grade'] = {
  contrast: 1,
  saturation: 1,
  shadowTint: [1, 1, 1],
  highlightTint: [1, 1, 1],
  lift: 0,
  vignette: { strength: { high: 0, medium: 0, low: 0 }, radius: 0.5 },
};

describe('gradeColor', () => {
  it('is the identity for a neutral grade', () => {
    for (const rgb of [
      [0, 0, 0],
      [0.18, 0.18, 0.18],
      [0.7, 0.3, 0.05],
      [4, 2, 1],
    ] as const) {
      const out = gradeColor(rgb, NEUTRAL, 0, 0.1, 0.9);
      for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo(rgb[i] ?? 0, 5);
    }
  });

  it('desaturates to grey at saturation 0', () => {
    const out = gradeColor([0.8, 0.3, 0.1], { ...NEUTRAL, saturation: 0 }, 0);
    expect(out[0]).toBeCloseTo(out[1], 6);
    expect(out[1]).toBeCloseTo(out[2], 6);
  });

  it('keeps mid grey fixed under contrast and raises the spread around it', () => {
    const grade = { ...NEUTRAL, contrast: 1.2 };
    expect(gradeColor([0.18, 0.18, 0.18], grade, 0)[0]).toBeCloseTo(0.18, 6);
    expect(gradeColor([0.4, 0.4, 0.4], grade, 0)[0]).toBeGreaterThan(0.4);
    expect(gradeColor([0.05, 0.05, 0.05], grade, 0)[0]).toBeLessThan(0.05);
  });

  it('warms the highlights and cools the shadows', () => {
    const grade = {
      ...NEUTRAL,
      shadowTint: [0.95, 1, 1.05] as [number, number, number],
      highlightTint: [1.05, 1, 0.95] as [number, number, number],
    };
    const dark = gradeColor([0.01, 0.01, 0.01], grade, 0);
    const bright = gradeColor([3, 3, 3], grade, 0);
    expect(dark[2]).toBeGreaterThan(dark[0]);
    expect(bright[0]).toBeGreaterThan(bright[2]);
  });

  it('always returns finite values within [0, GRADE_MAX]', () => {
    const inputs: [number, number, number][] = [
      [-1, 0.5, 2],
      [Number.NaN, Number.POSITIVE_INFINITY, 1e9],
      [0, 0, 0],
      [1e6, 1e6, 1e6],
    ];
    for (const rgb of inputs) {
      for (const strength of [0, 0.6]) {
        const out = gradeColor(rgb, POSTFX.grade, strength, 0, 0);
        for (const x of out) {
          expect(Number.isFinite(x)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(GRADE_MAX);
        }
      }
    }
  });
});

describe('vignetteFactor', () => {
  it('leaves the centre and the inside of the radius untouched', () => {
    expect(vignetteFactor(0.5, 0.5, 0.4, 0.55)).toBe(1);
    expect(vignetteFactor(0.6, 0.5, 0.4, 0.55)).toBe(1);
  });

  it('darkens the corners by the strength and is off at strength 0', () => {
    expect(vignetteFactor(0, 0, 0.4, 0.55)).toBeCloseTo(0.6, 6);
    expect(vignetteFactor(0, 0, 0, 0.55)).toBe(1);
  });
});

describe('POSTFX content', () => {
  it('validates and gives every tier an anti-aliasing mode', () => {
    expect(() => PostFxSchema.parse(POSTFX)).not.toThrow();
    expect(POSTFX.antiAlias.medium.mode).not.toBe('none');
    expect(POSTFX.antiAlias.low.mode).not.toBe('none');
    expect(POSTFX.grade.vignette.strength.low).toBe(0);
  });

  it('rejects an MSAA tier without a sample count', () => {
    const bad = { ...POSTFX, antiAlias: { ...POSTFX.antiAlias, high: { mode: 'msaa' } } };
    expect(PostFxSchema.safeParse(bad).success).toBe(false);
  });
});

describe('buildProgramsInParallel', () => {
  it('builds a new object off-thread and counts it, but rebuilds an object that has a program in place', async () => {
    const data = new Map<object, { pipeline?: unknown }>();
    let finish = (): void => undefined;
    const asked: Array<Promise<void>[] | null> = [];
    const pipelines = {
      get(ro: object): { pipeline?: unknown } {
        if (!data.has(ro)) data.set(ro, {});
        return data.get(ro) ?? {};
      },
      getForRender(ro: object, promises: Promise<void>[] | null = null): unknown {
        asked.push(promises);
        promises?.push(new Promise<void>((resolve) => (finish = resolve)));
        this.get(ro).pipeline = 'program';
        return 'program';
      },
    };
    const builds = buildProgramsInParallel({ _pipelines: pipelines } as unknown as WebGPURenderer);
    const fresh = {};
    pipelines.getForRender(fresh);
    expect(asked[0]).toEqual([expect.any(Promise)]);
    expect(builds).toEqual({ started: 1, building: 1 });
    pipelines.getForRender(fresh);
    expect(asked[1]).toBeNull();
    expect(builds.started).toBe(1);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(builds.building).toBe(0);
  });
});
