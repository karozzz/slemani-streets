import { describe, expect, it } from 'vitest';
import { STREET_DRESSING, StreetDressingSchema } from '../../src/content/streetDressing';
import { insideFootprint } from '../../src/engine/geo/polygon';
import { Physics } from '../../src/engine/physics/Physics';
import { createStreetDressingGeometry } from '../../src/game/factories/createStreetDressingGeometry';
import { DressingColliders } from '../../src/game/systems/DressingColliders';
import {
  FootprintGrid,
  Path,
  SYNTHETIC_NODE_MIN,
  WALK_PEDESTRIAN,
  WALK_SIDEWALK,
  chainPieces,
  hash32,
  junctionTrim,
  layoutLot,
  medianHalfWidth,
  mulberry32,
  offsetPolyline,
  planChunkDressing,
  streetInFront,
  pointsOf,
  type DressEdge,
  type DressWalk,
  type DressingPlan,
  type PlanInput,
} from '../../src/game/world/dressingPlacement';

const cfg = STREET_DRESSING;
const CHUNK = { originX: 0, originZ: 0, size: 256 };

function line(x0: number, x1: number, z: number, y: number, step: number): Float32Array {
  const out: number[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += step) out.push(x, y, z);
  return Float32Array.from(out);
}

function edge(over: Partial<DressEdge> & { points: Float32Array }): DressEdge {
  return { id: 1, a: 10, b: 11, lanes: 2, width: 16, cls: 1, ...over };
}

function input(over: Partial<PlanInput>): PlanInput {
  return {
    key: '0_0',
    originX: 0,
    originZ: 0,
    chunkSize: 256,
    edges: [],
    nearbyEdges: [],
    nearbyWalks: [],
    nodeInfo: () => ({ degree: 3, otherMaxWidth: 6.5 }),
    footprints: null,
    config: cfg,
    ...over,
  };
}

/** A straight east-west road at z = 100 with sidewalks on both sides (walk lines at the baked offsets). */
function straightRoad(width: number, cls: number, over: Partial<DressEdge> = {}): { e: DressEdge; walks: DressWalk[] } {
  const sw = cfg.sidewalkWidth[cls] ?? 2;
  const e = edge({ points: line(40, 160, 100, 0.1, 8), width, cls, ...over });
  const walkAt = (z: number): DressWalk => ({ points: line(40, 160, z, 0.25, 6), kind: WALK_SIDEWALK });
  return { e, walks: [walkAt(100 + width / 2 + sw / 2), walkAt(100 - width / 2 - sw / 2)] };
}

describe('street dressing content', () => {
  it('validates and mirrors the baked sidewalk table', () => {
    expect(() => StreetDressingSchema.parse(cfg)).not.toThrow();
    expect(cfg.sidewalkWidth[1]).toBe(3);
    expect(cfg.sidewalkWidth[4]).toBe(1.8);
  });
});

describe('path math', () => {
  it('offsets to the traffic right-hand side (normal −dz, dx)', () => {
    const off = offsetPolyline(pointsOf(line(0, 20, 0, 0, 10)), 3);
    for (const p of off) expect(p.z).toBeCloseTo(3, 6);
    const back = offsetPolyline(pointsOf(line(0, 20, 0, 0, 10)), -3);
    for (const p of back) expect(p.z).toBeCloseTo(-3, 6);
  });

  it('keeps the offset distance across a corner', () => {
    const pts = pointsOf(Float32Array.from([0, 0, 0, 10, 0, 0, 10, 0, 10]));
    const off = offsetPolyline(pts, 2);
    const corner = off[1];
    expect(corner).toBeDefined();
    // Distance from the offset corner to both original segments is the offset.
    expect(Math.abs((corner?.z ?? 0) - 0)).toBeCloseTo(2, 5);
    expect(Math.abs((corner?.x ?? 0) - 10)).toBeCloseTo(2, 5);
  });

  it('samples by arclength with true tangents and heights', () => {
    const path = new Path(pointsOf(Float32Array.from([0, 0, 0, 10, 2, 0, 10, 2, 10])));
    expect(path.length).toBeCloseTo(20, 6);
    const a = path.at(5);
    expect(a.x).toBeCloseTo(5, 6);
    expect(a.y).toBeCloseTo(1, 6);
    expect(a.dx).toBeCloseTo(1, 6);
    const b = path.at(15);
    expect(b.dz).toBeCloseTo(1, 6);
    expect(path.slice(0, 20, 3).length).toBe(8);
  });

  it('splits a path into straight collider pieces within tolerance', () => {
    const straight = pointsOf(line(0, 24, 0, 0, 4));
    expect(chainPieces(straight, 30, 0.12)).toEqual([[0, 6]]);
    expect(chainPieces(straight, 10, 0.12).length).toBeGreaterThan(1);
    const bent = pointsOf(Float32Array.from([0, 0, 0, 4, 0, 0, 8, 0, 0, 8, 0, 4, 8, 0, 8]));
    expect(chainPieces(bent, 30, 0.12)).toEqual([
      [0, 2],
      [2, 4],
    ]);
  });
});

