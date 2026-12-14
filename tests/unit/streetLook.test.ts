import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FACADE_LOOK,
  FACADE_STYLES,
  FacadeStyleId,
  encodeFacade,
  FACADE_STYLE_SCALE,
  surfaceFor,
  surfaceThresholds,
} from '../../src/content/facades';
import {
  curbScheme,
  sidewalkLateral,
  SIDEWALK_BAKED,
  STREET_SURFACES,
  StreetSurfacesSchema,
} from '../../src/content/streetSurfaces';

describe('facade styles', () => {
  it('keeps the baked style ids stable', () => {
    const ids: Record<keyof typeof FacadeStyleId, string> = {
      residentialRender: 'residential_render',
      stoneCommercial: 'stone_commercial',
      oldCoreShops: 'old_core_shops',
      glassTower: 'glass_tower',
      whitePanel: 'white_panel',
      plainReligious: 'plain_religious',
      plainProp: 'plain_prop',
      sarayArcade: 'saray_arcade',
      mosqueBrick: 'mosque_brick',
      brickCompound: 'brick_compound',
      mallFins: 'mall_fins',
    };
    for (const [key, id] of Object.entries(ids)) {
      expect(FACADE_STYLES[FacadeStyleId[key as keyof typeof FacadeStyleId]]?.id).toBe(id);
    }
    expect(FACADE_STYLES.length).toBeLessThanOrEqual(FACADE_STYLE_SCALE);
  });

  it('encodes style ids so the shader can round them back', () => {
    for (let id = 0; id < FACADE_STYLES.length; id++) {
      const [, s] = encodeFacade(12, id, 0.5);
      expect(Math.round(s * FACADE_STYLE_SCALE)).toBe(id);
    }
  });

  it('has monotonic surface thresholds within [0, 1]', () => {
    for (const style of FACADE_STYLES) {
      const [a, b, c] = surfaceThresholds(style.surfaces);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThanOrEqual(a);
      expect(c).toBeGreaterThanOrEqual(b);
      expect(c).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('picks wall finishes in proportion to their shares', () => {
    const residential = FACADE_STYLES[FacadeStyleId.residentialRender];
    if (!residential) throw new Error('missing style');
    const counts = { render: 0, stone: 0, brick: 0, panel: 0 };
    const samples = 10000;
    for (let i = 0; i < samples; i++) counts[surfaceFor(residential.surfaces, (i + 0.5) / samples)]++;
    for (const k of Object.keys(counts) as (keyof typeof counts)[]) {
      expect(counts[k] / samples).toBeCloseTo(residential.surfaces[k], 2);
    }
  });

  it('keeps landmark finishes: Amna Suraka stays brick, props stay plain', () => {
    const compound = FACADE_STYLES[FacadeStyleId.brickCompound];
    const prop = FACADE_STYLES[FacadeStyleId.plainProp];
    expect(compound?.surfaces.brick).toBe(1);
    expect(prop?.surfaces.render).toBe(1);
    expect(prop?.balconies).toBe(0);
  });

  it('fades fine detail before mid and far detail', () => {
    expect(FACADE_LOOK.fineFade[1]).toBeLessThanOrEqual(FACADE_LOOK.midFade[1]);
    expect(FACADE_LOOK.midFade[1]).toBeLessThanOrEqual(FACADE_LOOK.farFade[1]);
  });
});

describe('street surfaces', () => {
  it('recovers the lateral sidewalk position from the baked colours', () => {
    expect(sidewalkLateral(SIDEWALK_BAKED.sidewalkBlue)).toBe(0);
    expect(sidewalkLateral(SIDEWALK_BAKED.curbBlue)).toBe(1);
    expect(sidewalkLateral((SIDEWALK_BAKED.sidewalkBlue + SIDEWALK_BAKED.curbBlue) / 2)).toBeCloseTo(0.5, 6);
    expect(sidewalkLateral(2)).toBe(1);
  });

  it('matches the colours the city pipeline bakes into sidewalks', () => {
    const src = readFileSync(new URL('../../tools/city/06-roads.ts', import.meta.url), 'utf8');
    const blue = (name: string): number => {
      const m = new RegExp(`const ${name}: \\[number, number, number\\] = \\[([^\\]]+)\\]`).exec(src);
      if (!m?.[1]) throw new Error(`${name} not found`);
      return Number(m[1].split(',')[2]);
    };
    expect(blue('SIDEWALK')).toBe(SIDEWALK_BAKED.sidewalkBlue);
    expect(blue('CURB')).toBe(SIDEWALK_BAKED.curbBlue);
  });

  it('splits curb schemes by their shares', () => {
    const c = STREET_SURFACES.curb;
    expect(curbScheme(c, 0)).toBe('yellowBlack');
    expect(curbScheme(c, c.yellowBlack + 1e-6)).toBe('whiteBlack');
    expect(curbScheme(c, 0.999)).toBe(c.yellowBlack + c.whiteBlack < 0.999 ? 'bare' : 'whiteBlack');
  });

  it('keeps the soft paint chip keys in range', () => {
    const ch = STREET_SURFACES.asphalt.chips;
    expect(ch.fine[0]).toBeLessThan(ch.coarse[0]);
    expect(ch.fine[1]).toBeLessThan(ch.coarse[1]);
    expect(ch.coarseShare).toBeGreaterThan(0.5);
    expect(ch.dark).toBeGreaterThan(0.5);
    expect(ch.dark).toBeLessThan(1);
    expect(ch.threshold * STREET_SURFACES.asphalt.markingWear + ch.soft).toBeLessThan(1);
  });

  it('keeps the curb stripe and wear keys in range', () => {
    const c = STREET_SURFACES.curb;
    expect(c.stripeAa[0]).toBeLessThan(c.stripeAa[1]);
    expect(c.stripeAa[1]).toBeLessThanOrEqual(0.5);
    expect(c.wearScale).toBeGreaterThan(0);
    expect(c.wear + c.wearSoft).toBeLessThanOrEqual(1);
  });

  it('rejects out-of-range street look keys', () => {
    const bad = {
      ...STREET_SURFACES,
      asphalt: { ...STREET_SURFACES.asphalt, chips: { ...STREET_SURFACES.asphalt.chips, dark: 1.5 } },
    };
    expect(() => StreetSurfacesSchema.parse(bad)).toThrow();
    const noAa = { ...STREET_SURFACES, curb: { ...STREET_SURFACES.curb, stripeAa: [0, 0.5] } };
    expect(() => StreetSurfacesSchema.parse(noAa)).toThrow();
  });
});
