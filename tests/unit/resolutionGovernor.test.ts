import { describe, expect, it } from 'vitest';
import { ResolutionGovernor, SHARP_PHONE_GOVERNOR } from '../../src/engine/render/ResolutionGovernor';

function run(g: ResolutionGovernor, fps: number, seconds: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < fps * seconds; i++) {
    const d = g.push(1 / fps);
    if (d !== 'none') out.push(d);
  }
  return out;
}

/** GPU-bound frames: frame time grows with the pixel count (scale²); `fullFps` is the rate at scale 1. */
function runGpu(g: ResolutionGovernor, fullFps: number, seconds: number): string[] {
  const out: string[] = [];
  let t = 0;
  while (t < seconds) {
    const dt = (g.scale * g.scale) / fullFps;
    t += dt;
    const d = g.push(dt);
    if (d !== 'none') out.push(d);
  }
  return out;
}

describe('resolution governor (dynamic resolution)', () => {
  it('keeps full resolution at 60 fps', () => {
    const g = new ResolutionGovernor();
    expect(run(g, 60, 10)).toEqual([]);
    expect(g.scale).toBe(1);
  });

  it('lowers the scale under 50 fps, never below the minimum, then asks for a lower tier', () => {
    const g = new ResolutionGovernor();
    const d = runGpu(g, 15, 20);
    expect(g.scale).toBeCloseTo(0.6, 5);
    expect(d).toContain('scale');
    expect(d).toContain('tierDown');
  });

  it('recovers resolution slowly once the frame rate is back', () => {
    const g = new ResolutionGovernor();
    runGpu(g, 40, 3);
    const low = g.scale;
    expect(low).toBeLessThan(1);
    run(g, 60, 4);
    expect(g.scale).toBeGreaterThan(low);
    run(g, 60, 30);
    expect(g.scale).toBe(1);
  });

  it('holds the scale inside the 50–57 fps dead band (hysteresis, no thrash)', () => {
    const g = new ResolutionGovernor();
    g.reset(0.8);
    expect(run(g, 54, 20)).toEqual([]);
    expect(g.scale).toBe(0.8);
  });

  it('ignores long stalls (tab switches, hitches)', () => {
    const g = new ResolutionGovernor();
    for (let i = 0; i < 20; i++) expect(g.push(0.5)).toBe('none');
    expect(g.scale).toBe(1);
  });

  it('steps the tier down without blurring the picture when the main thread is the bottleneck', () => {
    const g = new ResolutionGovernor();
    const out: string[] = [];
    // 30 fps with 30 ms of script per 33 ms frame: resolution can't fix it.
    for (let i = 0; i < 30 * 3; i++) {
      const d = g.push(1 / 30, 0.03);
      if (d !== 'none') out.push(d);
    }
    expect(out).toEqual(['tierDown']);
    expect(g.scale).toBe(1);
  });

  it('treats a 30 Hz frame cap as the target instead of blurring the picture or dropping a tier', () => {
    const g = new ResolutionGovernor();
    // The display delivers 30 fps whatever the resolution (battery saver / 30 Hz panel).
    const d = run(g, 30, 20);
    expect(d.filter((x) => x === 'tierDown')).toEqual([]);
    expect(g.scale).toBe(1);
    expect(g.capFps).toBeCloseTo(30, 0);
    // Later, still capped: nothing changes.
    expect(run(g, 30, 10)).toEqual([]);
  });

  it('forgets the cap once frames come faster and governs normally again', () => {
    const g = new ResolutionGovernor();
    run(g, 30, 5);
    expect(g.capFps).toBeGreaterThan(0);
    run(g, 60, 2);
    expect(g.capFps).toBe(0);
    const d = runGpu(g, 15, 20);
    expect(d).toContain('tierDown');
    expect(g.scale).toBeCloseTo(0.6, 5);
  });

  it('still lowers the scale below a cap when the GPU really is the bottleneck', () => {
    const g = new ResolutionGovernor();
    run(g, 30, 5);
    const cap = g.capFps;
    expect(cap).toBeGreaterThan(0);
    runGpu(g, 18, 6);
    expect(g.scale).toBeLessThan(1);
  });

  it('does not take a slow rate that resolution cannot fix for a display cap (it still steps the tier down)', () => {
    const g = new ResolutionGovernor();
    // 40 fps whatever the resolution (geometry- or shadow-bound GPU): not a cap, so it must not become the target.
    const d = run(g, 40, 10);
    expect(g.capFps).toBe(0);
    expect(d).toContain('tierDown');
  });

  it('does not oscillate the scale below a known cap when resolution does not help', () => {
    const g = new ResolutionGovernor();
    run(g, 30, 5);
    expect(g.capFps).toBeGreaterThan(0);
    // 22 fps whatever the resolution: the scale only goes down on the way to a lower tier, never back up.
    const d: string[] = [];
    const scales: number[] = [];
    for (let i = 0; i < 22 * 10; i++) {
      const x = g.push(1 / 22);
      if (x !== 'none') d.push(x);
      if (x === 'scale') scales.push(g.scale);
    }
    expect(d).toContain('tierDown');
    expect(scales.length).toBeGreaterThan(0);
    for (let i = 1; i < scales.length; i++) expect(scales[i]).toBeLessThan(scales[i - 1] ?? 1);
  });
});

describe('sharp phone graphics', () => {
  it('keeps full resolution at a steady 30 FPS and floors at 75 % when the phone struggles', () => {
    const g = new ResolutionGovernor(SHARP_PHONE_GOVERNOR);
    expect(run(g, 30, 10)).toEqual([]);
    expect(g.scale).toBe(1);
    run(g, 18, 20);
    expect(g.scale).toBeGreaterThanOrEqual(0.75);
    expect(g.scale).toBeLessThan(1);
  });
});
