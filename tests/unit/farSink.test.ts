import { describe, expect, it } from 'vitest';
import { farSinkHeight } from '../../src/game/world/City';

describe('farSinkHeight', () => {
  it('keeps the far mesh under the street at the foot of a steep tell', () => {
    // A far vertex on the Citadel mound (+15 m) next to street-level samples (-14 m): the coarse slope between them
    // must stay below the street, not 10 m under the mound's own height.
    expect(farSinkHeight(15, -14, 0)).toBeLessThanOrEqual(-14 - 2);
    // Flat ground keeps the old 10 m sink; far outside the bounds the far mesh is the real ground.
    expect(farSinkHeight(5, 5, 0)).toBe(-5);
    expect(farSinkHeight(15, -14, 400)).toBe(15);
    expect(farSinkHeight(15, -14, 1000)).toBe(15);
  });
});
