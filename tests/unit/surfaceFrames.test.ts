import { describe, expect, it } from 'vitest';
import { boxAxes } from '../../src/game/world/SurfaceDetail';

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
const cross = (a: readonly number[], b: readonly number[]) => [
  (a[1] ?? 0) * (b[2] ?? 0) - (a[2] ?? 0) * (b[1] ?? 0),
  (a[2] ?? 0) * (b[0] ?? 0) - (a[0] ?? 0) * (b[2] ?? 0),
  (a[0] ?? 0) * (b[1] ?? 0) - (a[1] ?? 0) * (b[0] ?? 0),
];

describe('box projection frames', () => {
  for (const axis of [0, 1, 2] as const) {
    for (const side of [1, -1] as const) {
      it(`axis ${axis} side ${side}: orthonormal, not mirrored, image-up sensible`, () => {
        const { u, v } = boxAxes(axis, side);
        const up = v.map((c) => 0 - c);
        expect(dot(u, u)).toBe(1);
        expect(dot(v, v)).toBe(1);
        expect(dot(u, v)).toBe(0);
        // tangent x bitangent = the face's outward normal: the normal map's bumps point out of the wall, not into it.
        const normal = [0, 0, 0];
        normal[axis] = side;
        expect(cross(u, up).map((c) => c + 0)).toEqual(normal);
        // Image-up is world-up on walls (brick courses level, light from above), north (-z) on the ground.
        expect(up).toEqual(axis === 1 ? [0, 0, -1] : [0, 1, 0]);
      });
    }
  }
});
