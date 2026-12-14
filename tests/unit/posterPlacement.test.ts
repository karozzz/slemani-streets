import { describe, expect, it } from 'vitest';
import { STREET_DRESSING } from '../../src/content/streetDressing';
import { buildingWallSpots, pickPosters, type DressEdge, type Poster } from '../../src/game/world/dressingPlacement';

const spot = (x: number): Poster => ({ x, y: 1, z: 0, nx: 0, nz: 1 });
const always = { ...STREET_DRESSING.poster, chunkChance: 1 };

/** A road along x at z = 12. */
const road: DressEdge = {
  id: 1,
  a: 1,
  b: 2,
  points: Float32Array.from([-50, 0, 12, 50, 0, 12]),
  lanes: 2,
  width: 8,
  cls: 3,
};

/** One triangle of a 10 m wide, 12 m tall wall in the plane z = 0. */
const wall = Float32Array.from([-5, 0, 0, 5, 0, 0, 5, 12, 0]);

describe('wall banners', () => {
  it('never lands near a mosque, shrine or memorial zone', () => {
    const zone = { x: 0, z: 0, r: 70 };
    for (let i = 0; i < 50; i++) {
      const p = pickPosters(`${i}_0`, [spot(10), spot(100), spot(400)], [zone], always);
      expect(p.map((s) => s.x)).toEqual([400]);
    }
  });

  it('spreads up to perChunk banners, deterministically, at least `spacing` apart', () => {
    const spots = Array.from({ length: 40 }, (_, i) => spot(i * 20));
    const a = pickPosters('3_4', spots, [], always);
    expect(a).toEqual(pickPosters('3_4', spots, [], always));
    expect(a.length).toBe(STREET_DRESSING.poster.perChunk);
    for (const p of a)
      for (const q of a)
        if (p !== q) expect(Math.abs(p.x - q.x)).toBeGreaterThanOrEqual(STREET_DRESSING.poster.spacing);
  });

  it('hangs only on tall walls that face a nearby street', () => {
    const cfg = STREET_DRESSING.poster;
    const [facing] = buildingWallSpots(wall, Float32Array.from([0, 1]), [road], cfg);
    expect(facing?.nz).toBe(1);
    expect(facing?.y).toBeCloseTo(cfg.bottom + cfg.height / 2);
    expect(buildingWallSpots(wall, Float32Array.from([0, -1]), [road], cfg)).toEqual([]);
    const low = Float32Array.from([-5, 0, 0, 5, 0, 0, 5, 4, 0]);
    expect(buildingWallSpots(low, Float32Array.from([0, 1]), [road], cfg)).toEqual([]);
  });
});
