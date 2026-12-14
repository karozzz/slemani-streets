import { describe, expect, it } from 'vitest';
import { GRASS_FIELD, TERRAIN_LOOK, TerrainLookSchema } from '../../src/content/terrain';
import {
  buildTerrainGeometry,
  GROUND_ATTRIBUTE,
  tileClassAt,
  tileHeightAt,
  type TerrainShade,
} from '../../src/engine/render/TerrainMesh';
import type { TerrainTile } from '../../src/engine/streaming/ChunkFormat';
import {
  countClasses,
  hash2i,
  hexToLinear,
  linearLook,
  mountainTint,
  shadeGround,
  valueNoise2,
  type GroundSample,
} from '../../src/game/world/terrainTint';
import {
  cellForSlot,
  dilate,
  rasterizeTriangles,
  radialOrder,
  tuftJitter,
  windowStart,
  wrap,
} from '../../src/game/world/grassScatter';

const look = linearLook(TERRAIN_LOOK);
const blank = (): TerrainShade => ({ r: 0, g: 0, b: 0, weeds: 1, veg: 0, paved: 0, farm: 0, water: 0 });
const flatCity: GroundSample = { cls: 0, h: 10, slope: 0.02, curvature: 0, patch: 0.5, inCity: true };
const shade = (s: Partial<GroundSample>): TerrainShade => {
  const out = blank();
  shadeGround(look, { ...flatCity, ...s }, out);
  return out;
};
/** Max − min channel: 0 for greys, larger for saturated colours. */
const chroma = (c: { r: number; g: number; b: number }): number => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);

describe('ground palette', () => {
  it('converts sRGB hex to linear', () => {
    expect(hexToLinear('#000000')).toEqual([0, 0, 0]);
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1]);
    expect(hexToLinear('#808080')[0]).toBeCloseTo(0.2159, 3);
  });

  it('draws parks, gardens and fields clearly green', () => {
    for (const cls of [1, 4, 6]) {
      const c = shade({ cls });
      expect(c.g).toBeGreaterThan(c.r * 1.2);
      expect(c.g).toBeGreaterThan(c.b * 1.5);
    }
    expect(shade({ cls: 1 }).veg).toBe(1);
    expect(shade({ cls: 6 }).farm).toBe(1);
    expect(shade({ cls: 2 }).water).toBe(1);
    expect(shade({ cls: 3 }).paved).toBe(1);
  });

  it('draws urban bare ground as muted grey concrete, not sand yellow', () => {
    const c = shade({ cls: 0 });
    expect(c.veg).toBe(0);
    expect(c.r).toBeGreaterThanOrEqual(c.b);
    // Sand-yellow has a large red/blue gap; compacted concrete and gravel stays nearly grey.
    expect(chroma(c) / c.r).toBeLessThan(0.25);
  });

  it('paves in-city bare ground with the urban yard colour and keeps brown earth for vacant lots', () => {
    const yard = hexToLinear(TERRAIN_LOOK.urbanYard);
    const earth = hexToLinear(TERRAIN_LOOK.ground[0] ?? '#000000');
    const lot = TERRAIN_LOOK.yard.vacantPatch;
    for (const patch of [0, 0.3, 0.5, lot[0]]) {
      const c = shade({ cls: 0, patch });
      expect([c.r, c.g, c.b]).toEqual(yard.map((v) => expect.closeTo(v, 6)));
      expect(c.paved).toBeCloseTo(TERRAIN_LOOK.yard.paved, 6);
      expect(c.paved).toBeGreaterThan(0.5);
    }
    const vacant = shade({ cls: 0, patch: lot[1] + 0.05 });
    expect([vacant.r, vacant.g, vacant.b]).toEqual(earth.map((v) => expect.closeTo(v, 6)));
    expect(vacant.paved).toBe(0);
    const edge = shade({ cls: 0, patch: (lot[0] + lot[1]) / 2 });
    expect(edge.paved).toBeGreaterThan(0);
    expect(edge.paved).toBeLessThan(TERRAIN_LOOK.yard.paved);
  });

  it('leaves hillsides inside town unpaved and sand untouched', () => {
    expect(shade({ cls: 0, slope: 0.3, h: 400 }).paved).toBe(0);
    const sand = shade({ cls: 5 });
    const expected = hexToLinear(TERRAIN_LOOK.ground[5] ?? '#000000');
    expect([sand.r, sand.g, sand.b]).toEqual(expected.map((v) => expect.closeTo(v, 6)));
    expect(sand.paved).toBe(0);
  });

  it('leaves out-of-city ground unpaved', () => {
    for (const patch of [0.1, 0.5, 0.9]) {
      const c = shade({ cls: 0, inCity: false, h: -150, patch });
      expect(c.paved).toBe(0);
      expect(c.farm).toBeCloseTo(TERRAIN_LOOK.rules.plainFields, 5);
    }
  });

  it('keeps the yard and slab look keys in range', () => {
    const l = TERRAIN_LOOK;
    expect(l.yard.paved).toBeGreaterThan(0.5);
    expect(l.yard.paved).toBeLessThanOrEqual(1);
    expect(l.yard.vacantPatch[0]).toBeGreaterThanOrEqual(0.7);
    expect(l.yard.vacantPatch[1]).toBeLessThanOrEqual(1);
    expect(l.detail.slab.size).toBeGreaterThanOrEqual(0.5);
    expect(l.detail.slab.size).toBeLessThanOrEqual(1);
    expect(l.detail.slab.joint).toBeLessThan(l.detail.slab.size / 10);
    // Slabs stay a faint texture: joints and per-slab tone never dominate the yard colour.
    expect(l.detail.slab.dark).toBeLessThan(0.5);
    expect(l.detail.slab.tone).toBeLessThanOrEqual(0.2);
    expect(() => TerrainLookSchema.parse({ ...l, urbanYard: 'grey' })).toThrow();
    expect(() => TerrainLookSchema.parse({ ...l, yard: { paved: 2, vacantPatch: [0.75, 0.85] } })).toThrow();
    expect(() => TerrainLookSchema.parse({ ...l, yard: { paved: 0.6, vacantPatch: [0.9, 0.8] } })).toThrow();
  });

  it('puts rock only on real slopes and fades the strata with distance', () => {
    const d = TERRAIN_LOOK.detail;
    expect(d.rockSteepness[0]).toBeGreaterThanOrEqual(0.12);
    expect(d.rockSteepness[1]).toBeLessThanOrEqual(0.3);
    expect(d.strataFade[0]).toBeLessThan(d.strataFade[1]);
    expect(d.strataFade[1]).toBeLessThanOrEqual(400);
    expect(() => TerrainLookSchema.parse({ ...TERRAIN_LOOK, detail: { ...d, strataFade: [400, 80] } })).toThrow();
  });

  it('turns slopes outside town into olive-green mountainside with rock on steep faces', () => {
    const slope = shade({ cls: 0, slope: 0.22, h: 300 });
    expect(slope.veg).toBeGreaterThan(0.5);
    expect(slope.g).toBeGreaterThan(slope.r);
    expect(slope.g).toBeGreaterThan(slope.b);
    const cliff = shade({ cls: 0, slope: 0.8, h: 600 });
    expect(cliff.veg).toBeLessThan(0.2);
    expect(chroma(cliff)).toBeLessThan(chroma(slope));
  });

  it('greens gullies and bares ridges', () => {
    const gully: [number, number, number] = [0, 0, 0];
    const ridge: [number, number, number] = [0, 0, 0];
    const base = { cls: 0, h: 400, slope: 0.3, patch: 0.5, inCity: true };
    const rockGully = mountainTint(look, { ...base, curvature: 0.004 }, gully);
    const rockRidge = mountainTint(look, { ...base, curvature: -0.004 }, ridge);
    expect(rockRidge).toBeGreaterThan(rockGully);
    expect(gully[1] / (gully[0] + gully[2])).toBeGreaterThan(ridge[1] / (ridge[0] + ridge[2]));
  });

  it('draws the countryside plain as fields', () => {
    const plain = shade({ cls: 0, inCity: false, h: -150 });
    expect(plain.farm).toBeCloseTo(TERRAIN_LOOK.rules.plainFields, 5);
    expect(plain.g).toBeGreaterThan(plain.b);
  });
});

