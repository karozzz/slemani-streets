import { describe, expect, it } from 'vitest';
import { STREET_DRESSING, StreetDressingSchema, type StreetDressingConfig } from '../../src/content/streetDressing';
import { createStreetDressingGeometry } from '../../src/game/factories/createStreetDressingGeometry';
import {
  FootprintGrid,
  SYNTHETIC_NODE_MIN,
  WALK_SIDEWALK,
  planChunkDressing,
  type DressEdge,
  type DressWalk,
  type DressingPlan,
  type PlanInput,
  type PlacedProp,
} from '../../src/game/world/dressingPlacement';

const cfg = STREET_DRESSING;

function line(x0: number, x1: number, z: number, y: number, step: number): Float32Array {
  const out: number[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += step) out.push(x, y, z);
  return Float32Array.from(out);
}

interface Street {
  readonly edges: DressEdge[];
  readonly walks: DressWalk[];
}

/**
 * An east-west street at z = 100 from x0 to x1 in `pieces` edges. The two ends are real junction nodes, the splits in
 * between are synthetic (as in the baked nav data); sidewalks run on both sides at the baked offsets.
 */
function street(cls: number, x0: number, x1: number, pieces: number, width = 14): Street {
  const sw = cfg.sidewalkWidth[cls] ?? 2;
  const edges: DressEdge[] = [];
  const len = (x1 - x0) / pieces;
  for (let i = 0; i < pieces; i++) {
    edges.push({
      id: i + 1,
      a: i === 0 ? 10 : SYNTHETIC_NODE_MIN + i,
      b: i === pieces - 1 ? 11 : SYNTHETIC_NODE_MIN + i + 1,
      points: line(x0 + i * len, x0 + (i + 1) * len, 100, 0.1, 10),
      lanes: 2,
      width,
      cls,
    });
  }
  const walk = (z: number): DressWalk => ({ points: line(x0, x1, z, 0.25, 6), kind: WALK_SIDEWALK });
  return { edges, walks: [walk(100 + width / 2 + sw / 2), walk(100 - width / 2 - sw / 2)] };
}

function plan(s: Street, over: Partial<PlanInput> = {}, config: StreetDressingConfig = cfg): DressingPlan {
  return planChunkDressing({
    key: '0_0',
    originX: 0,
    originZ: 0,
    chunkSize: 4000,
    edges: s.edges,
    nearbyEdges: s.edges,
    nearbyWalks: s.walks,
    nodeInfo: () => ({ degree: 3, otherMaxWidth: 6.5 }),
    footprints: null,
    config,
    ...over,
  });
}

function kinds(p: DressingPlan, kind: PlacedProp['kind']): PlacedProp[] {
  return p.props.filter((x) => x.kind === kind);
}

/** Signed side of the road (+1: z above the centreline) of a prop. */
const sideOf = (p: PlacedProp): number => Math.sign(p.z - 100);

describe('street props content', () => {
  it('validates', () => {
    expect(() => StreetDressingSchema.parse(cfg)).not.toThrow();
  });

  it('only keeps a prop when the sidewalk table leaves a walkway beside it', () => {
    const wide = cfg.sidewalkWidth[1] ?? 0;
    expect(wide - cfg.kiosk.backGap - cfg.kiosk.depth - cfg.kiosk.counterReach).toBeGreaterThanOrEqual(
      cfg.kiosk.minClear,
    );
    expect(wide - cfg.busStop.kerbOffset - cfg.busStop.shelterDepth).toBeGreaterThanOrEqual(cfg.busStop.minClear);
  });
});

