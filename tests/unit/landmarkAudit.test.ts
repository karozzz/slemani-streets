import { describe, expect, it } from 'vitest';
import { clusterHits, worldToBlender, type Hit } from '../../tools/landmarks/audit';

describe('landmark ground audit', () => {
  it('maps world points back to Blender XYZ for heading 180 and a turned model', () => {
    const place = { x: 100, z: 200, groundY: -10, heading: 180 };
    // Heading 180 is no rotation: Blender X = x - cx, Y = -(z - cz), Z = y - groundY.
    expect(worldToBlender(place, 103, -9, 195).map((v) => +v.toFixed(6))).toEqual([3, 5, 1]);
    // Heading 90 (front east): the model's front (Blender -Y) points to world +x.
    const east = worldToBlender({ ...place, heading: 90 }, 104, -10, 200);
    expect(east[0]).toBeCloseTo(0, 6);
    expect(east[1]).toBeCloseTo(-4, 6);
  });

  it('joins touching cells, keeps far hits apart and cuts long fringes into blocks', () => {
    const hit = (x: number, z: number, off: number): Hit => ({ x, y: 0, z, off });
    const hits = [hit(1, 1, -0.1), hit(6, 1, -0.4), hit(11, 2, -0.2), hit(100, 100, 0.3), hit(26, 1, -0.1)];
    const clusters = clusterHits(hits, 5, 20);
    // 1, 6 and 11 sit in touching 5 m cells; 26 is two cells past 11, so it stands alone.
    expect(clusters.map((c) => c.n).sort()).toEqual([1, 1, 3]);
    const big = clusters.find((c) => c.n === 3);
    expect(big?.worst.off).toBe(-0.4);
    expect(big?.sizeX).toBe(10);
    // A touching chain longer than one block is split at the block line.
    const chain = Array.from({ length: 10 }, (_, i) => hit(i * 4 + 0.5, 0.5, -0.1));
    expect(clusterHits(chain, 5, 20).map((c) => c.n)).toEqual([5, 5]);
  });
});
