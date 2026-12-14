import { describe, expect, it } from 'vitest';
import { STREET_SURFACES, JunctionLookSchema } from '../../src/content/streetSurfaces';
import {
  SYNTHETIC_NODE_BASE,
  chunkKeyOf,
  crossingsOf,
  junctionNodesByOwner,
  layoutJunction,
  markingsMesh,
  roadLift,
  surfaceMesh,
  type EdgeInput,
  type JunctionLayout,
  type Vec2,
} from '../../src/game/world/junctionGeometry';
import { RANK } from '../../tools/city/06-roads';
import { RoadClassCode } from '../../src/engine/nav/NavData';

const LOOK = STREET_SURFACES.junctions;

/** An edge leaving `node` at the origin along `deg` (math angle on the x, z plane), `length` metres long. */
function arm(id: number, deg: number, width: number, cls: number, length = 60, node = 1): EdgeInput {
  const a = (deg * Math.PI) / 180;
  const pts: number[] = [];
  for (let s = 0; s <= length; s += 6) pts.push(Math.cos(a) * s, 0, Math.sin(a) * s);
  return { id, a: node, b: 100 + id, cls, width, points: pts };
}

function inside(poly: readonly Vec2[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i] as Vec2;
    const [xj, zj] = poly[j] as Vec2;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function area(poly: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Vec2;
    const q = poly[(i + 1) % poly.length] as Vec2;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function layout(edges: EdgeInput[]): JunctionLayout {
  const l = layoutJunction(1, edges, LOOK);
  if (!l) throw new Error('no junction');
  return l;
}

/** Polygon vertices as angles around the node must increase monotonically (star-shaped, no folds). */
function isStarShaped(l: JunctionLayout): boolean {
  let total = 0;
  const n = l.polygon.length;
  for (let i = 0; i < n; i++) {
    const p = l.polygon[i] as Vec2;
    const q = l.polygon[(i + 1) % n] as Vec2;
    const d = Math.atan2(q[1] - l.z, q[0] - l.x) - Math.atan2(p[1] - l.z, p[0] - l.x);
    const wrapped = Math.atan2(Math.sin(d), Math.cos(d));
    if (wrapped <= 0) return false;
    total += wrapped;
  }
  return Math.abs(total - Math.PI * 2) < 1e-6;
}

describe('junction look config', () => {
  it('validates and mirrors the ribbon lifts of the road bake', () => {
    expect(JunctionLookSchema.safeParse(LOOK).success).toBe(true);
    for (const [name, code] of Object.entries(RoadClassCode)) {
      expect(roadLift(code)).toBeCloseTo(0.1 + (RANK[name] ?? 0) * 0.008, 9);
    }
  });
});

describe('4-way junction', () => {
  const l = layout([arm(1, 0, 10, 2), arm(2, 90, 10, 2), arm(3, 180, 10, 2), arm(4, 270, 10, 2)]);

  it('has a star-shaped outline that contains the node', () => {
    expect(l.arms).toHaveLength(4);
    expect(inside(l.polygon, l.x, l.z)).toBe(true);
    expect(isStarShaped(l)).toBe(true);
  });

  it('puts the rounded corners at the curb radius', () => {
    // Borders meet at (5, 5); a 5 m radius touches them 5 m further out, at (10, 5) and (5, 10).
    const has = (x: number, z: number): boolean => l.polygon.some((p) => Math.hypot(p[0] - x, p[1] - z) < 1e-6);
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) {
        expect(has(10 * sx, 5 * sz)).toBe(true);
        expect(has(5 * sx, 10 * sz)).toBe(true);
      }
    }
    // The rounding keeps the surface off the sharp corner and no further out than the tangent points.
    for (const p of l.polygon) {
      expect(Math.max(Math.abs(p[0]), Math.abs(p[1]))).toBeLessThanOrEqual(10 + 1e-6);
      // Rounded: nothing reaches the sharp corner (5, 5); the arc passes about 2.07 m from it.
      expect(Math.hypot(Math.abs(p[0]) - 5, Math.abs(p[1]) - 5)).toBeGreaterThan(2);
    }
    expect(area(l.polygon)).toBeGreaterThan(100);
    expect(area(l.polygon)).toBeLessThan(400);
  });

  it('puts the crosswalk beyond the surface, across the carriageway, perpendicular to the approach', () => {
    for (const a of l.arms) {
      expect(a.mouth).toBeCloseTo(10, 6);
      const cw = a.crosswalk;
      expect(cw).not.toBeNull();
      if (!cw) continue;
      const depth = (cw.x - l.x) * a.dirX + (cw.z - l.z) * a.dirZ;
      const lateral = (cw.x - l.x) * -a.dirZ + (cw.z - l.z) * a.dirX;
      expect(depth).toBeCloseTo(a.mouth + LOOK.crosswalk.setback + LOOK.crosswalk.length / 2, 6);
      expect(lateral).toBeCloseTo(0, 6);
      expect(inside(l.polygon, cw.x, cw.z)).toBe(false);
      // Bars run along the road, side by side across it, symmetric about the axis and inside the curbs.
      expect(cw.dirX * a.dirX + cw.dirZ * a.dirZ).toBeCloseTo(1, 6);
      expect(cw.bars.length).toBeGreaterThanOrEqual(8);
      const first = cw.bars[0] as number;
      const last = cw.bars[cw.bars.length - 1] as number;
      expect(first + last).toBeCloseTo(0, 9);
      expect(Math.abs(first) + cw.barWidth / 2).toBeLessThanOrEqual(a.halfWidth - LOOK.crosswalk.edgeMargin + 1e-9);
      expect((cw.bars[1] as number) - first).toBeCloseTo(LOOK.crosswalk.barWidth + LOOK.crosswalk.barGap, 9);
    }
    const crossings = crossingsOf(l);
    expect(crossings).toHaveLength(4);
    for (const c of crossings) {
      const a = l.arms.find(
        (x) =>
          Math.abs((c.x - l.x) * x.dirZ - (c.z - l.z) * x.dirX) < 1e-6 &&
          (c.x - l.x) * x.dirX + (c.z - l.z) * x.dirZ > 0,
      );
      expect(a).toBeDefined();
      if (a) expect(c.dirX * a.dirX + c.dirZ * a.dirZ).toBeCloseTo(0, 9);
    }
  });

  it('paints the stop line on the right-hand (incoming) half, before the crosswalk', () => {
    const east = l.arms.find((a) => a.dirX > 0.99);
    expect(east?.dirX).toBeCloseTo(1, 9);
    const sl = east?.stopLine;
    const cw = east?.crosswalk;
    expect(sl && cw).toBeTruthy();
    if (!sl || !cw || !east) return;
    // Vehicles arrive heading -x; their right hand is -z (z is south, so north).
    expect(sl.from).toBeLessThan(0);
    expect(sl.to).toBeLessThan(0);
    expect(sl.from).toBeCloseTo(-(east.halfWidth - LOOK.stopLine.edgeMargin), 9);
    expect(sl.to).toBeCloseTo(-LOOK.stopLine.centreMargin, 9);
    const crosswalkEnd = cw.x + cw.length / 2;
    expect(sl.x).toBeCloseTo(crosswalkEnd + LOOK.stopLine.gap + sl.width / 2, 6);
    // The painted quads sit at z in [from, to] < 0 on the east arm: the north half, a driver's right when heading west.
    const m = markingsMesh([{ ...l, arms: [east] }], () => 0, LOOK);
    const line = [] as number[];
    for (let k = 0; k < m.positions.length / 3; k++) {
      if (Math.abs((m.positions[k * 3] as number) - sl.x) <= sl.width / 2 + 1e-9)
        line.push(m.positions[k * 3 + 2] as number);
    }
    expect(line.length).toBeGreaterThan(0);
    expect(Math.max(...line)).toBeLessThanOrEqual(0);
    expect(Math.min(...line)).toBeCloseTo(sl.from, 9);
  });
});

