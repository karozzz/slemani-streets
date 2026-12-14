import { describe, expect, it } from 'vitest';
import type { CityMap } from '../../src/engine/streaming/MapFormat';
import { carFreeMap } from '../../src/ui/map/carFreeMap';

/** Road A from (0, 0) to (40, 0) has its half-way point (20, 0) inside the square; road B (60..100, 0) only its start. */
const map: CityMap = {
  minX: 0,
  minZ: 0,
  cell: 8,
  width: 1,
  height: 1,
  raster: new Uint8Array(1),
  points: Float32Array.from([0, 0, 40, 0, 60, 0, 100, 0]),
  roads: [
    { pointStart: 0, pointCount: 2, cls: 4, width: 6 },
    { pointStart: 2, pointCount: 2, cls: 4, width: 6 },
  ],
};
const square = [
  [10, -10],
  [65, -10],
  [65, 10],
  [10, 10],
] as const;

describe('car-free landmark areas on the city map', () => {
  it('drops the roads whose half-way point is inside an area and keeps the rest', () => {
    expect(carFreeMap(map, [{ outline: square, margin: 0 }]).roads).toEqual([map.roads[1]]);
  });

  it('returns the same map when no road is inside', () => {
    expect(carFreeMap(map, [{ outline: square.map(([x, z]) => [x + 500, z] as const), margin: 0 }])).toBe(map);
  });
});
