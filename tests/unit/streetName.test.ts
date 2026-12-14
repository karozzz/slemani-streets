import { describe, expect, it } from 'vitest';
import { decodeMap, encodeMap, type CityMap } from '../../src/engine/streaming/MapFormat';
import { RoadIndex } from '../../src/ui/map/RoadIndex';
import { pickStreetName, streetAt } from '../../src/ui/map/streetName';
import { streetNameOf } from '../../tools/city/04-normalize';
import { nameRoads } from '../../tools/city/13-map';

const sixty = { ckb: 'شەقامی ٦٠ مەتری', en: '60 m Road', ar: 'شارع ٦٠ متري' };
const num = (n: string): string => `Street ${n}`;

describe('street names', () => {
  it('picks the UI language, then ckb → en → ar, then a street number', () => {
    expect(pickStreetName(sixty, 'ar', num)).toBe(sixty.ar);
    expect(pickStreetName(sixty, 'en', num)).toBe(sixty.en);
    expect(pickStreetName({ en: 'Gulan Street', ar: 'شارع گولان' }, 'ckb', num)).toBe('Gulan Street');
    expect(pickStreetName({ ar: 'شارع' }, 'en', num)).toBe('شارع');
    expect(pickStreetName({ ckb: 'شەقام' }, 'fr', num)).toBe('شەقام');
    expect(pickStreetName({ number: '13' }, 'en', num)).toBe('Street 13');
    expect(pickStreetName({}, 'en', num)).toBeNull();
    expect(pickStreetName(undefined, 'en', num)).toBeNull();
  });

  it('reads Overture names by language tag, rules and script', () => {
    expect(
      streetNameOf({
        primary: 'x',
        common: { en: 'Mosul Road', ckb: 'ڕێگای مووسڵ' },
        rules: [{ language: 'ar', variant: 'alternate', value: 'طريق الموصل' }],
      }),
    ).toEqual({ ckb: 'ڕێگای مووسڵ', en: 'Mosul Road', ar: 'طريق الموصل' });
    expect(streetNameOf({ primary: 'شەقامی گوڵان' })).toEqual({ ckb: 'شەقامی گوڵان' });
    expect(streetNameOf({ primary: 'شارع الملعب' })).toEqual({ ar: 'شارع الملعب' });
    expect(streetNameOf({ primary: '26-5' })).toEqual({ number: '26-5' });
    expect(streetNameOf({ primary: null })).toBeNull();
    expect(streetNameOf(null)).toBeNull();
  });

  it('names map roads from the source line under their middle point, deduped', () => {
    const roads = [
      { pointStart: 0, pointCount: 3, cls: 0, width: 20 },
      { pointStart: 3, pointCount: 2, cls: 4, width: 6 },
      { pointStart: 5, pointCount: 2, cls: 4, width: 6 },
    ];
    const points = [0, 0, 50, 0, 100, 0, 200, 0, 300, 0, 0, 500, 0, 600];
    const { names, index } = nameRoads(roads, points, [
      {
        name: sixty,
        points: [
          [-10, 0],
          [310, 0],
        ],
      },
      {
        name: { ...sixty },
        points: [
          [400, 0],
          [500, 0],
        ],
      },
      {
        name: { en: 'Unused' },
        points: [
          [900, 900],
          [950, 900],
        ],
      },
    ]);
    expect(names).toEqual([sixty]);
    expect(index).toEqual([0, 0, -1]);
  });

  it('round-trips the v3 name table and finds the street under the player', () => {
    const map: CityMap = {
      minX: 0,
      minZ: 0,
      cell: 8,
      width: 1,
      height: 1,
      raster: Uint8Array.from([0]),
      roads: [
        { pointStart: 0, pointCount: 2, cls: 0, width: 20, oneway: 0, name: 1 },
        { pointStart: 2, pointCount: 2, cls: 4, width: 6, oneway: 0 },
      ],
      points: Float32Array.from([0, 100, 400, 100, 200, 0, 200, 90]),
      names: [{ number: '13' }, sixty],
    };
    const back = decodeMap(encodeMap(map).buffer as ArrayBuffer);
    expect(back.names).toEqual(map.names);
    expect(back.roads).toEqual(map.roads);
    const idx = new RoadIndex(back);
    expect(streetAt(back, idx, 50, 105, -1)).toBe(1);
    expect(streetAt(back, idx, 200, 40, -1)).toBe(-1);
    // Holds the ring road's name across the junction with the unnamed side street.
    expect(streetAt(back, idx, 200, 95, 1)).toBe(1);
    expect(streetAt(back, idx, 50, 140, -1)).toBe(-1);
  });
});