describe('T junction', () => {
  const l = layout([arm(1, 0, 14, 1), arm(2, 180, 14, 1), arm(3, 90, 6.5, 4)]);

  it('keeps the through road border straight and contains the node', () => {
    expect(isStarShaped(l)).toBe(true);
    expect(inside(l.polygon, l.x, l.z)).toBe(true);
    // Stem is at +z: nothing leaks past the through road's far border at z = -7.
    for (const p of l.polygon) expect(p[1]).toBeGreaterThanOrEqual(-7 - 1e-6);
    expect(l.polygon.some((p) => Math.abs(p[1] + 7) < 1e-6)).toBe(true);
  });

  it('flares the side street mouth past the through road and puts its crosswalk beyond that', () => {
    const stem = l.arms.find((a) => a.edge === 3);
    expect(stem?.mouth).toBeGreaterThan(7);
    const cw = stem?.crosswalk;
    expect(cw).not.toBeNull();
    if (!cw || !stem) return;
    expect(Math.abs(cw.x)).toBeLessThan(1e-6);
    expect(cw.z).toBeGreaterThan(stem.mouth);
    expect(Math.abs(cw.dirX)).toBeLessThan(1e-6);
    for (const bar of cw.bars) expect(Math.abs(bar) + cw.barWidth / 2).toBeLessThanOrEqual(3.25);
  });
});

