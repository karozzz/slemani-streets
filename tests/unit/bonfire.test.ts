import { describe, expect, it } from 'vitest';
import { BONFIRE, BonfireSchema } from '../../src/content/bonfire';
import { emberCount, ringPlacements, tonguePlacements } from '../../src/game/world/bonfireLayout';

describe('bonfire layout', () => {
  it('spreads items evenly on a ring', () => {
    const ring = ringPlacements(8, 2, 0, 1);
    expect(ring).toHaveLength(8);
    for (const p of ring) expect(Math.hypot(p.x, p.z)).toBeCloseTo(2);
    expect(ring[0]?.x).toBeCloseTo(2);
    expect(ring[4]?.x).toBeCloseTo(-2);
  });

  it('is deterministic', () => {
    expect(ringPlacements(5, 1, 0.3, 9)).toEqual(ringPlacements(5, 1, 0.3, 9));
  });

  it('puts a single-tongue layer in the centre and the others on a ring', () => {
    const layers = BONFIRE.flames.layers;
    const core = layers.find((l) => l.count === 1);
    expect(core).toBeDefined();
    if (core) expect(tonguePlacements(core, 0)).toEqual([{ x: 0, z: 0, r: expect.any(Number) }]);
    const outer = layers[0];
    if (outer) for (const p of tonguePlacements(outer, 0)) expect(Math.hypot(p.x, p.z)).toBeCloseTo(outer.spread);
  });

  it('draws fewer embers on weaker tiers', () => {
    expect(emberCount(BONFIRE, 'high')).toBeGreaterThan(emberCount(BONFIRE, 'medium'));
    expect(emberCount(BONFIRE, 'medium')).toBeGreaterThan(emberCount(BONFIRE, 'low'));
  });

  it('keeps the flames inside the stone ring', () => {
    for (const l of BONFIRE.flames.layers) expect(l.spread + l.radius).toBeLessThan(BONFIRE.stones.ringRadius + 0.1);
  });

  it('validates its content', () => {
    expect(BonfireSchema.safeParse({ ...BONFIRE, stones: { ...BONFIRE.stones, color: 'red' } }).success).toBe(false);
  });
});
