import { describe, expect, it } from 'vitest';
import { STREET_DRESSING, StreetDressingSchema, type StreetDressingConfig } from '../../src/content/streetDressing';
import { createStreetDressingGeometry } from '../../src/game/factories/createStreetDressingGeometry';
import {
  FootprintGrid,
  WALK_SIDEWALK,
  planChunkDressing,
  type DressEdge,
  type DressingPlan,
  type PlanInput,
  type Rgb,
} from '../../src/game/world/dressingPlacement';
import { LIGHT_KINDS, LIGHT_SIZE, lightPropPlan } from '../../src/game/world/streetClutter';
import { clutterShown, poleCollider, splitClutter } from '../../src/game/world/dressingPlacement';

const cfg = STREET_DRESSING;
const WIDTH = 14;

function line(x0: number, x1: number, z: number, y: number): Float32Array {
  const out: number[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += 10) out.push(x, y, z);
  return Float32Array.from(out);
}

/** A 200 m east-west street at z = 100 of class `cls`, with baked sidewalks on both sides. */
function input(cls: number, over: Partial<PlanInput> = {}, config: StreetDressingConfig = cfg): PlanInput {
  const sw = cfg.sidewalkWidth[cls] ?? 2;
  const edge: DressEdge = { id: 1, a: 10, b: 11, points: line(20, 220, 100, 0), lanes: 2, width: WIDTH, cls };
  const walk = (z: number): { points: Float32Array; kind: number } => ({
    points: line(20, 220, z, 0.15),
    kind: WALK_SIDEWALK,
  });
  return {
    key: '0_0',
    originX: 0,
    originZ: 0,
    chunkSize: 250,
    edges: [edge],
    nearbyEdges: [edge],
    nearbyWalks: [walk(100 + WIDTH / 2 + sw / 2), walk(100 - WIDTH / 2 - sw / 2)],
    nodeInfo: () => ({ degree: 2, otherMaxWidth: 0 }),
    footprints: new FootprintGrid(-8, -8, 266, 1),
    config,
    ...over,
  };
}

/** Two flat 30 x 30 m roof triangles at y = 12, south of the street. */
const ROOF = Float32Array.from([60, 12, 140, 90, 12, 140, 90, 12, 170, 60, 12, 140, 90, 12, 170, 60, 12, 170]);

/** One 20 m shop wall facing the street (outward normal -z), its foot below the pavement. */
const SHOP_WALL = {
  positions: Float32Array.from([40, -1, 112, 60, -1, 112, 60, 12, 112, 40, -1, 112, 60, 12, 112, 40, 12, 112]),
  normals: Float32Array.from([0, -1, 0, -1]),
};

const merged = (p: DressingPlan): number => p.prisms.length + p.cylinders.length + p.blobs.length;

function withClutter(over: Partial<StreetDressingConfig['clutter']>): StreetDressingConfig {
  return StreetDressingSchema.parse({ ...cfg, clutter: { ...cfg.clutter, ...over } });
}

