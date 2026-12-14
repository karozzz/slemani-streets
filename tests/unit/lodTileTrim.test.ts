import { describe, expect, it } from 'vitest';
import { groupByChunk, tilesNearestFirst, unmaskedIndex, wantsCoarse } from '../../src/engine/streaming/LodManager';

describe('LOD tile index trim', () => {
  it('groups triangles by chunk and draws only the chunks whose mask bit is clear', () => {
    // Four triangles over vertices whose chunk is vertex % 3: chunks 2, 0, 1, 0.
    const index = [2, 5, 8, 0, 3, 6, 1, 4, 7, 3, 6, 9];
    const { sorted, starts } = groupByChunk(index, (v) => v % 3, 3);
    expect(Array.from(starts)).toEqual([0, 6, 9, 12]);
    expect(Array.from(sorted)).toEqual([0, 3, 6, 3, 6, 9, 1, 4, 7, 2, 5, 8]);
    const out = new Uint16Array(12);
    expect(unmaskedIndex(sorted, starts, 0b101, out)).toBe(3);
    expect(Array.from(out.subarray(0, 3))).toEqual([1, 4, 7]);
    expect(unmaskedIndex(sorted, starts, 0b010, out)).toBe(9);
    expect(Array.from(out.subarray(0, 9))).toEqual([0, 3, 6, 3, 6, 9, 2, 5, 8]);
  });
});

describe('wantsCoarse', () => {
  it('picks the coarse tile past coarseFrom and swaps back only across the hysteresis band', () => {
    expect(wantsCoarse(null, 1300, 1200)).toBe(true);
    expect(wantsCoarse(null, 1100, 1200)).toBe(false);
    expect(wantsCoarse(true, 1100, 1200)).toBe(true);
    expect(wantsCoarse(true, 1000, 1200)).toBe(false);
    expect(wantsCoarse(false, 1300, 1200)).toBe(false);
    expect(wantsCoarse(false, 1400, 1200)).toBe(true);
    expect(wantsCoarse(null, 1e6, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('tilesNearestFirst', () => {
  it('lists the tiles in range nearest first, skipping the ones not wanted', () => {
    const keys = tilesNearestFirst(150, 150, 1000, 1000, (k) => k !== '1_0').map((t) => t.key);
    expect(keys[0]).toBe('0_0');
    expect(keys).not.toContain('1_0');
    expect(keys.slice(1, 3).sort()).toEqual(['-1_0', '0_-1']);
    const all = tilesNearestFirst(0, 0, 3000, 1000, () => true);
    for (let i = 1; i < all.length; i++) expect(all[i]!.d).toBeGreaterThanOrEqual(all[i - 1]!.d);
  });
});