describe('noise and rasters', () => {
  it('hashes deterministically into [0, 1)', () => {
    expect(hash2i(3, 4)).toBe(hash2i(3, 4));
    expect(hash2i(3, 4)).not.toBe(hash2i(4, 3));
    for (let i = -50; i < 50; i++) {
      const v = hash2i(i, i * 7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('value noise is continuous and matches the lattice hash at integer points', () => {
    expect(valueNoise2(5, -3)).toBeCloseTo(hash2i(5, -3), 9);
    for (let x = -3; x < 3; x += 0.37) {
      expect(Math.abs(valueNoise2(x + 1e-4, 1.3) - valueNoise2(x, 1.3))).toBeLessThan(1e-3);
    }
  });

  it('counts raster classes in a clamped window', () => {
    const raster = new Uint8Array([1, 1, 7, 0x21, 15, 6]); // 3 × 2, high nibble = hillshade
    const out = new Uint32Array(16);
    expect(countClasses(raster, 3, 2, -1, -1, 1, 0, out)).toBe(2);
    expect(out[1]).toBe(2);
    expect(countClasses(raster, 3, 2, 0, 0, 5, 5, out)).toBe(6);
    expect([out[1], out[7], out[15], out[6]]).toEqual([3, 1, 1, 1]);
  });
});

describe('terrain mesh', () => {
  const tile: TerrainTile = {
    n: 3,
    cell: 2,
    heights: new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 9]),
    ground: new Uint8Array([0, 1, 1, 3, 4, 4, 6, 6, 2]),
  };

  it('samples heights exactly on the mesh triangles', () => {
    expect(tileHeightAt(tile, 10, 20, 10, 20)).toBe(0);
    expect(tileHeightAt(tile, 10, 20, 14, 24)).toBe(9);
    expect(tileHeightAt(tile, 10, 20, 12, 22)).toBe(4);
    // Lower triangle of the last cell (corners 4, 5, 7): linear.
    expect(tileHeightAt(tile, 10, 20, 12.5, 22.5)).toBeCloseTo(4 + 0.25 + 0.75, 6);
    // Upper triangle (corners 5, 7, 9).
    expect(tileHeightAt(tile, 10, 20, 13.5, 23.5)).toBeCloseTo(9 - 0.25 * 2 - 0.25 * 4, 6);
    expect(Number.isNaN(tileHeightAt(tile, 10, 20, 9, 20))).toBe(true);
  });

  it('looks up the nearest ground class', () => {
    expect(tileClassAt(tile, 0, 0, 0.4, 0.4)).toBe(0);
    expect(tileClassAt(tile, 0, 0, 3.9, 0.2)).toBe(1);
    expect(tileClassAt(tile, 0, 0, 4, 4)).toBe(2);
    expect(tileClassAt(tile, 0, 0, -3, 0)).toBe(-1);
  });

  it('writes colours and ground weights from the shader callback', () => {
    const g = buildTerrainGeometry(tile, 0, 0, (_x, _z, h, cls, out) => {
      out.r = h / 10;
      out.g = 0.5;
      out.b = 0.25;
      out.veg = cls === 1 ? 1 : 0;
      out.water = cls === 2 ? 1 : 0;
    });
    const col = g.getAttribute('color');
    const w = g.getAttribute(GROUND_ATTRIBUTE);
    expect(col.getX(8)).toBeCloseTo(0.9, 6);
    expect(w.normalized).toBe(true);
    expect(w.getX(1)).toBeCloseTo(1, 3);
    expect(w.getX(0)).toBe(0);
    expect(w.getW(8)).toBeCloseTo(1, 3);
    expect(g.getIndex()?.count).toBe(2 * 2 * 6);
  });
});

describe('grass scatter', () => {
  it('maps every cell in the window to exactly one slot', () => {
    const size = 7;
    for (const start of [-12, -1, 0, 5, 33]) {
      const seen = new Set<number>();
      for (let s = 0; s < size; s++) {
        const c = cellForSlot(s, start, size);
        expect(c).toBeGreaterThanOrEqual(start);
        expect(c).toBeLessThan(start + size);
        expect(wrap(c, size)).toBe(s);
        seen.add(c);
      }
      expect(seen.size).toBe(size);
    }
  });

  it('keeps all but one row of slots when the window moves by one cell', () => {
    const size = 9;
    let kept = 0;
    for (let s = 0; s < size; s++) if (cellForSlot(s, 4, size) === cellForSlot(s, 5, size)) kept++;
    expect(kept).toBe(size - 1);
  });

  it('centres the window on the camera', () => {
    const start = windowStart(100, 10, 2);
    expect(start * 2).toBeLessThanOrEqual(100 - 10);
    expect((start + 10) * 2).toBeGreaterThanOrEqual(100 + 8);
  });

  it('jitters tufts deterministically inside their cell', () => {
    const a = { ...tuftJitter(12, -7, { u: 0, v: 0, r: 0 }) };
    expect(tuftJitter(12, -7, { u: 0, v: 0, r: 0 })).toEqual(a);
    for (const v of [a.u, a.v, a.r]) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('orders window cells from the centre outwards', () => {
    const size = 6;
    const order = radialOrder(size);
    expect(new Set(order).size).toBe(size * size);
    const d = (k: number): number => Math.hypot((k % size) - 2.5, Math.floor(k / size) - 2.5);
    for (let k = 1; k < order.length; k++) expect(d(order[k] ?? 0)).toBeGreaterThanOrEqual(d(order[k - 1] ?? 0));
  });

  it('rasterises projected triangles and ignores vertical walls', () => {
    const size = 10;
    const mask = new Uint8Array(size * size);
    // Square 2..6 × 2..6 m (two triangles) plus a degenerate wall triangle.
    const xz = new Float32Array([2, 2, 6, 2, 6, 6, 2, 6, 8, 8, 8, 8, 9, 9]);
    rasterizeTriangles(xz, [0, 1, 2, 0, 2, 3, 4, 5, 6], 0, 0, size, 1, mask);
    let count = 0;
    for (const v of mask) count += v;
    expect(count).toBe(16);
    expect(mask[3 * size + 3]).toBe(1);
    expect(mask[8 * size + 8]).toBe(0);
    const grown = dilate(mask, size);
    let grownCount = 0;
    for (const v of grown) grownCount += v;
    expect(grownCount).toBe(36);
  });

  it('allocates instance slots for the densest tier only', () => {
    const t = GRASS_FIELD.tiers;
    expect(t.low.radius).toBe(0);
    expect(t.high.radius).toBeGreaterThan(t.medium.radius);
    const slots = Math.ceil((t.high.radius * 2) / t.high.cell) ** 2;
    expect(slots).toBeLessThan(10000);
  });
});
