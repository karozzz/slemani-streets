import { describe, expect, it } from 'vitest';
import { dodgeProps, type WalkObstacle } from '../../src/engine/nav/dodgeProps';
import type { NavData } from '../../src/engine/nav/NavData';

/** One walk along z = 0 from x = 0 to x = 100 with a point every 50 m. */
function line(): NavData {
  return {
    originX: 0,
    originZ: 0,
    points: Float32Array.from([0, 0, 0, 50, 0, 0, 100, 0, 0]),
    edges: [],
    walks: [{ pointStart: 0, pointCount: 3, density: 40, kind: 1 }],
  };
}

const pole = (x: number, z: number, y0 = -1, y1 = 4): WalkObstacle => ({ x, z, r: 0.15, y0, y1 });

/** Smallest distance from the point (x, z) to any segment of the walk. */
function nearest(nav: NavData, x: number, z: number): number {
  let best = Infinity;
  for (const w of nav.walks) {
    for (let i = 1; i < w.pointCount; i++) {
      const a = (w.pointStart + i - 1) * 3;
      const b = a + 3;
      const ax = nav.points[a] ?? 0;
      const az = nav.points[a + 2] ?? 0;
      const dx = (nav.points[b] ?? 0) - ax;
      const dz = (nav.points[b + 2] ?? 0) - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
  }
  return best;
}

describe('walks bent round street posts', () => {
  it('keeps a long segment off a pole standing on it, and keeps both ends', () => {
    const out = dodgeProps(line(), [pole(30, 0)], 0.35);
    expect(nearest(out, 30, 0)).toBeGreaterThanOrEqual(0.5 - 1e-6);
    const w = out.walks[0];
    expect(out.points[(w?.pointStart ?? 0) * 3]).toBe(0);
    const last = ((w?.pointStart ?? 0) + (w?.pointCount ?? 0) - 1) * 3;
    expect(out.points[last]).toBe(100);
  });

  it('pushes a vertex that sits inside the pad out of it', () => {
    const out = dodgeProps(line(), [pole(50, 0.1)], 0.35);
    expect(nearest(out, 50, 0.1)).toBeGreaterThanOrEqual(0.5 - 1e-6);
  });

  it('hands the same nav back when nothing is in the way (far, or above head height)', () => {
    const nav = line();
    expect(dodgeProps(nav, [pole(30, 3)], 0.35)).toBe(nav);
    expect(dodgeProps(nav, [pole(30, 0, 5, 9)], 0.35)).toBe(nav);
  });
});
