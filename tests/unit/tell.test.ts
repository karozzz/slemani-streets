import { describe, expect, it } from 'vitest';
import { ERBIL_CITADEL, ringDistance, sculptTell } from '../../tools/city/lib/tell';

describe('sculptTell', () => {
  const flat = (): number => -12;
  it('raises a plateau inside the crown and a steep slope down to the levelled lower town', () => {
    expect(sculptTell(ERBIL_CITADEL, flat, 20, -180)).toBeGreaterThanOrEqual(ERBIL_CITADEL.top);
    const edge = sculptTell(ERBIL_CITADEL, flat, 0, 5);
    const below = sculptTell(ERBIL_CITADEL, flat, 0, 40);
    expect(edge - below).toBeGreaterThan(20);
    expect(sculptTell(ERBIL_CITADEL, flat, 0, 120)).toBeCloseTo(-12, 0);
  });
  it('leaves the DEM alone far from the tell', () => {
    expect(sculptTell(ERBIL_CITADEL, () => 7, 2000, 2000)).toBe(7);
  });
  it('measures signed distance to the ring', () => {
    expect(ringDistance(ERBIL_CITADEL.ring, 20, -180)).toBeGreaterThan(100);
    expect(ringDistance(ERBIL_CITADEL.ring, 20, 100)).toBeLessThan(-90);
  });
});

describe('tell ramps', () => {
  it('climb gently from the lower town to the Grand Gate', () => {
    const flat = (): number => -12;
    const path = ERBIL_CITADEL.ramps[0]!.path;
    const [x0, z0] = path[0]!;
    const [x1, z1] = path[path.length - 2]!;
    expect(sculptTell(ERBIL_CITADEL, flat, x1, z1)).toBeCloseTo(ERBIL_CITADEL.top, 0);
    expect(sculptTell(ERBIL_CITADEL, flat, x0, z0)).toBeLessThan(-8);
    // halfway along: neither the slope's foot nor its crest
    const mid = sculptTell(ERBIL_CITADEL, flat, 26.2, 23.1);
    expect(mid).toBeGreaterThan(-6);
    expect(mid).toBeLessThan(6);
  });
});