describe('median sizing and junction trimming', () => {
  it('leaves the inner traffic lane clear of the strip', () => {
    for (const [width, lanes] of [
      [14, 2],
      [16, 2],
      [20, 3],
      [24, 3],
    ] as const) {
      const half = medianHalfWidth(width, lanes, cfg.median);
      const laneWidth = width / (2 * lanes);
      expect(half).toBeLessThanOrEqual(cfg.median.maxHalfWidth);
      // Traffic drives lane k at laneWidth × (k + ½) from the centreline; a car is ~1.8 m wide.
      expect(laneWidth / 2 - half).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('opens junctions and ignores in-road splits', () => {
    const info = { degree: 3, otherMaxWidth: 6.5 };
    expect(junctionTrim(SYNTHETIC_NODE_MIN + 4, 128, 128, info, CHUNK, 16, cfg.median)).toBe(0);
    const gap = junctionTrim(7, 128, 128, info, CHUNK, 16, cfg.median);
    expect(gap).toBeCloseTo(cfg.median.junctionGapBase + cfg.median.junctionGapPerWidth * 6.5, 6);
    expect(junctionTrim(7, 128, 128, { degree: 2, otherMaxWidth: 16 }, CHUNK, 16, cfg.median)).toBe(0);
    // Near the chunk border a neighbour's side street may not be loaded yet, so degree 2 is not trusted.
    expect(junctionTrim(7, 5, 128, { degree: 2, otherMaxWidth: 16 }, CHUNK, 16, cfg.median)).toBeGreaterThan(0);
    expect(junctionTrim(7, 128, 128, { degree: 1, otherMaxWidth: 0 }, CHUNK, 16, cfg.median)).toBe(0);
  });
});

function kerbs(plan: DressingPlan, z: number, tol: number): DressingPlan['prisms'] {
  return plan.prisms.filter((p) => Math.abs(p.z0 - z) < tol && Math.abs(p.z1 - z) < tol);
}

describe('median planning', () => {
  const { e } = straightRoad(16, 1);

  it('puts a kerb + fence on the centreline of a wide primary road', () => {
    const plan = planChunkDressing(input({ edges: [e], nearbyEdges: [e] }));
    const centre = kerbs(plan, 100, 0.01);
    expect(centre.length).toBeGreaterThan(5);
    const half = medianHalfWidth(16, 2, cfg.median);
    for (const p of centre) expect(p.half).toBeLessThanOrEqual(half + 1e-9);
    expect(plan.colliders.length).toBeGreaterThan(0);
  });

  it('gives a fenceless median a kerb-high collider, not an invisible fence', () => {
    const bare = { ...cfg, median: { ...cfg.median, fenceChance: 0 } };
    const plan = planChunkDressing(input({ edges: [e], nearbyEdges: [e], config: bare }));
    const centre = plan.colliders.filter((c) => Math.abs(c.z - 100) < 0.01);
    expect(centre.length).toBeGreaterThan(0);
    for (const c of centre) expect(c.y1).toBeLessThan(0.1 + cfg.median.kerbHeight + 0.05);
  });

  it('stops short of real junction ends and keeps traffic lanes clear', () => {
    const plan = planChunkDressing(input({ edges: [e], nearbyEdges: [e] }));
    const gap = cfg.median.junctionGapBase + cfg.median.junctionGapPerWidth * 6.5;
    const centre = kerbs(plan, 100, 0.01);
    const xs = centre.flatMap((p) => [p.x0, p.x1]);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(40 + gap - 0.05);
    expect(Math.max(...xs)).toBeLessThanOrEqual(160 - gap + 0.05);
    for (const c of plan.colliders) {
      if (Math.abs(c.z - 100) > 1) continue;
      const laneInner = 16 / (2 * 2) / 2;
      expect(c.halfWid).toBeLessThan(laneInner - 0.9 + 1e-9);
    }
  });

  it('runs through in-road splits without a gap', () => {
    const split = edge({ points: line(40, 160, 100, 0.1, 8), a: SYNTHETIC_NODE_MIN + 1, b: SYNTHETIC_NODE_MIN + 2 });
    const plan = planChunkDressing(input({ edges: [split], nearbyEdges: [split] }));
    const xs = kerbs(plan, 100, 0.01).flatMap((p) => [p.x0, p.x1]);
    expect(Math.min(...xs)).toBeCloseTo(40, 1);
    expect(Math.max(...xs)).toBeCloseTo(160, 1);
  });

  it('skips narrow roads and short stubs', () => {
    const narrow = straightRoad(11, 2).e;
    expect(planChunkDressing(input({ edges: [narrow], nearbyEdges: [narrow] })).prisms.length).toBe(0);
    const stub = edge({ points: line(40, 60, 100, 0.1, 8) });
    expect(planChunkDressing(input({ edges: [stub], nearbyEdges: [stub] })).colliders.length).toBe(0);
  });

  it('is deterministic per chunk key and varies between chunks', () => {
    const { walks } = straightRoad(16, 1);
    const make = (key: string): DressingPlan =>
      planChunkDressing(input({ key, edges: [e], nearbyEdges: [e], nearbyWalks: walks }));
    expect(JSON.stringify(make('0_0'))).toBe(JSON.stringify(make('0_0')));
    expect(JSON.stringify(make('3_4'))).not.toBe(JSON.stringify(make('0_0')));
  });
});

describe('railings', () => {
  it('stand behind the kerb on sidewalks only and leave gaps', () => {
    const { e, walks } = straightRoad(14, 1);
    const plan = planChunkDressing(input({ edges: [e], nearbyEdges: [e], nearbyWalks: walks }));
    const railZ = [100 + 7 + cfg.railing.edgeOffset, 100 - 7 - cfg.railing.edgeOffset];
    const rail = plan.colliders.filter((c) => railZ.some((z) => Math.abs(c.z - z) < 0.3));
    expect(rail.length).toBeGreaterThan(0);
    // Not everything is fenced: total railing length is a share of the 2 × 120 m of kerb.
    const length = rail.reduce((s, c) => s + 2 * c.halfLen, 0);
    expect(length).toBeLessThan(2 * 120 * 0.9);
    // Without a sidewalk no railing is built.
    const bare = planChunkDressing(input({ edges: [e], nearbyEdges: [e], nearbyWalks: [] }));
    expect(bare.colliders.filter((c) => railZ.some((z) => Math.abs(c.z - z) < 0.3)).length).toBe(0);
  });
});

describe('compound walls', () => {
  const { e, walks } = straightRoad(6.5, 4, { lanes: 1 });
  const wallZ = 100 + 6.5 / 2 + 1.8 + cfg.wall.outerOffset;
  const wallsOn = (plan: DressingPlan, z: number): DressingPlan['prisms'] =>
    plan.prisms.filter((p) => Math.abs(p.z0 - z) < 0.05 && Math.abs(p.z1 - z) < 0.05 && p.height > 0.9);

  it('line the outer edge of the sidewalk in front of free ground', () => {
    const grid = new FootprintGrid(-8, -8, 272, 1);
    const plan = planChunkDressing(
      input({ edges: [e], nearbyEdges: [e], nearbyWalks: walks, footprints: grid, key: '0_0' }),
    );
    expect(wallsOn(plan, wallZ).length + wallsOn(plan, 200 - wallZ).length).toBeGreaterThan(4);
    for (const p of plan.prisms) {
      // Nothing may stand on the carriageway (±3.25 m of the centreline) or the sidewalk it serves.
      if (p.height < 0.5) continue;
      const nearRoad = Math.abs(p.z0 - 100) < 3.25 + 1.8 - 0.05 && Math.abs(p.z1 - 100) < 3.25 + 1.8 - 0.05;
      expect(nearRoad).toBe(false);
    }
  });

  it('keep out of buildings and their yards', () => {
    const grid = new FootprintGrid(-8, -8, 272, 1);
    // A building right behind the +z wall line between x = 70 and 130.
    grid.addTriangle(70, wallZ + 0.3, 130, wallZ + 0.3, 70, wallZ + 12);
    grid.addTriangle(130, wallZ + 0.3, 130, wallZ + 12, 70, wallZ + 12);
    const plan = planChunkDressing(
      input({ edges: [e], nearbyEdges: [e], nearbyWalks: walks, footprints: grid, key: '0_0' }),
    );
    const blocked = plan.prisms.filter(
      (p) => p.z0 > 100 && Math.abs(p.z0 - wallZ) < 0.6 && p.x0 > 72 && p.x1 < 128 && p.height > 0.9,
    );
    expect(blocked.length).toBe(0);
  });

  it('need a sidewalk and are skipped when no footprint data exists', () => {
    const grid = new FootprintGrid(-8, -8, 272, 1);
    const none = planChunkDressing(input({ edges: [e], nearbyEdges: [e], nearbyWalks: [], footprints: grid }));
    expect(none.prisms.length).toBe(0);
    const noGrid = planChunkDressing(input({ edges: [e], nearbyEdges: [e], nearbyWalks: walks, footprints: null }));
    expect(noGrid.prisms.length).toBe(0);
  });

  it('stay clear of other carriageways crossing their line', () => {
    const grid = new FootprintGrid(-8, -8, 272, 1);
    const cross = edge({
      id: 2,
      a: 20,
      b: 21,
      width: 6.5,
      cls: 4,
      points: Float32Array.from([100, 0.1, 40, 100, 0.1, 160]),
    });
    const plan = planChunkDressing(
      input({ edges: [e], nearbyEdges: [e, cross], nearbyWalks: walks, footprints: grid, key: '0_0' }),
    );
    const onCross = plan.prisms.filter(
      (p) => p.height > 0.9 && Math.abs((p.x0 + p.x1) / 2 - 100) < 3.25 && Math.abs(p.z0 - 100) > 3,
    );
    expect(onCross.length).toBe(0);
  });

  it('lay out at most one gate per lot, inside the lot', () => {
    const rnd = mulberry32(7);
    let gates = 0;
    for (let i = 0; i < 200; i++) {
      const len = 8 + rnd() * 20;
      const spans = layoutLot(len, cfg.wall, rnd);
      expect(spans[0]?.from).toBe(0);
      expect(spans[spans.length - 1]?.to).toBeCloseTo(len, 9);
      for (let k = 1; k < spans.length; k++) expect(spans[k]?.from).toBeCloseTo(spans[k - 1]?.to ?? -1, 9);
      const g = spans.filter((s) => s.kind !== 'wall');
      expect(g.length).toBeLessThanOrEqual(1);
      gates += g.length;
    }
    expect(gates).toBeGreaterThan(120);
  });
});

describe('bollards', () => {
  it('stand in rows with an open centre at pedestrian street ends beside a road', () => {
    const road = edge({ points: line(0, 120, 100, 0.1, 8), width: 8, cls: 3, lanes: 1 });
    const walk: DressWalk = {
      points: Float32Array.from([60, 0.2, 104, 60, 0.2, 140, 60, 0.2, 180]),
      kind: WALK_PEDESTRIAN,
    };
    const plan = planChunkDressing(input({ edges: [], nearbyEdges: [road], nearbyWalks: [walk] }));
    const row = plan.cylinders.filter((c) => c.band !== null && Math.abs(c.z - 105.2) < 0.01);
    expect(row.length).toBe(cfg.bollard.perRow);
    // Even count: no bollard on the street's centre line.
    for (const c of row) expect(Math.abs(c.x - 60)).toBeGreaterThan(0.5);
    const xs = row.map((c) => c.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect((xs[i] ?? 0) - (xs[i - 1] ?? 0)).toBeCloseTo(cfg.bollard.spacing, 6);
  });
});

describe('footprint raster', () => {
  it('addPolygon marks exactly the cells insideFootprint accepts, for random concave outlines', () => {
    let seed = 7;
    const rnd = (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let round = 0; round < 40; round++) {
      const n = 3 + Math.floor(rnd() * 9);
      const poly: [number, number][] = [];
      for (let k = 0; k < n; k++) {
        const a = ((k + rnd() * 0.8) / n) * Math.PI * 2;
        const r = 6 + rnd() * 24;
        poly.push([40 + Math.cos(a) * r, 40 + Math.sin(a) * r]);
      }
      const margin = round % 3 === 0 ? 0 : rnd() * 6;
      const g = new FootprintGrid(0, 0, 80, 1.3);
      g.addPolygon(poly, margin);
      for (let j = 0; j < 61; j++) {
        for (let i = 0; i < 61; i++) {
          const x = (i + 0.5) * 1.3;
          const z = (j + 0.5) * 1.3;
          expect(g.blocked(x, z)).toBe(insideFootprint(x, z, poly, margin));
        }
      }
    }
  });

  it('marks triangle interiors and corners only', () => {
    const g = new FootprintGrid(0, 0, 20, 1);
    g.addTriangle(2, 2, 10, 2, 2, 10);
    expect(g.blocked(3, 3)).toBe(true);
    expect(g.blocked(9, 9)).toBe(false);
    expect(g.blocked(-5, 3)).toBe(false);
  });

  it('blocks a landmark footprint grown by its margin, concave notch left free', () => {
    const g = new FootprintGrid(0, 0, 20, 1);
    g.addPolygon(
      [
        [4, 4],
        [14, 4],
        [14, 14],
        [9, 14],
        [9, 8],
        [4, 8],
      ],
      1,
    );
    expect(g.blocked(5, 5)).toBe(true);
    expect(g.blocked(14.6, 10)).toBe(true);
    expect(g.blocked(16.5, 10)).toBe(false);
    expect(g.blocked(5, 12)).toBe(false);
  });
});

describe('geometry factory', () => {
  it('bakes chunk-relative flat-shaded geometry with uvs on the bar panels', () => {
    const { e, walks } = straightRoad(16, 1);
    const plan = planChunkDressing(input({ edges: [e], nearbyEdges: [e], nearbyWalks: walks }));
    const { solid, bars } = createStreetDressingGeometry(plan, 0, 0, cfg.barTileMetres);
    expect(solid).not.toBeNull();
    expect(bars).not.toBeNull();
    const pos = solid?.getAttribute('position');
    const nrm = solid?.getAttribute('normal');
    expect(pos?.count).toBeGreaterThan(100);
    expect(pos?.count ? pos.count % 3 : 1).toBe(0);
    for (let i = 0; i < (nrm?.count ?? 0); i += 7) {
      expect(Math.hypot(nrm?.getX(i) ?? 0, nrm?.getY(i) ?? 0, nrm?.getZ(i) ?? 0)).toBeCloseTo(1, 4);
    }
    expect(bars?.getAttribute('uv').count).toBe(bars?.getAttribute('position').count);
    const shifted = createStreetDressingGeometry(plan, 100, 50, cfg.barTileMetres);
    expect(shifted.solid?.getAttribute('position').getX(0)).toBeCloseTo((pos?.getX(0) ?? 0) - 100, 4);
    expect(shifted.solid?.getAttribute('position').getZ(0)).toBeCloseTo((pos?.getZ(0) ?? 0) - 50, 4);
  });

  it('produces nothing for an empty plan', () => {
    const empty = createStreetDressingGeometry(planChunkDressing(input({})), 0, 0, 0.5);
    expect(empty.solid).toBeNull();
    expect(empty.bars).toBeNull();
  });
});

describe('dressing colliders', () => {
  it('orient boxes along their direction and stream by distance', async () => {
    const physics = await Physics.create();
    const colliders = new DressingColliders(physics, 256, 220, 330, 40);
    // A wall 10 m long along +z, 0.4 m thick, centred at (100, 0, 100) → chunk 0_0 centre is (128, 128).
    colliders.set('0_0', [{ x: 100, z: 100, y0: -1, y1: 2, dx: 0, dz: 1, halfLen: 5, halfWid: 0.2 }]);
    expect(colliders.isBuilt('0_0')).toBe(false);
    colliders.update(1, 150, 150);
    expect(colliders.isBuilt('0_0')).toBe(true);
    physics.world.step();
    expect(physics.castRay({ x: 90, y: 0.5, z: 100 }, { x: 1, y: 0, z: 0 }, 50)).toBeCloseTo(9.8, 3);
    expect(physics.castRay({ x: 100, y: 0.5, z: 80 }, { x: 0, y: 0, z: 1 }, 50)).toBeCloseTo(15, 3);
    // Off the end of the wall a ray along x misses.
    expect(physics.castRay({ x: 90, y: 0.5, z: 110 }, { x: 1, y: 0, z: 0 }, 50)).toBeNull();
    colliders.update(1, 2000, 2000);
    expect(colliders.isBuilt('0_0')).toBe(false);
    physics.world.step();
    expect(physics.castRay({ x: 90, y: 0.5, z: 100 }, { x: 1, y: 0, z: 0 }, 50)).toBeNull();
  });

  it('spreads a chunk over several updates and primes everything at once', async () => {
    const physics = await Physics.create();
    const colliders = new DressingColliders(physics, 256, 220, 330, 40);
    const boxes = Array.from({ length: 100 }, (_, i) => ({
      x: 10 + i,
      z: 100,
      y0: 0,
      y1: 1,
      dx: 1,
      dz: 0,
      halfLen: 0.4,
      halfWid: 0.1,
    }));
    colliders.set('0_0', boxes);
    colliders.update(1, 128, 128);
    expect(colliders.colliderCount).toBe(40);
    expect(colliders.isBuilt('0_0')).toBe(false);
    colliders.update(0.01, 128, 128);
    colliders.update(0.01, 128, 128);
    expect(colliders.colliderCount).toBe(100);
    expect(colliders.isBuilt('0_0')).toBe(true);
    colliders.remove('0_0');
    expect(colliders.colliderCount).toBe(0);
    colliders.set('0_0', boxes);
    colliders.prime(128, 128);
    expect(colliders.colliderCount).toBe(100);
  });

  it('rotates a diagonal box with its direction', async () => {
    const physics = await Physics.create();
    const colliders = new DressingColliders(physics, 256, 220, 330, 40);
    const s = Math.SQRT1_2;
    colliders.set('0_0', [{ x: 100, z: 100, y0: -1, y1: 2, dx: s, dz: s, halfLen: 10, halfWid: 0.1 }]);
    colliders.prime(128, 128);
    physics.world.step();
    // The wall runs from (93, 93) to (107, 107); a ray along +x at z = 100 meets it at x = 100 − 0.1·√2.
    const hit = physics.castRay({ x: 80, y: 0.5, z: 100 }, { x: 1, y: 0, z: 0 }, 50);
    expect(hit).not.toBeNull();
    expect(80 + (hit ?? 0)).toBeCloseTo(100 - 0.1 * Math.SQRT2, 2);
  });
});

describe('hash', () => {
  it('is stable', () => {
    expect(hash32('0_0')).toBe(hash32('0_0'));
    expect(hash32('0_0')).not.toBe(hash32('0_1'));
  });
});

describe('streetInFront box rejection', () => {
  it('finds the same street height as testing every segment', () => {
    let seed = 11;
    const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const edges = Array.from({ length: 12 }, (_, id) => {
      const pts: number[] = [];
      let x = rnd() * 200;
      let z = rnd() * 200;
      for (let i = 0; i < 6; i++) {
        pts.push(x, rnd() * 5, z);
        x += rnd() * 40 - 10;
        z += rnd() * 40 - 10;
      }
      return { id, a: 0, b: 1, points: Float32Array.from(pts), lanes: 2, width: 6, cls: 0 } as DressEdge;
    });
    const naive = (x: number, z: number, nx: number, nz: number, reach: number): number | null => {
      let best = reach;
      let height: number | null = null;
      for (const e of edges) {
        const p = e.points;
        for (let i = 0; i + 5 < p.length; i += 3) {
          const dx = (p[i + 3] ?? 0) - (p[i] ?? 0);
          const dz = (p[i + 5] ?? 0) - (p[i + 2] ?? 0);
          const k = Math.max(
            0,
            Math.min(1, ((x - (p[i] ?? 0)) * dx + (z - (p[i + 2] ?? 0)) * dz) / (dx * dx + dz * dz || 1)),
          );
          const px = (p[i] ?? 0) + dx * k - x;
          const pz = (p[i + 2] ?? 0) + dz * k - z;
          const d = Math.hypot(px, pz);
          if (d < best && px * nx + pz * nz > d * 0.6) {
            best = d;
            height = (p[i + 1] ?? 0) + ((p[i + 4] ?? 0) - (p[i + 1] ?? 0)) * k;
          }
        }
      }
      return height;
    };
    for (let k = 0; k < 400; k++) {
      const a = rnd() * Math.PI * 2;
      const x = rnd() * 250;
      const z = rnd() * 250;
      expect(streetInFront(x, z, Math.cos(a), Math.sin(a), edges, 15)).toBe(naive(x, z, Math.cos(a), Math.sin(a), 15));
    }
  });
});
