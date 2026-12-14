import { describe, expect, it } from 'vitest';
import {
  buildingHeight,
  buildingStoreys,
  parseNames,
  PARAPET_M,
  roadWidth,
  type Building,
} from '../../tools/city/04-normalize';
import { MeshBuilder } from '../../tools/city/lib/mesh';
import { extrude, insetRings, PARAPET_THICKNESS } from '../../tools/city/lib/shapes';
import { decodeWkb } from '../../tools/city/lib/wkb';
import { densify, pointInRings } from '../../tools/city/lib/geom';
import { LANDMARKS } from '../../src/content/landmarks';

function wkbLine(points: Array<[number, number]>): Uint8Array {
  const buf = new DataView(new ArrayBuffer(1 + 4 + 4 + points.length * 16));
  buf.setUint8(0, 1);
  buf.setUint32(1, 2, true);
  buf.setUint32(5, points.length, true);
  points.forEach(([x, y], i) => {
    buf.setFloat64(9 + i * 16, x, true);
    buf.setFloat64(17 + i * 16, y, true);
  });
  return new Uint8Array(buf.buffer);
}

describe('city pipeline helpers', () => {
  it('decodes little-endian WKB linestrings', () => {
    const g = decodeWkb(
      wkbLine([
        [45.44, 35.55],
        [45.45, 35.56],
      ]),
    );
    expect(g).toEqual({
      type: 'LineString',
      coordinates: [
        [45.44, 35.55],
        [45.45, 35.56],
      ],
    });
  });

  it('reads Overture names incl. Sorani (ckb) from map entries', () => {
    const n = parseNames({
      primary: 'شەقامی سالم',
      common: [
        { key: 'en', value: 'Salim Street' },
        { key: 'ckb', value: 'شەقامی سالم' },
      ],
    });
    expect(n.ckb).toBe('شەقامی سالم');
    expect(n.en).toBe('Salim Street');
    expect(n.all).toContain('Salim Street');
  });

  it('uses the road width table, named overrides and explicit widths', () => {
    const none = parseNames(null);
    expect(roadWidth('primary', null, none, null)).toBe(14);
    expect(roadWidth('residential', null, none, null)).toBe(6.5);
    expect(roadWidth('footway', 'sidewalk', none, null)).toBe(2);
    expect(roadWidth('secondary', null, parseNames({ primary: 'Salim Street' }), null)).toBe(16);
    expect(roadWidth('secondary', null, none, [{ value: 9.5 }])).toBe(9.5);
  });

  it('densifies polylines and tests points against polygons with holes', () => {
    const d = densify(
      [
        [0, 0],
        [10, 0],
      ],
      4,
    );
    expect(d.length).toBe(4);
    const outer: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ];
    const hole: Array<[number, number]> = [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
      [4, 4],
    ];
    expect(pointInRings(2, 2, [outer, hole])).toBe(true);
    expect(pointInRings(5, 5, [outer, hole])).toBe(false);
    expect(pointInRings(12, 5, [outer, hole])).toBe(false);
  });

  it('keeps sacred and memorial landmarks as no-weapon zones (handoff §11)', () => {
    for (const id of ['great_mosque', 'amna_suraka']) {
      expect(LANDMARKS.find((l) => l.id === id)?.zones).toContain('noWeapons');
    }
    expect(LANDMARKS.find((l) => l.id === 'amna_suraka')?.zones).toContain('memorial');
  });

  it('guesses untagged storeys from footprint size and the old core, and keeps a floors tag', () => {
    const b: Building = {
      id: 'w1',
      rings: [],
      height: null,
      floors: null,
      names: parseNames(null),
      source: 'osm',
      cls: null,
    };
    const range = (area: number, core: boolean): [number, number, number] => {
      const s = Array.from({ length: 100 }, (_, seed) => buildingStoreys(b, seed, area, core));
      return [Math.min(...s), Math.max(...s), s.reduce((a, c) => a + c, 0) / s.length];
    };
    expect(range(30, false).slice(0, 2)).toEqual([1, 2]);
    expect(range(200, true).slice(0, 2)).toEqual([2, 4]);
    expect(range(800, false)[0]).toBeGreaterThanOrEqual(2);
    expect(range(800, false)[2]).toBeGreaterThan(range(80, false)[2]);
    expect(buildingStoreys({ ...b, floors: 7 }, 3, 30, false)).toBe(7);
  });

  it('sinks the roof deck behind a thick parapet with a coping cap and inward-facing inner walls', () => {
    const m = new MeshBuilder(0);
    const square: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(extrude(m, [square], 0, 10, [1, 1, 1], [1, 1, 1], [], 0.9)).toBe(true);
    const deckXs: number[] = [];
    const tops = new Set<number>();
    let inward = 0;
    for (let v = 0; v < m.vertexCount; v++) {
      const [x, y, z] = m.positions.slice(v * 3, v * 3 + 3) as [number, number, number];
      const [nx, ny, nz] = m.normals.slice(v * 3, v * 3 + 3) as [number, number, number];
      if (ny > 0.5) {
        tops.add(Math.round(y * 100) / 100);
        if (y < 10) deckXs.push(x);
      } else if (nx * (x - 5) + nz * (z - 5) < 0) inward++;
    }
    expect(tops).toEqual(new Set([9.1, 10]));
    expect(Math.min(...deckXs)).toBeCloseTo(PARAPET_THICKNESS);
    expect(Math.max(...deckXs)).toBeCloseTo(10 - PARAPET_THICKNESS);
    expect(inward).toBe(16);
  });

  it('insets concave outlines and holes, and refuses footprints too thin or spiky to inset', () => {
    const l: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 4],
      [4, 4],
      [4, 10],
      [0, 10],
    ];
    const lIn = insetRings([l], 0.25);
    expect(lIn?.[0]?.[3]?.[0]).toBeCloseTo(3.75);
    expect(lIn?.[0]?.[3]?.[1]).toBeCloseTo(3.75);
    const outer: Array<[number, number]> = [
      [0, 0],
      [20, 0],
      [20, 20],
      [0, 20],
    ];
    const hole: Array<[number, number]> = [
      [5, 5],
      [5, 15],
      [15, 15],
      [15, 5],
    ];
    expect(insetRings([outer, hole], 0.25)?.[1]?.[0]?.[0]).toBeCloseTo(4.75);
    const sliver: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 0.4],
      [0, 0.4],
    ];
    expect(insetRings([sliver], 0.25)).toBeNull();
    const spike: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 5],
      [0, 0.3],
    ];
    expect(insetRings([spike], 0.25)).toBeNull();
    const m = new MeshBuilder(0);
    expect(extrude(m, [sliver], 0, 4, [1, 1, 1], [1, 1, 1], [], 0.9)).toBe(false);
  });

  it('snaps near-storey height tags and clamps slender footprints to whole storeys', () => {
    expect(buildingHeight(null, 3, 3.2, 200)).toBeCloseTo(3 * 3.2 + PARAPET_M);
    expect(buildingHeight(10.9, 0, 3.2, 200)).toBeCloseTo(3 * 3.2 + PARAPET_M);
    expect(buildingHeight(12, 0, 3.2, 200)).toBe(12);
    // 30 m² with 25 floors: capped at 5 × √30 ≈ 27.4 m, rounded down to 8 storeys.
    expect(buildingHeight(null, 25, 3.2, 30)).toBeCloseTo(8 * 3.2 + PARAPET_M);
    expect(buildingHeight(80, 0, 3.2, 40)).toBeLessThanOrEqual(5 * Math.sqrt(40));
    expect(buildingHeight(null, 20, 3.5, 900)).toBeCloseTo(20 * 3.5 + PARAPET_M);
  });
});