describe('street clutter', () => {
  it('is deterministic in the input', () => {
    const a = planChunkDressing(input(1, { roofs: ROOF, walls: SHOP_WALL }));
    const b = planChunkDressing(input(1, { roofs: ROOF, walls: SHOP_WALL }));
    expect(a.lights.length).toBeGreaterThan(0);
    expect(b.lights).toEqual(a.lights);
    expect(b.prisms).toEqual(a.prisms);
  });

  it('keeps the sidewalk walkable: every light prop leaves minClear between the kerb and itself', () => {
    const sw = cfg.sidewalkWidth[1] ?? 0;
    const plan = planChunkDressing(input(1));
    expect(plan.lights.length).toBeGreaterThan(0);
    for (const p of plan.lights) {
      const hL = LIGHT_SIZE[p.kind][1];
      const fromKerb = Math.abs(p.z - 100) - WIDTH / 2;
      expect(fromKerb - hL).toBeGreaterThanOrEqual(cfg.clutter.sidewalkProps.minClear - 1e-6);
      expect(fromKerb + hL).toBeLessThanOrEqual(sw + 1e-6);
    }
  });

  it('skips sidewalks too narrow to keep the walking strip free', () => {
    const plan = planChunkDressing(
      input(1, {}, StreetDressingSchema.parse({ ...cfg, sidewalkWidth: Array(8).fill(1.8) })),
    );
    expect(plan.lights.length).toBe(0);
  });

  it('respects the per-chunk budgets', () => {
    const lights = planChunkDressing(input(1, {}, withClutter({ maxLightPerChunk: 3 })));
    expect(lights.lights.length).toBeLessThanOrEqual(3);
    const base = merged(planChunkDressing(input(1)));
    const capped = merged(planChunkDressing(input(1, { roofs: ROOF }, withClutter({ maxMergedPerChunk: 2 }))));
    expect(capped - base).toBeLessThanOrEqual(2);
  });

  it('keeps every kind of clutter out of quiet zones', () => {
    const zone = { x: 100, z: 120, r: 30 };
    const plan = planChunkDressing(input(4, { roofs: ROOF, avoid: [zone] }));
    const all = planChunkDressing(input(4, { roofs: ROOF }));
    const near = (x: number, z: number): boolean =>
      Math.hypot(x - zone.x, z - zone.z) < zone.r + cfg.clutter.zoneMargin;
    expect(all.cylinders.some((c) => near(c.x, c.z))).toBe(true);
    expect(plan.lights.some((p) => near(p.x, p.z))).toBe(false);
    expect(plan.cylinders.some((c) => near(c.x, c.z))).toBe(false);
    const { powerLine: pl, roof } = cfg.clutter;
    const kit: readonly Rgb[] = [pl.poleColor, pl.cableColor, roof.metalColor, roof.dishColor, roof.panelColor];
    const clutterPrisms = (p: DressingPlan): DressingPlan['prisms'] => p.prisms.filter((q) => kit.includes(q.top));
    expect(clutterPrisms(all).some((p) => near(p.x0, p.z0))).toBe(true);
    expect(clutterPrisms(plan).some((p) => near(p.x0, p.z0))).toBe(false);
  });

  it('puts roof kit on the flat roofs only, standing on them', () => {
    const plan = planChunkDressing(input(1, { roofs: ROOF }));
    const roofItems = plan.cylinders.filter((c) => c.y >= 11.9).length + plan.prisms.filter((p) => p.y0 >= 11.9).length;
    expect(roofItems).toBeGreaterThan(0);
    for (const c of plan.cylinders.filter((c) => c.y >= 11.9)) {
      expect(c.x).toBeGreaterThan(60);
      expect(c.x).toBeLessThan(90);
      expect(c.z).toBeGreaterThan(140);
      expect(c.z).toBeLessThan(170);
    }
    const sloped = Float32Array.from([60, 12, 140, 90, 12, 140, 90, 30, 170]);
    const none = planChunkDressing(input(1, { roofs: sloped }));
    expect(none.cylinders.some((c) => c.y >= 11.9)).toBe(false);
  });

  it('hangs awnings over shopfronts on main streets only, above head height', () => {
    const awning = (p: DressingPlan): DressingPlan['prisms'] =>
      p.prisms.filter((q) => cfg.clutter.shopfront.awningColors.some((c) => c === q.top) && q.z0 > 105);
    const main = awning(planChunkDressing(input(1, { walls: SHOP_WALL })));
    expect(main.length).toBeGreaterThan(0);
    for (const p of main) expect(Math.min(p.y0, p.y1)).toBeGreaterThan(2.2);
    expect(awning(planChunkDressing(input(4, { walls: SHOP_WALL }))).length).toBe(0);
  });

  it('puts distinct trade signs above the awnings of one block, under the wall top, on main streets only', () => {
    const every = withClutter({ shopfront: { ...cfg.clutter.shopfront, awningChance: 1 } });
    const shops = planChunkDressing(input(1, { walls: SHOP_WALL }, every)).signs.filter((s) =>
      s.item.startsWith('trade:'),
    );
    expect(shops.length).toBeGreaterThan(1);
    const trades = shops.map((s) => s.item.split(':')[1]);
    expect(new Set(trades).size).toBe(trades.length);
    for (const s of shops) {
      expect(s.y - s.halfH).toBeGreaterThan(cfg.clutter.shopfront.awningTop - 1);
      expect(s.y + s.halfH).toBeLessThan(12);
    }
    expect(planChunkDressing(input(4, { walls: SHOP_WALL })).signs.length).toBe(0);
  });

  it('runs power poles with sagging cables along side streets', () => {
    const plan = planChunkDressing(input(4));
    const poles = plan.cylinders.filter((c) => c.height === cfg.clutter.powerLine.height);
    expect(poles.length).toBeGreaterThanOrEqual(5);
    const cables = plan.prisms.filter((p) => p.top === cfg.clutter.powerLine.cableColor);
    expect(cables.length).toBe((poles.length - 1) * cfg.clutter.powerLine.cables * 4);
    const lowest = Math.min(...cables.map((c) => Math.min(c.y0, c.y1)));
    expect(lowest).toBeLessThan(cfg.clutter.powerLine.height - 0.4);
    expect(planChunkDressing(input(1)).cylinders.some((c) => c.height === cfg.clutter.powerLine.height)).toBe(false);
  });

  it('builds a model for every light-prop kind', () => {
    for (const kind of LIGHT_KINDS) {
      expect(createStreetDressingGeometry(lightPropPlan(kind), 0, 0, 1).solid).not.toBeNull();
    }
  });

  it('splits the roof and wall clutter into its own mesh and gates it by tier', () => {
    const plan = planChunkDressing(input(4, { roofs: ROOF, walls: SHOP_WALL }));
    const { base, clutter } = splitClutter(plan);
    expect(merged(clutter)).toBeGreaterThan(0);
    expect(merged(base) + merged(clutter)).toBe(merged(plan));
    // Power poles stay with the chunk (they have colliders); roof kit goes to the clutter.
    expect(base.cylinders.some((c) => c.height === cfg.clutter.powerLine.height)).toBe(true);
    expect(clutter.cylinders.some((c) => c.y >= 11.9)).toBe(true);
    const keys: string[] = [];
    for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) keys.push(`${x}_${z}`);
    const shown = (tier: 'high' | 'medium' | 'low', fx: number, fz: number): number =>
      keys.filter((k) => clutterShown(k, fx, fz, 250, cfg.clutter.tiers[tier].clutterRadius)).length;
    expect(shown('high', 125, 125)).toBe(25);
    expect(shown('medium', 125, 125)).toBe(1);
    expect(shown('medium', 240, 240)).toBe(4);
    expect(shown('low', 125, 125)).toBe(0);
    expect(cfg.clutter.tiers.low.lightProps).toBe(false);
  });

  it('keeps power poles clear of lamp posts', () => {
    const height = cfg.clutter.powerLine.height;
    const free = planChunkDressing(input(4)).cylinders.filter((c) => c.height === height);
    // A lamp right where every pole would stand.
    const lamps = free.map((c) => poleCollider(c.x + 0.3, 0, c.z, 0.15, 6));
    const poles = planChunkDressing(input(4, { poles: lamps })).cylinders.filter((c) => c.height === height);
    expect(poles.length).toBeGreaterThanOrEqual(free.length - 1);
    for (const p of poles)
      for (const l of lamps)
        expect(Math.hypot(p.x - l.x, p.z - l.z)).toBeGreaterThanOrEqual(cfg.clutter.powerLine.poleClearance);
  });
});