describe('Y junction', () => {
  const l = layout([arm(1, 0, 11, 2), arm(2, 125, 11, 2), arm(3, 235, 8, 3)]);

  it('is a closed star-shaped outline around the node with rounded corners', () => {
    expect(isStarShaped(l)).toBe(true);
    expect(inside(l.polygon, l.x, l.z)).toBe(true);
    expect(area(l.polygon)).toBeGreaterThan(60);
    for (const p of l.polygon) expect(Math.hypot(p[0], p[1])).toBeLessThan(40);
  });

  it('keeps every arm inside its own surface mouth', () => {
    for (const a of l.arms) {
      expect(a.mouth).toBeGreaterThan(a.halfWidth * 0.9);
      const edge = a.edge;
      expect(edge).toBeGreaterThan(0);
    }
  });
});

describe('arm filtering and markings gates', () => {
  it('ignores two-arm nodes and merges nearly parallel arms', () => {
    expect(layoutJunction(1, [arm(1, 0, 10, 2), arm(2, 180, 10, 2)], LOOK)).toBeNull();
    expect(layoutJunction(1, [arm(1, 0, 10, 2), arm(2, 3, 10, 2), arm(3, 180, 10, 2)], LOOK)).toBeNull();
  });

  it('draws no crosswalks where only minor streets meet, but does where an arterial is involved', () => {
    const minor = layout([arm(1, 0, 6.5, 4), arm(2, 90, 6.5, 4), arm(3, 180, 6.5, 4)]);
    expect(minor.arms.every((a) => a.crosswalk === null && a.stopLine === null)).toBe(true);
    const mixed = layout([arm(1, 0, 8, 3), arm(2, 90, 6.5, 4), arm(3, 180, 8, 3), arm(4, 270, 4, 7)]);
    expect(mixed.arms.find((a) => a.edge === 2)?.crosswalk).not.toBeNull();
    expect(mixed.arms.find((a) => a.edge === 4)?.crosswalk).toBeNull();
  });

  it('skips markings on arms that are too short to hold them', () => {
    const l = layout([arm(1, 0, 10, 2, 20), arm(2, 90, 10, 2), arm(3, 180, 10, 2)]);
    expect(l.arms.find((a) => a.edge === 1)?.crosswalk).toBeNull();
    expect(l.arms.find((a) => a.edge === 2)?.crosswalk).not.toBeNull();
  });
});

describe('degenerate input', () => {
  it('ignores edges with fewer than two points instead of producing NaN', () => {
    const empty: EdgeInput = { id: 9, a: 1, b: 109, cls: 2, width: 10, points: [] };
    const single: EdgeInput = { id: 8, a: 1, b: 108, cls: 2, width: 10, points: [0, 0, 0] };
    const l = layout([arm(1, 0, 10, 2), arm(2, 90, 10, 2), arm(3, 180, 10, 2), empty, single]);
    expect(l.arms).toHaveLength(3);
    expect(Number.isFinite(l.x) && Number.isFinite(l.z)).toBe(true);
    for (const p of l.polygon) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
    const owned = junctionNodesByOwner([empty, single, arm(1, 0, 10, 2), arm(2, 90, 10, 2)], 250, 3);
    expect(owned.size).toBe(0);
  });

  it('tolerates repeated points at the start of an arm', () => {
    const doubled = arm(1, 0, 10, 2);
    const pts = Array.from(doubled.points);
    const repeated: EdgeInput = { ...doubled, points: [...pts.slice(0, 3), ...pts.slice(0, 3), ...pts] };
    const l = layout([repeated, arm(2, 90, 10, 2), arm(3, 180, 10, 2)]);
    const cw = l.arms.find((a) => a.edge === 1)?.crosswalk;
    expect(cw).toBeTruthy();
    expect(Math.hypot(cw?.dirX ?? 0, cw?.dirZ ?? 0)).toBeCloseTo(1, 6);
  });
});

