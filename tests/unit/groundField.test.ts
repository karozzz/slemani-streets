import { describe, expect, it } from 'vitest';
import { groundChannels } from '../../src/game/world/GroundField';

describe('ground field channels', () => {
  it('gives a wall cell the floor beside it and marks the floor next to the wall', () => {
    // 5 x 5 floor at 0 with a 4 m wall along column 2.
    const n = 5;
    const h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) h[j * n + 2] = 4;
    const ch = groundChannels(h, n, 1, 3);
    const at = (i: number, j: number, c: 0 | 1) => ch[(j * n + i) * 2 + c];
    expect(at(2, 2, 0)).toBe(0); // the wall's floor level is the alley beside it
    expect(at(1, 2, 1)).toBe(1); // floor beside the wall: a full wall is near
    expect(at(0, 2, 1)).toBe(0); // two cells away (reach 1): open floor
    expect(at(2, 2, 1)).toBe(0); // the wall top has nothing above it
  });
});