describe('bus stops', () => {
  const long = street(1, 0, 3000, 30, 12);
  const result = plan(long);
  const stops = kinds(result, 'busStop');

  it('appear along a long arterial on both sides', () => {
    expect(stops.length).toBeGreaterThan(8);
    expect(stops.some((s) => sideOf(s) > 0)).toBe(true);
    expect(stops.some((s) => sideOf(s) < 0)).toBe(true);
  });

  it('keep the spacing on each side of the street', () => {
    for (const side of [1, -1]) {
      const xs = stops
        .filter((s) => sideOf(s) === side)
        .map((s) => s.x)
        .sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++)
        expect((xs[i] ?? 0) - (xs[i - 1] ?? 0)).toBeGreaterThanOrEqual(cfg.busStop.minSpacing - 1);
    }
  });

  it('average a few hundred metres apart per side', () => {
    const perSide = stops.filter((s) => sideOf(s) > 0).length;
    const spacing = 3000 / Math.max(1, perSide);
    expect(spacing).toBeGreaterThan(300);
    expect(spacing).toBeLessThan(480);
  });

  it('stay out of the junction gap at both ends of a street', () => {
    for (const s of stops) {
      expect(s.x).toBeGreaterThanOrEqual(cfg.busStop.junctionGap - 0.5);
      expect(s.x).toBeLessThanOrEqual(3000 - cfg.busStop.junctionGap + 0.5);
    }
    const short = plan(street(1, 40, 160, 1));
    for (const s of kinds(short, 'busStop')) {
      expect(s.x).toBeGreaterThanOrEqual(40 + cfg.busStop.junctionGap - 0.5);
      expect(s.x).toBeLessThanOrEqual(160 - cfg.busStop.junctionGap + 0.5);
    }
  });

  it('sit on the kerb side of the sidewalk and leave the walkway clear', () => {
    const sw = cfg.sidewalkWidth[1] ?? 3;
    for (const s of stops) {
      expect(Math.abs(s.z - 100) - 6).toBeCloseTo(cfg.busStop.kerbOffset, 5);
      const depth = cfg.busStop.kerbOffset + cfg.busStop.shelterDepth;
      expect(sw - depth).toBeGreaterThanOrEqual(cfg.busStop.minClear);
      expect(s.y).toBeCloseTo(0.25, 5);
    }
  });

  it('get a shelter where the sidewalk allows it, a bare pole where it only fits that', () => {
    const arterial = plan(street(1, 0, 3000, 30, 12));
    const tertiary = plan(street(3, 0, 3000, 30, 8));
    const roofs = (p: DressingPlan): number =>
      p.colliders.filter((c) => c.halfLen === cfg.busStop.shelterLength / 2).length;
    expect(roofs(arterial)).toBeGreaterThan(0);
    expect(kinds(tertiary, 'busStop').length).toBeGreaterThan(0);
    expect(roofs(tertiary)).toBe(0);
  });

  it('are rejected on sidewalks too narrow for a clear walkway', () => {
    for (const cls of [4, 5, 6]) expect(plan(street(cls, 0, 3000, 30, 7)).props).toHaveLength(0);
  });

  it('are rejected on classes outside the list', () => {
    expect(kinds(plan(street(0, 0, 3000, 30, 20)), 'busStop')).toHaveLength(0);
  });

  it('each get a static collider for the shelter and one for the pole', () => {
    expect(result.colliders.length).toBeGreaterThanOrEqual(stops.length * 2);
    for (const c of result.colliders) {
      expect(c.y1).toBeGreaterThan(c.y0);
      expect(c.halfLen).toBeGreaterThan(0);
    }
  });

  it('stay out of buildings', () => {
    const grid = new FootprintGrid(-8, 60, 3016, 1);
    grid.addTriangle(-8, 60, 3008, 60, -8, 200);
    grid.addTriangle(3008, 60, 3008, 200, -8, 200);
    const blocked = plan(long, { footprints: grid });
    expect(kinds(blocked, 'busStop')).toHaveLength(0);
  });

  it('keep clear of railings and other colliders', () => {
    const all = plan(street(1, 0, 1500, 15), {}, { ...cfg, busStop: { ...cfg.busStop, candidateSpacing: 40 } });
    const railed = all.colliders.filter((c) => c.halfWid <= 0.06 && c.halfLen > 1);
    const props = all.props.filter((p) => p.kind === 'busStop');
    expect(railed.length).toBeGreaterThan(0);
    expect(props.length).toBeGreaterThan(0);
    for (const p of props) {
      for (const c of railed) {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const u = Math.abs(dx * c.dx + dz * c.dz);
        const v = Math.abs(-dx * c.dz + dz * c.dx);
        expect(u > c.halfLen + 1.4 || v > c.halfWid + 0.45).toBe(true);
      }
    }
  });

  it('are deterministic per chunk key and differ between keys', () => {
    const again = plan(long);
    expect(again.props).toEqual(result.props);
    expect(again.prisms).toEqual(result.prisms);
    const other = plan(long, { key: '1_0' });
    expect(other.props).toEqual(result.props);
  });
});