describe('determinism and ownership', () => {
  const edges = [arm(1, 0, 10, 2), arm(2, 90, 10, 2), arm(3, 180, 10, 2), arm(4, 270, 10, 2)];

  it('gives the same layout for any edge order', () => {
    const a = layoutJunction(1, edges, LOOK);
    const b = layoutJunction(1, [...edges].reverse(), LOOK);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(a)).toBe(JSON.stringify(layoutJunction(1, edges, LOOK)));
  });

  it('builds identical meshes twice', () => {
    const l = layout(edges);
    const g = (x: number, z: number): number => 0.01 * x + 0.02 * z;
    expect(surfaceMesh([l], g, LOOK)).toEqual(surfaceMesh([l], g, LOOK));
    expect(markingsMesh([l], g, LOOK)).toEqual(markingsMesh([l], g, LOOK));
  });

  it('gives each node to exactly one chunk, the one holding it', () => {
    const size = 250;
    // Node 7 sits just inside chunk 1_0; its arms are shared with edges whose other ends lie in chunk 0_0.
    const at = (id: number, node: number, cx: number, cz: number, dx: number, dz: number): EdgeInput => ({
      id,
      a: node,
      b: SYNTHETIC_NODE_BASE + id,
      cls: 2,
      width: 10,
      points: [cx, 0, cz, cx + dx * 50, 0, cz + dz * 50],
    });
    const all: EdgeInput[] = [
      at(1, 7, 251, 100, 1, 0),
      at(2, 7, 251, 100, -1, 0),
      at(3, 7, 251, 100, 0, 1),
      at(4, 8, 10, 10, 1, 0),
      at(5, 8, 10, 10, 0, 1),
    ];
    const owned = junctionNodesByOwner(all, size, 3);
    expect(Array.from(owned.keys())).toEqual(['1_0']);
    expect(owned.get('1_0')?.map((n) => n.node)).toEqual([7]);
    expect(chunkKeyOf(251, 100, size)).toBe('1_0');
    // Splitting the edge list across "chunks" (any order) changes nothing.
    expect(junctionNodesByOwner([...all].reverse(), size, 3).get('1_0')?.[0]?.node).toBe(7);
  });
});

describe('meshes', () => {
  const l = layout([arm(1, 0, 10, 2), arm(2, 90, 10, 2), arm(3, 180, 10, 2), arm(4, 270, 10, 2)]);
  const ground = (x: number, z: number): number => 0.02 * x - 0.01 * z + 3;

  it('drapes an upward-facing surface just over the ribbons, flagged near-junction', () => {
    const m = surfaceMesh([l], ground, LOOK);
    expect(m.indices.length).toBeGreaterThan(30);
    const lift = roadLift(2) + LOOK.surfaceLift;
    for (let i = 0; i < m.positions.length / 3; i++) {
      const x = m.positions[i * 3] as number;
      const y = m.positions[i * 3 + 1] as number;
      const z = m.positions[i * 3 + 2] as number;
      expect(y).toBeCloseTo(ground(x, z) + lift, 9);
      expect(m.road[i * 4 + 3]).toBe(1);
    }
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]] as [number, number, number];
      const ux = (m.positions[b * 3] as number) - (m.positions[a * 3] as number);
      const uz = (m.positions[b * 3 + 2] as number) - (m.positions[a * 3 + 2] as number);
      const vx = (m.positions[c * 3] as number) - (m.positions[a * 3] as number);
      const vz = (m.positions[c * 3 + 2] as number) - (m.positions[a * 3 + 2] as number);
      expect(uz * vx - ux * vz).toBeGreaterThan(-1e-9);
    }
  });

  it('shares every vertex between neighbouring surface triangles (no cracks on slopes)', () => {
    const m = surfaceMesh([l], ground, LOOK);
    const edgeUse = new Map<string, number>();
    for (let t = 0; t < m.indices.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const p = m.indices[t + e] as number;
        const q = m.indices[t + ((e + 1) % 3)] as number;
        const key = p < q ? `${p}_${q}` : `${q}_${p}`;
        edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
      }
    }
    // A closed fan: interior edges are used by exactly two triangles, only the outline by one.
    let boundary = 0;
    for (const n of edgeUse.values()) {
      expect(n).toBeLessThanOrEqual(2);
      if (n === 1) boundary++;
    }
    let rim = 0;
    for (let k = 0; k < l.polygon.length; k++) {
      const p = l.polygon[k] as Vec2;
      const q = l.polygon[(k + 1) % l.polygon.length] as Vec2;
      rim += Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / LOOK.cell));
    }
    expect(boundary).toBe(rim);
  });

  it('builds one quad per bar and stop line piece, above the surface lift', () => {
    const m = markingsMesh([l], ground, LOOK);
    const bars = l.arms.reduce((n, a) => n + (a.crosswalk?.bars.length ?? 0), 0);
    const pieces = l.arms.reduce(
      (n, a) => n + (a.stopLine ? Math.ceil((a.stopLine.to - a.stopLine.from) / LOOK.stopLine.segment) : 0),
      0,
    );
    expect(m.indices.length / 6).toBe(bars + pieces);
    expect(m.road).toHaveLength(0);
    for (let i = 0; i < m.positions.length / 3; i++) {
      const x = m.positions[i * 3] as number;
      const z = m.positions[i * 3 + 2] as number;
      expect(m.positions[i * 3 + 1] as number).toBeCloseTo(ground(x, z) + roadLift(2) + LOOK.markLift, 9);
    }
  });
});
