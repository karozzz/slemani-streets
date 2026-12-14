import { describe, expect, it } from 'vitest';
import {
  FACADE_STYLES,
  FacadeFrameSchema,
  FacadeStyleSchema,
  frameSlot,
  styleRuns,
  type FacadeStyle,
  type StyleRun,
} from '../../src/content/facades';

type Rgb = readonly [number, number, number];

const lum = (c: Rgb): number => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
const dist = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const style = (id: string): FacadeStyle => FACADE_STYLES.find((s) => s.id === id) as FacadeStyle;
/** Evaluates a styleRuns plan like the shader's select chain does. */
const runChain = <T>(runs: readonly StyleRun<T>[], style: number): T => {
  let value = (runs[0] as StyleRun<T>).value;
  for (const run of runs.slice(1)) if (style < run.below) value = run.value;
  return value;
};
const isCladStyle = (s: FacadeStyle): boolean => s.curtainWall || s.surfaces.panel >= 0.5;

describe('facade frame language', () => {
  it('gives every style a frame block with one to three window and railing colours', () => {
    expect(FACADE_STYLES.length).toBeGreaterThanOrEqual(11);
    for (const s of FACADE_STYLES) {
      expect(() => FacadeFrameSchema.parse(s.frame)).not.toThrow();
      expect(s.frame.windowFrames.length).toBeGreaterThanOrEqual(1);
      expect(s.frame.windowFrames.length).toBeLessThanOrEqual(3);
      expect(s.frame.railings.length).toBeGreaterThanOrEqual(1);
      expect(s.frame.railings.length).toBeLessThanOrEqual(3);
    }
  });

  it('keeps frame colours distinct from the style glass and from pure black or white', () => {
    for (const s of FACADE_STYLES) {
      if (s.id === 'plain_prop') continue;
      for (const c of s.frame.windowFrames) {
        expect(dist(c, s.glass)).toBeGreaterThan(0.08);
        expect(lum(c)).toBeLessThan(0.95);
      }
    }
  });

  it('keeps window frames of punched styles in the aluminium / wood range', () => {
    for (const s of FACADE_STYLES) {
      if (isCladStyle(s) || s.id === 'plain_prop') continue;
      for (const c of s.frame.windowFrames) {
        expect(lum(c)).toBeGreaterThan(0.1);
        expect(Math.max(...c) - Math.min(...c)).toBeLessThan(0.25);
      }
    }
  });

  it('gives curtain-wall and panel styles slim metal frames and no stone surrounds', () => {
    const clad = FACADE_STYLES.filter(isCladStyle);
    expect(clad.map((s) => s.id)).toEqual(expect.arrayContaining(['glass_tower']));
    for (const s of clad) {
      expect(s.frame.surround.stoneShare).toBe(0);
      for (const c of s.frame.windowFrames) {
        expect(Math.max(...c) - Math.min(...c)).toBeLessThan(0.12);
      }
    }
    for (const s of FACADE_STYLES.filter((x) => x.curtainWall)) {
      expect(s.frame.surround.width).toBe(0);
      expect(s.frame.surround.head).toBe(0);
    }
  });

  it('gives the punched residential and commercial styles real surrounds, deeper at the head', () => {
    for (const id of ['residential_render', 'stone_commercial', 'old_core_shops']) {
      const f = style(id).frame;
      expect(f.surround.width).toBeGreaterThanOrEqual(0.12);
      expect(f.surround.width).toBeLessThanOrEqual(0.2);
      expect(f.surround.head).toBeGreaterThan(f.surround.width);
      expect(f.surround.reveal).toBeGreaterThanOrEqual(0.05);
      expect(f.surround.reveal).toBeLessThanOrEqual(0.08);
      expect(f.shopFrame.pier).toBe('surround');
    }
  });

  it('keeps stone surround colours warm and light, like Malkandi limestone', () => {
    for (const s of FACADE_STYLES) {
      if (s.frame.surround.width === 0) continue;
      const [r, g, b] = s.frame.surround.stoneColor;
      expect(r).toBeGreaterThanOrEqual(g);
      expect(g).toBeGreaterThanOrEqual(b);
      expect(lum(s.frame.surround.stoneColor)).toBeGreaterThan(0.6);
    }
  });

  it('keeps every relief and shadow below the facade bump slope budget', () => {
    for (const s of FACADE_STYLES) {
      expect(s.frame.surround.relief).toBeLessThanOrEqual(0.08);
      expect(s.frame.surround.sillDepth).toBeLessThanOrEqual(0.15);
      expect(s.frame.cornice.relief).toBeLessThanOrEqual(0.15);
      expect(s.frame.cornice.height === 0 || s.frame.cornice.relief > 0).toBe(true);
    }
  });

  it('keeps frames inside the bay so neighbouring surrounds never touch', () => {
    for (const s of FACADE_STYLES) {
      const f = s.frame.surround;
      if (f.width === 0) continue;
      const smallestBay = 0.9 * s.bayWidth;
      const halfWindow = 0.5 * s.windowW * smallestBay;
      expect(halfWindow + f.reveal + f.width + 0.04).toBeLessThan(0.5 * smallestBay);
    }
  });

  it('keeps the surround head inside the storey', () => {
    for (const s of FACADE_STYLES) {
      if (s.frame.surround.width === 0) continue;
      const top = 0.55 * s.floorHeight + 0.5 * s.windowH * s.floorHeight;
      expect(top + s.frame.surround.reveal + s.frame.surround.head).toBeLessThan(s.floorHeight);
    }
  });

  it('spreads fewer than three palette entries over the three hash slots', () => {
    expect([0, 1, 2].map((i) => frameSlot(['a'], i))).toEqual(['a', 'a', 'a']);
    expect([0, 1, 2].map((i) => frameSlot(['a', 'b'], i))).toEqual(['a', 'a', 'b']);
    expect([0, 1, 2].map((i) => frameSlot(['a', 'b', 'c'], i))).toEqual(['a', 'b', 'c']);
  });

  it('plans per-style select chains that return every style value with one select per change', () => {
    const same = (a: number, b: number): boolean => a === b;
    const cases: number[][] = [[4], [1, 1, 1], [1, 2, 3], [1, 1, 2, 2, 1], [0, 5, 5, 5, 0, 0], [7, 7, 7, 8]];
    for (const values of cases) {
      const runs = styleRuns(values, same);
      values.forEach((v, i) => expect(runChain(runs, i)).toBe(v));
      const changes = values.slice(1).filter((v, i) => v !== values[i]).length;
      expect(runs.length).toBe(changes + 1);
    }
    expect(styleRuns([1, 1, 1], same)).toHaveLength(1);
    expect(() => styleRuns([], same)).toThrow();
    for (const s of FACADE_STYLES) {
      const runs = styleRuns(
        FACADE_STYLES.map((x) => x.frame.surround.width),
        same,
      );
      expect(runChain(runs, FACADE_STYLES.indexOf(s))).toBe(s.frame.surround.width);
    }
  });

  it('rejects surrounds that leave the bay or the storey', () => {
    const base = style('stone_commercial');
    const ok = (patch: Partial<FacadeStyle>, surround: object = {}): boolean =>
      FacadeStyleSchema.safeParse({
        ...base,
        ...patch,
        frame: { ...base.frame, surround: { ...base.frame.surround, ...surround } },
      }).success;
    expect(ok({})).toBe(true);
    expect(ok({ windowW: 0.85 })).toBe(false);
    expect(ok({}, { width: 0.3, reveal: 0.1 })).toBe(true);
    expect(ok({ bayWidth: 1.2 })).toBe(false);
    expect(ok({}, { head: 0.4 })).toBe(true);
    expect(ok({ windowH: 0.66 }, { head: 0.4 })).toBe(false);
    expect(ok({ windowH: 0.9 })).toBe(false);
    expect(ok({ windowW: 0.85 }, { width: 0 })).toBe(true);
  });

  it('rejects bad frame values', () => {
    const base = style('residential_render');
    const bad = (patch: object): unknown =>
      FacadeStyleSchema.safeParse({ ...base, frame: { ...base.frame, ...patch } }).success;
    expect(bad({})).toBe(true);
    expect(bad({ windowFrames: [] })).toBe(false);
    expect(bad({ windowFrames: [base.glass, base.glass, base.glass, base.glass] })).toBe(false);
    expect(bad({ windowFrames: [[1.2, 0, 0]] })).toBe(false);
    expect(bad({ surround: { ...base.frame.surround, width: 0.8 } })).toBe(false);
    expect(bad({ surround: { ...base.frame.surround, stoneShare: 1.5 } })).toBe(false);
    expect(bad({ surround: { ...base.frame.surround, reveal: 0 } })).toBe(false);
    expect(bad({ cornice: { ...base.frame.cornice, shadow: 2 } })).toBe(false);
    expect(bad({ shopFrame: { ...base.frame.shopFrame, pier: 'glass' } })).toBe(false);
    expect(FacadeStyleSchema.safeParse({ ...base, frame: undefined }).success).toBe(false);
  });
});