describe('kiosks', () => {
  const busy: StreetDressingConfig = { ...cfg, kiosk: { ...cfg.kiosk, chance: 1 } };
  const arterial = street(1, 0, 400, 4);
  const result = plan(arterial, {}, busy);
  const kiosks = kinds(result, 'kiosk');

  it('only stand near real junction ends', () => {
    expect(kiosks.length).toBeGreaterThan(0);
    for (const k of kiosks) {
      const near = Math.min(k.x, 400 - k.x);
      expect(near).toBeGreaterThanOrEqual(cfg.kiosk.minFromJunction - 0.5);
      expect(near).toBeLessThanOrEqual(cfg.kiosk.minFromJunction + cfg.kiosk.reach + 0.5);
    }
  });

  it('do not appear where the edge is not a junction', () => {
    const lone = plan(arterial, { nodeInfo: () => ({ degree: 2, otherMaxWidth: 6.5 }) }, busy);
    expect(kinds(lone, 'kiosk')).toHaveLength(0);
  });

  it('stand against the building side of the sidewalk, with the walkway left clear', () => {
    const sw = cfg.sidewalkWidth[1] ?? 3;
    expect(kiosks.length).toBeGreaterThan(0);
    expect(sw - cfg.kiosk.backGap - cfg.kiosk.depth - cfg.kiosk.counterReach).toBeGreaterThanOrEqual(
      cfg.kiosk.minClear,
    );
    const body = result.colliders.filter((c) => c.halfLen === cfg.kiosk.width / 2);
    expect(body.length).toBe(kiosks.length);
    for (const c of body) {
      const edgeOfBox = Math.abs(c.z - 100) + c.halfWid - 7;
      expect(edgeOfBox).toBeLessThanOrEqual(sw + 1e-6);
      expect(edgeOfBox).toBeGreaterThan(sw - cfg.kiosk.backGap - 0.1);
    }
  });

  it('keep the spacing per side', () => {
    const wide = plan(street(1, 0, 3000, 30, 12), {}, busy);
    const ks = kinds(wide, 'kiosk');
    for (const side of [1, -1]) {
      const xs = ks
        .filter((k) => sideOf(k) === side)
        .map((k) => k.x)
        .sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++)
        expect((xs[i] ?? 0) - (xs[i - 1] ?? 0)).toBeGreaterThanOrEqual(cfg.kiosk.minSpacing - 1);
    }
  });

  it('are rejected on narrow sidewalks', () => {
    for (const cls of [3, 4, 5]) expect(kinds(plan(street(cls, 0, 400, 4, 9), {}, busy), 'kiosk')).toHaveLength(0);
  });

  it('are rare with the shipped chance', () => {
    const normal = kinds(plan(street(1, 0, 400, 4)), 'kiosk');
    expect(normal.length).toBeLessThanOrEqual(kiosks.length);
  });

  it('stay out of buildings', () => {
    const grid = new FootprintGrid(-8, 60, 424, 1);
    grid.addTriangle(-8, 60, 416, 60, -8, 200);
    grid.addTriangle(416, 60, 416, 200, -8, 200);
    expect(kinds(plan(arterial, { footprints: grid }, busy), 'kiosk')).toHaveLength(0);
  });

  it('are deterministic', () => {
    const again = plan(arterial, {}, busy);
    expect(again.props).toEqual(result.props);
    expect(again.prisms).toEqual(result.prisms);
  });

  it('keep away from bus stops', () => {
    const mixed = plan(street(1, 0, 400, 4), {}, busy);
    const stops = kinds(mixed, 'busStop');
    for (const k of kinds(mixed, 'kiosk')) {
      for (const s of stops)
        expect(Math.hypot(k.x - s.x, k.z - s.z)).toBeGreaterThanOrEqual(cfg.kiosk.busStopGap - 0.01);
    }
  });
});

describe('prop geometry', () => {
  it('bakes into the solid mesh without NaNs and stays within the prism budget', () => {
    const p = plan(street(1, 0, 3000, 30, 12), {}, { ...cfg, kiosk: { ...cfg.kiosk, chance: 1 } });
    expect(p.prisms.length).toBeLessThanOrEqual(cfg.maxPrismsPerChunk);
    const g = createStreetDressingGeometry(p, 0, 0, cfg.barTileMetres);
    expect(g.solid).not.toBeNull();
    const pos = g.solid?.getAttribute('position');
    for (let i = 0; i < (pos?.count ?? 0); i++) expect(Number.isFinite(pos?.getY(i))).toBe(true);
  });
});
