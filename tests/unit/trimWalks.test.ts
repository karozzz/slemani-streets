import { describe, expect, it } from 'vitest';
import type { NavData } from '../../src/engine/nav/NavData';
import { TriIndex } from '../../src/engine/nav/triIndex';
import { trimWalks } from '../../src/engine/nav/trimWalks';

/** One straight walk along z = 0 from x = 0 to x = 100, a point every 50 m (long segments: the clip must not drop them). */
function line(): NavData {
  return {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([0, 0, 0, 50, 0, 0, 100, 0, 0]),
    edges: [],
    walks: [{ pointStart: 0, pointCount: 3, density: 40, kind: 0 }],
  };
}

/** A building over x 30..40 (two triangles), 8 m up. */
function house(): TriIndex {
  const t = new TriIndex();
  t.add(30, -5, 40, -5, 40, 5, 8, 8, 8);
  t.add(30, -5, 40, 5, 30, 5, 8, 8, 8);
  return t;
}

const pieces = (nav: NavData): number[][] =>
  nav.walks.map((w) => {
    const xs: number[] = [];
    for (let i = 0; i < w.pointCount; i++) xs.push(Math.round(nav.points[(w.pointStart + i) * 3] ?? 0));
    return xs;
  });

describe('walks trimmed against solids', () => {
  it('clips a long segment at a building and keeps both sides, original vertices included', () => {
    const roof = house();
    const out = trimWalks(line(), (x, _y, z) => roof.covers(x, z), 1);
    const [west, east] = pieces(out);
    expect(west?.[0]).toBe(0);
    expect(west?.[west.length - 1]).toBe(29);
    expect(east?.[0]).toBe(41);
    expect(east?.[east.length - 1]).toBe(100);
    expect(east).toContain(50);
    expect(out.walks[0]?.density).toBe(40);
  });

  it('returns the same nav when nothing is blocked, and drops stubs under two metres', () => {
    const nav = line();
    expect(trimWalks(nav, () => false, 1)).toBe(nav);
    // Blocked everywhere except x 10..11: a 1 m stub goes.
    const out = trimWalks(nav, (x) => x < 10 || x > 11, 1);
    expect(out.walks).toEqual([]);
  });
});

describe('TriIndex', () => {
  it('grows a triangle by its pad', () => {
    const t = new TriIndex(8, 0.3);
    t.add(0, 0, 10, 0, 0, 10, 5, 5, 5);
    expect(t.covers(5, -0.2)).toBe(true);
    expect(t.covers(5, -0.4)).toBe(false);
  });

  it('asks the surface height at the point: a slope under the walker is not in the way, a bench top is', () => {
    const t = new TriIndex();
    // Ramp from y 0 (x 0) to y 10 (x 10); a bench top 0.5 m up at x 20..22.
    t.add(0, -5, 10, -5, 10, 5, 0, 10, 10);
    t.add(0, -5, 10, 5, 0, 5, 0, 10, 0);
    t.add(20, -5, 22, -5, 22, 5, 0.5, 0.5, 0.5);
    t.add(20, -5, 22, 5, 20, 5, 0.5, 0.5, 0.5);
    expect(t.covers(5, 0, 5.35, 6.8)).toBe(false); // walker standing on the ramp at y 5
    expect(t.covers(21, 0, 0.35, 1.8)).toBe(true);
    expect(t.covers(21, 0, 0.6, 2)).toBe(false);
  });
});
