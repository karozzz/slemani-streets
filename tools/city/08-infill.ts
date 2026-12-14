import { GroundClass } from '../../src/engine/streaming/ChunkFormat.ts';
import type { Building, Features, Road } from './04-normalize.ts';
import { hash32, ringsBBox, type Rect, type XZ } from './lib/geom.ts';

/**
 * Step 08 — procedural infill (handoff §8.5). OSM/Overture building coverage in Slemani is incomplete, so empty
 * road frontage is filled with plausible row buildings (shared walls, 1–4 floors, deeper in the old core) that
 * never overlap real footprints, roads, sidewalks, parks or water. Infill buildings carry source = 'infill'.
 */

const CELL = 1.5;
const FRONTAGE_CLASSES = new Set([
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'unclassified',
  'living_street',
  'trunk',
]);
const SIDEWALK: Record<string, number> = {
  trunk: 3,
  primary: 3,
  secondary: 3,
  tertiary: 2.5,
  unclassified: 2,
  residential: 1.8,
  living_street: 1.5,
};
const NO_BUILD = new Set<number>([
  GroundClass.grass,
  GroundClass.trees,
  GroundClass.water,
  GroundClass.paved,
  GroundClass.farmland,
]);

export class Occupancy {
  readonly cols: number;
  readonly rows: number;
  readonly cells: Uint8Array;

  constructor(readonly bounds: Rect) {
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / CELL);
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / CELL);
    this.cells = new Uint8Array(this.cols * this.rows);
  }

  private idx(x: number, z: number): number {
    const c = Math.floor((x - this.bounds.minX) / CELL);
    const r = Math.floor((z - this.bounds.minZ) / CELL);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  /** Scanline-fills a polygon (even-odd over all rings). */
  fillPolygon(rings: readonly (readonly XZ[])[]): void {
    const box = ringsBBox(rings);
    const r0 = Math.max(0, Math.floor((box.minZ - this.bounds.minZ) / CELL));
    const r1 = Math.min(this.rows - 1, Math.floor((box.maxZ - this.bounds.minZ) / CELL));
    for (let r = r0; r <= r1; r++) {
      const z = this.bounds.minZ + (r + 0.5) * CELL;
      const xs: number[] = [];
      for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i] as XZ;
          const b = ring[j] as XZ;
          if (a[1] > z !== b[1] > z) xs.push(a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.floor(((xs[k] as number) - this.bounds.minX) / CELL));
        const c1 = Math.min(this.cols - 1, Math.floor(((xs[k + 1] as number) - this.bounds.minX) / CELL));
        for (let c = c0; c <= c1; c++) this.cells[r * this.cols + c] = 1;
      }
    }
  }

  /** Marks a thick polyline (roads incl. sidewalks). */
  fillLine(points: readonly XZ[], halfWidth: number): void {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i] as XZ;
      const b = points[i + 1] as XZ;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const nx = (-dz / len) * halfWidth;
      const nz = (dx / len) * halfWidth;
      this.fillPolygon([
        [
          [a[0] + nx, a[1] + nz],
          [b[0] + nx, b[1] + nz],
          [b[0] - nx, b[1] - nz],
          [a[0] - nx, a[1] - nz],
        ],
      ]);
    }
  }

  isFreeAt(x: number, z: number): boolean {
    const i = this.idx(x, z);
    return i >= 0 && this.cells[i] === 0;
  }

  isFree(poly: readonly XZ[]): boolean {
    const box = ringsBBox([poly]);
    for (let z = box.minZ + CELL / 2; z < box.maxZ; z += CELL) {
      for (let x = box.minX + CELL / 2; x < box.maxX; x += CELL) {
        if (!insideConvex(x, z, poly)) continue;
        const i = this.idx(x, z);
        if (i < 0 || this.cells[i] === 1) return false;
      }
    }
    return true;
  }
}

function insideConvex(x: number, z: number, poly: readonly XZ[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as XZ;
    const b = poly[(i + 1) % poly.length] as XZ;
    const cross = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (cross !== 0) {
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) return false;
    }
  }
  return true;
}

function roadLength(r: Road): number {
  let l = 0;
  for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1] as XZ;
    const b = r.points[i] as XZ;
    l += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return l;
}

/** Occupancy of buildings and roads (+ sidewalks); `blockParks` also blocks parks/water/plazas. */
export function buildOccupancy(features: Features, bounds: Rect, blockParks: boolean): Occupancy {
  const occ = new Occupancy(bounds);
  for (const b of features.buildings) occ.fillPolygon(b.rings);
  if (blockParks)
    for (const a of features.areas) if (a.ground !== null && NO_BUILD.has(a.ground)) occ.fillPolygon(a.rings);
  for (const r of features.roads) occ.fillLine(r.points, r.width / 2 + (SIDEWALK[r.cls] ?? 0.5) + 0.3);
  return occ;
}

export function infill(features: Features, bounds: Rect, log: (m: string) => void): Building[] {
  const occ = buildOccupancy(features, bounds, true);

  const out: Building[] = [];
  for (const road of features.roads) {
    if (!FRONTAGE_CLASSES.has(road.cls) || road.subclass !== null || road.tunnel || road.bridge) continue;
    if (roadLength(road) < 20) continue;
    const setback = road.width / 2 + (SIDEWALK[road.cls] ?? 1.5) + 0.4;
    let rnd = hash32(road.id);
    const next = (): number => {
      rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0;
      return rnd / 4294967296;
    };
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i] as XZ;
      const b = road.points[i + 1] as XZ;
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segLen < 8) continue;
      const tx = (b[0] - a[0]) / segLen;
      const tz = (b[1] - a[1]) / segLen;
      for (const side of [1, -1]) {
        const nx = -tz * side;
        const nz = tx * side;
        let s = 2 + next() * 3;
        while (s < segLen - 6) {
          const front = 7 + next() * 8;
          const depth = 10 + next() * 12;
          const end = Math.min(segLen - 1, s + front);
          const p0: XZ = [a[0] + tx * s + nx * setback, a[1] + tz * s + nz * setback];
          const p1: XZ = [a[0] + tx * end + nx * setback, a[1] + tz * end + nz * setback];
          const p2: XZ = [p1[0] + nx * depth, p1[1] + nz * depth];
          const p3: XZ = [p0[0] + nx * depth, p0[1] + nz * depth];
          const poly: XZ[] = [p0, p1, p2, p3];
          if (occ.isFree(poly)) {
            occ.fillPolygon([poly]);
            const id = `infill_${road.id}_${i}_${side}_${Math.round(s)}`;
            const centre = Math.hypot((p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2);
            const h = hash32(id);
            const maxFloors = centre < 700 ? 3 : road.cls === 'primary' || road.cls === 'secondary' ? 5 : 3;
            const floors = 1 + (h % maxFloors);
            out.push({
              id,
              rings: [[...poly, p0]],
              height: null,
              floors: floors + (h % 7 === 0 ? 1 : 0),
              names: { primary: null, all: [], ckb: null, en: null },
              source: 'infill',
              cls: road.cls === 'primary' || road.cls === 'secondary' || centre < 700 ? 'commercial' : 'house',
            });
            s = end + (next() < 0.65 ? 0 : 1 + next() * 3);
          } else {
            s += 3;
          }
        }
      }
    }
  }
  log(`08 infill: ${out.length} frontage buildings added where map data has gaps`);
  return out;
}
