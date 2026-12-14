import { describe, expect, it } from 'vitest';
import { MapClass, decodeMap, encodeMap, hillshade, simplifyPolyline } from '../../src/engine/streaming/MapFormat';
import { RoadIndex } from '../../src/ui/map/RoadIndex';
import {
  clampToCircle,
  distanceStep,
  fitZoom,
  minimapRadius,
  panBy,
  screenToWorld,
  worldToScreen,
  zoomAt,
  type MapView,
} from '../../src/ui/map/mapView';

const map = {
  minX: -1000,
  minZ: -500,
  cell: 8,
  width: 3,
  height: 2,
  raster: Uint8Array.from([0, 1 | (10 << 4), 2, MapClass.building, MapClass.outside, 3]),
  roads: [
    { pointStart: 0, pointCount: 3, cls: 1, width: 12.5, oneway: 1 as const },
    { pointStart: 3, pointCount: 2, cls: 7, width: 4, oneway: -1 as const },
  ],
  points: Float32Array.from([-900, -400, -600, -400, -600, 100, 2000, 2000, 2400, 2100]),
};

describe('city map file', () => {
  it('round-trips raster, roads and half-metre points', () => {
    const back = decodeMap(encodeMap(map).buffer as ArrayBuffer);
    expect(back.width).toBe(3);
    expect(back.height).toBe(2);
    expect(Array.from(back.raster)).toEqual(Array.from(map.raster));
    expect(back.roads).toEqual(map.roads);
    for (let i = 0; i < map.points.length; i++) expect(back.points[i]).toBeCloseTo(map.points[i] ?? 0, 0);
  });

  it.each([
    [1, 8],
    [2, 9],
  ])('still reads v%i files (%i-byte roads) as unnamed, v1 as two-way', (version, stride) => {
    const v3 = encodeMap(map);
    const roadsAt = 40 + map.raster.length;
    const old = new Uint8Array(v3.length - map.roads.length * (11 - stride));
    old.set(v3.subarray(0, roadsAt));
    map.roads.forEach((_, i) =>
      old.set(v3.subarray(roadsAt + i * 11, roadsAt + i * 11 + stride), roadsAt + i * stride),
    );
    old.set(v3.subarray(roadsAt + map.roads.length * 11), roadsAt + map.roads.length * stride);
    new DataView(old.buffer).setUint32(4, version, true);
    const back = decodeMap(old.buffer);
    expect(back.roads.map((r) => [r.cls, r.oneway, r.name])).toEqual([
      [1, version === 1 ? 0 : 1, undefined],
      [7, version === 1 ? 0 : -1, undefined],
    ]);
    expect(back.names).toEqual([]);
    expect(back.points[8]).toBeCloseTo(2400, 0);
  });

  it('simplifies straight runs and keeps corners', () => {
    const line = [0, 0, 10, 0.1, 20, 0, 20, 10, 20, 20];
    expect(simplifyPolyline(line, 0.5)).toEqual([0, 0, 20, 0, 20, 20]);
  });

  it('shades flat ground at 10 and lights north-west slopes brighter', () => {
    const flat = hillshade(new Float32Array(9), 3, 3, 8);
    expect(Array.from(flat)).toEqual(new Array(9).fill(10));
    // Ground rising to the south-east faces north-west (towards the light).
    const h = Float32Array.from([0, 4, 8, 4, 8, 12, 8, 12, 16]);
    expect(hillshade(h, 3, 3, 8)[4]).toBeGreaterThan(10);
  });
});

describe('road index', () => {
  it('finds roads touching a rectangle, each once, in draw order', () => {
    const idx = new RoadIndex(map, 250);
    expect(idx.roadsIn(-950, -450, -850, -350)).toEqual([0]);
    expect(idx.roadsIn(-1000, -500, 3000, 3000)).toEqual([0, 1]);
    expect(idx.roadsIn(500, 500, 600, 600)).toEqual([]);
  });
});

describe('map view', () => {
  const v: MapView = { cx: 100, cz: 200, zoom: 0.5, rotation: 0.7, width: 400, height: 300 };

  it('maps world ↔ screen consistently with rotation', () => {
    const s = worldToScreen(v, 140, 160);
    const w = screenToWorld(v, s.sx, s.sy);
    expect(w.x).toBeCloseTo(140, 6);
    expect(w.z).toBeCloseTo(160, 6);
    expect(worldToScreen(v, 100, 200)).toEqual({ sx: 200, sy: 150 });
  });

  it('puts the view direction up on the minimap (rotation = yaw)', () => {
    const yaw = 0.9;
    // Facing yaw means looking along (−sin yaw, −cos yaw) in x/z.
    const rv: MapView = { ...v, rotation: yaw };
    const ahead = worldToScreen(rv, v.cx - Math.sin(yaw) * 10, v.cz - Math.cos(yaw) * 10);
    expect(ahead.sx).toBeCloseTo(200, 6);
    expect(ahead.sy).toBeLessThan(150);
  });

  it('zooms around the cursor and pans with the drag', () => {
    const before = screenToWorld(v, 50, 60);
    const z = zoomAt(v, 50, 60, 2, 0.01, 4);
    expect(z.zoom).toBe(1);
    const after = screenToWorld(z, 50, 60);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.z).toBeCloseTo(before.z, 6);
    const flat: MapView = { ...v, rotation: 0 };
    const p = panBy(flat, 20, -10);
    expect(p.cx).toBeCloseTo(flat.cx - 40, 6);
    expect(p.cz).toBeCloseTo(flat.cz + 20, 6);
  });

  it('fits the city, zooms the radar out with speed and pins blips to the rim', () => {
    expect(fitZoom({ minX: 0, minZ: 0, maxX: 1000, maxZ: 500 }, 500, 500)).toBeCloseTo(0.475, 6);
    expect(minimapRadius(0, 130, 300, 30)).toBe(130);
    expect(minimapRadius(60, 130, 300, 30)).toBe(300);
    expect(minimapRadius(15, 130, 300, 30)).toBeCloseTo(215, 6);
    const c = clampToCircle(300, 100, 100, 100, 50);
    expect(c).toEqual({ sx: 150, sy: 100, inside: false });
  });
});

describe('distance label steps', () => {
  it('rounds to 10 m below 1 km and switches to km before showing "1000 m"', () => {
    expect(distanceStep(4)).toBe(0);
    expect(distanceStep(994)).toBe(99);
    expect(distanceStep(996)).toBe(distanceStep(1000));
    expect(distanceStep(1049)).toBe(110);
    expect(distanceStep(1051)).toBe(111);
  });
});
