import { PROP_COLLIDERS } from '../../content/propColliders';
import type { StreetDressingConfig } from '../../content/streetDressing';
import { pickSpecies, TREE_CONTEXT, type TreeSpecies } from '../../content/trees';
import type { Trade } from '../../content/worldSigns';
import type { XZ } from '../../engine/geo/polygon';
import type { NoWeaponZone } from '../combat/noWeaponZones';
import { planClutter, type LightProp } from './streetClutter';
import { planStreetProps } from './streetProps';

/**
 * Pure placement math for street dressing (docs/street-dressing.md): from a chunk's road edges and sidewalk walk
 * paths it plans raised medians with metal fences, pedestrian railings, bollard rows and residential compound walls
 * with gates. No three.js here — the plan is plain data that the geometry factory and the collider streamer consume.
 * Everything is deterministic in the chunk key.
 */

export type Rgb = readonly [number, number, number];

/** Node ids at or above this are splits inside one long road (see tools/city/10-nav.ts), never real junctions. */
export const SYNTHETIC_NODE_MIN = 1_000_000;
/** Walk kind codes (mirrors `WalkKind` in engine/nav/NavData). */
export const WALK_SIDEWALK = 0;
export const WALK_PEDESTRIAN = 2;

export interface PolyPt {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A road centreline as streamed (structurally a `LaneEdge`). */
export interface DressEdge {
  readonly id: number;
  readonly a: number;
  readonly b: number;
  /** World-space xyz triplets. */
  readonly points: Float32Array;
  readonly lanes: number;
  readonly width: number;
  readonly cls: number;
}

export interface DressWalk {
  readonly points: Float32Array;
  readonly kind: number;
}

export interface NodeInfo {
  /** Edges meeting at the node, across every loaded chunk. */
  readonly degree: number;
  /** Widest road at the node other than the asking edge. */
  readonly otherMaxWidth: number;
}

/** Axis-agnostic box between two points on a path; sloped along the path, flat across. */
export interface Prism {
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z1: number;
  readonly half: number;
  readonly height: number;
  /** How far the box reaches below its base line (buries it in sloping ground). */
  readonly below: number;
  readonly top: Rgb;
  readonly side: Rgb;
  readonly capStart: boolean;
  readonly capEnd: boolean;
}

/** Vertical quad textured with iron bars (alpha-tested), from (x0,z0) to (x1,z1). */
export interface Panel {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
  readonly yBottom0: number;
  readonly yBottom1: number;
  readonly height: number;
  readonly color: Rgb;
}

/** Low-poly ellipsoid (shrubs, canopies). */
export interface Blob {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly color: Rgb;
  readonly seed: number;
}

/** Upright prism with `sides` sides (bollards, trunks); `band` paints a stripe near the top. */
export interface Cylinder {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly sides: number;
  readonly color: Rgb;
  readonly band: Rgb | null;
}

/** Oriented cuboid collider; (dx, dz) is the unit direction of its long axis. */
export interface ColliderBox {
  readonly x: number;
  readonly z: number;
  readonly y0: number;
  readonly y1: number;
  readonly dx: number;
  readonly dz: number;
  readonly halfLen: number;
  readonly halfWid: number;
  /** A vertical cylinder of radius `halfWid` instead (poles, trunks); `dx`, `dz`, `halfLen` are ignored. */
  readonly round?: boolean;
  /** Metal (lamp and power poles, fences, railings): a hard car hit throws sparks. */
  readonly metal?: boolean;
}

/** A placed street prop, for tests and verification tooling (the geometry itself is in the lists of the plan). */
export interface PlacedProp {
  readonly kind: 'busStop' | 'kiosk';
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Unit direction along the street. */
  readonly dx: number;
  readonly dz: number;
}

/** Upright poster quad on a wall face: centre (x, y, z), facing unit (nx, nz) toward the street. */
export interface Poster {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
}

/** A sign board quad (shop sign or billboard) facing the street along (nx, nz); `item` is its atlas entry. */
export interface WorldSign extends Poster {
  readonly halfW: number;
  readonly halfH: number;
  readonly item: string;
}

export interface DressingPlan {
  readonly props: PlacedProp[];
  readonly posters: Poster[];
  /** Shop signs and billboards, drawn from the world-sign atlas in their own mesh. */
  readonly signs: WorldSign[];
  readonly prisms: Prism[];
  readonly panels: Panel[];
  readonly blobs: Blob[];
  readonly cylinders: Cylinder[];
  readonly trees: PlacedTree[];
  readonly colliders: ColliderBox[];
  /** Light props drawn as separate instances (not merged), so a later system can knock them over. */
  readonly lights: LightProp[];
  /** Static collider of each light prop, same index as `lights` (removed one by one when a prop is knocked over). */
  readonly lightColliders: ColliderBox[];
  /** Where the roof and wall clutter starts in the merged lists (it is planned last); it gets its own near-only mesh. */
  readonly clutterFrom: { prisms: number; blobs: number; cylinders: number };
}

/** A procedural tree (src/game/world/treeModels.ts) standing at (x, y, z). */
export interface PlacedTree {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
  readonly species: TreeSpecies;
}

/** A static vertical cylinder standing on (x, y, z). */
export function poleCollider(x: number, y: number, z: number, radius: number, height: number): ColliderBox {
  return { x, z, y0: y, y1: y + height, dx: 1, dz: 0, halfLen: radius, halfWid: radius, round: true };
}

export function emptyPlan(): DressingPlan {
  return {
    props: [],
    posters: [],
    signs: [],
    prisms: [],
    panels: [],
    blobs: [],
    cylinders: [],
    trees: [],
    colliders: [],
    lights: [],
    lightColliders: [],
    clutterFrom: { prisms: Infinity, blobs: Infinity, cylinders: Infinity },
  };
}

/** The plan without its roof and wall clutter, and the clutter alone. */
export function splitClutter(plan: DressingPlan): { base: DressingPlan; clutter: DressingPlan } {
  const at = plan.clutterFrom;
  return {
    base: {
      ...plan,
      prisms: plan.prisms.slice(0, at.prisms),
      blobs: plan.blobs.slice(0, at.blobs),
      cylinders: plan.cylinders.slice(0, at.cylinders),
    },
    clutter: {
      ...emptyPlan(),
      prisms: plan.prisms.slice(at.prisms),
      blobs: plan.blobs.slice(at.blobs),
      cylinders: plan.cylinders.slice(at.cylinders),
    },
  };
}

/** Whether chunk `key`'s roof and wall clutter shows with the focus at (x, z): distance to the chunk square. */
export function clutterShown(key: string, x: number, z: number, chunkSize: number, radius: number): boolean {
  if (radius <= 0) return false;
  const [cx, cz] = key.split('_').map(Number) as [number, number];
  const dx = Math.max(0, Math.abs((cx + 0.5) * chunkSize - x) - chunkSize / 2);
  const dz = Math.max(0, Math.abs((cz + 0.5) * chunkSize - z) - chunkSize / 2);
  return Math.hypot(dx, dz) <= radius;
}

// ── Randomness ────────────────────────────────────────────────────────────────────────────────────

export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(list: readonly T[], rnd: Rng): T {
  return list[Math.floor(rnd() * list.length) % list.length] as T;
}

function range(lo: number, hi: number, rnd: Rng): number {
  return lo + (hi - lo) * rnd();
}

// ── Paths ─────────────────────────────────────────────────────────────────────────────────────────

export function pointsOf(triplets: Float32Array): PolyPt[] {
  const out: PolyPt[] = [];
  for (let i = 0; i + 2 < triplets.length; i += 3) {
    out.push({ x: triplets[i] ?? 0, y: triplets[i + 1] ?? 0, z: triplets[i + 2] ?? 0 });
  }
  return out;
}

export interface PathSample extends PolyPt {
  /** Unit tangent in x/z. */
  readonly dx: number;
  readonly dz: number;
}

/** A polyline with cumulative lengths, sampled by arclength. */
export class Path {
  readonly cum: number[] = [0];

  constructor(readonly pts: readonly PolyPt[]) {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as PolyPt;
      const b = pts[i] as PolyPt;
      this.cum.push((this.cum[i - 1] ?? 0) + Math.hypot(b.x - a.x, b.z - a.z));
    }
  }

  get length(): number {
    return this.cum[this.cum.length - 1] ?? 0;
  }

  at(s: number): PathSample {
    const n = this.pts.length;
    if (n === 1) {
      const p = this.pts[0] as PolyPt;
      return { ...p, dx: 1, dz: 0 };
    }
    const d = Math.max(0, Math.min(this.length, s));
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if ((this.cum[mid] ?? 0) <= d) lo = mid;
      else hi = mid;
    }
    const a = this.pts[lo] as PolyPt;
    const b = this.pts[hi] as PolyPt;
    const seg = (this.cum[hi] ?? 0) - (this.cum[lo] ?? 0);
    const t = seg > 1e-6 ? (d - (this.cum[lo] ?? 0)) / seg : 0;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      dx: (b.x - a.x) / len,
      dz: (b.z - a.z) / len,
    };
  }

  /** Samples from s0 to s1 (inclusive) no further than `step` apart. */
  slice(s0: number, s1: number, step: number): PathSample[] {
    const n = Math.max(1, Math.ceil((s1 - s0) / step));
    const out: PathSample[] = [];
    for (let i = 0; i <= n; i++) out.push(this.at(s0 + ((s1 - s0) * i) / n));
    return out;
  }
}

/**
 * Parallel copy of a polyline, `offset` metres to the side given by the normal (−dz, dx) — the same side convention
 * as the baked sidewalks (positive = the traffic's right-hand side). Corners use an averaged normal (mitre, capped).
 */
export function offsetPolyline(pts: readonly PolyPt[], offset: number): PolyPt[] {
  const out: PolyPt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as PolyPt;
    const prev = pts[Math.max(0, i - 1)] as PolyPt;
    const next = pts[Math.min(pts.length - 1, i + 1)] as PolyPt;
    const l0 = Math.hypot(p.x - prev.x, p.z - prev.z);
    const l1 = Math.hypot(next.x - p.x, next.z - p.z);
    let nx = 0;
    let nz = 0;
    if (l0 > 1e-6) {
      nx += -(p.z - prev.z) / l0;
      nz += (p.x - prev.x) / l0;
    }
    if (l1 > 1e-6) {
      nx += -(next.z - p.z) / l1;
      nz += (next.x - p.x) / l1;
    }
    const len = Math.hypot(nx, nz);
    if (len < 1e-6) {
      out.push(p);
      continue;
    }
    nx /= len;
    nz /= len;
    // |avg| = cos(half the turn): dividing by it keeps the offset distance true across the corner.
    const scale = Math.min(1.5, 1 / Math.max(0.5, len / (l0 > 1e-6 && l1 > 1e-6 ? 2 : 1)));
    out.push({ x: p.x + nx * offset * scale, y: p.y, z: p.z + nz * offset * scale });
  }
  return out;
}

/** Width of a median strip that leaves a car in the lane next to the centreline `carClearance` of room. */
export function medianHalfWidth(roadWidth: number, lanes: number, cfg: StreetDressingConfig['median']): number {
  const laneWidth = roadWidth / (2 * Math.max(1, lanes));
  return Math.max(cfg.minHalfWidth, Math.min(cfg.maxHalfWidth, laneWidth / 2 - cfg.carClearance));
}

/** Distance to leave open at an edge end: nothing at in-road splits and plain continuations, a gap at junctions. */
export function junctionTrim(
  node: number,
  nodeX: number,
  nodeZ: number,
  info: NodeInfo,
  chunk: { originX: number; originZ: number; size: number },
  roadWidth: number,
  cfg: StreetDressingConfig['median'],
): number {
  if (node >= SYNTHETIC_NODE_MIN) return 0;
  if (info.degree <= 1) return 0;
  const toBorder = Math.min(
    nodeX - chunk.originX,
    chunk.originX + chunk.size - nodeX,
    nodeZ - chunk.originZ,
    chunk.originZ + chunk.size - nodeZ,
  );
  // Far from the chunk border every incident edge is loaded, so degree 2 really is a plain continuation.
  if (info.degree === 2 && toBorder > cfg.reliableNodeDistance) return 0;
  return cfg.junctionGapBase + cfg.junctionGapPerWidth * Math.max(info.otherMaxWidth, roadWidth * 0.4);
}

/**
 * Splits a sampled path into pieces that can each be one straight cuboid collider: no piece is longer than `maxLen`
 * and no sample strays further than `tolerance` from the piece's chord.
 */
export function chainPieces(samples: readonly PolyPt[], maxLen: number, tolerance: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0;
  while (start < samples.length - 1) {
    let end = start + 1;
    const a = samples[start] as PolyPt;
    for (let cand = start + 2; cand < samples.length; cand++) {
      const b = samples[cand] as PolyPt;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len > maxLen || len < 1e-6) break;
      let ok = true;
      for (let k = start + 1; k < cand; k++) {
        const p = samples[k] as PolyPt;
        const dev = Math.abs(((b.x - a.x) * (a.z - p.z) - (a.x - p.x) * (b.z - a.z)) / len);
        if (dev > tolerance) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      end = cand;
    }
    out.push([start, end]);
    start = end;
  }
  return out;
}

// ── Spatial helpers ───────────────────────────────────────────────────────────────────────────────

export interface SegmentHit<T> {
  readonly dist: number;
  readonly y: number;
  readonly data: T;
}

interface GridSegment<T> {
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly x1: number;
  readonly y1: number;
  readonly z1: number;
  readonly data: T;
}

/** Uniform grid of line segments for nearest-segment queries (sidewalk surface, other roads). */
export class SegmentGrid<T> {
  private readonly cells = new Map<number, Array<GridSegment<T>>>();

  constructor(private readonly cell = 8) {}

  private key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  addPolyline(points: Float32Array, data: T): void {
    for (let i = 0; i + 5 < points.length; i += 3) {
      const seg: GridSegment<T> = {
        x0: points[i] ?? 0,
        y0: points[i + 1] ?? 0,
        z0: points[i + 2] ?? 0,
        x1: points[i + 3] ?? 0,
        y1: points[i + 4] ?? 0,
        z1: points[i + 5] ?? 0,
        data,
      };
      const ix0 = Math.floor(Math.min(seg.x0, seg.x1) / this.cell);
      const ix1 = Math.floor(Math.max(seg.x0, seg.x1) / this.cell);
      const iz0 = Math.floor(Math.min(seg.z0, seg.z1) / this.cell);
      const iz1 = Math.floor(Math.max(seg.z0, seg.z1) / this.cell);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const k = this.key(ix, iz);
          const list = this.cells.get(k);
          if (list) list.push(seg);
          else this.cells.set(k, [seg]);
        }
      }
    }
  }

  /** Nearest segment within `radius` that `accept` allows, or null. */
  nearest(x: number, z: number, radius: number, accept?: (data: T) => boolean): SegmentHit<T> | null {
    const ix0 = Math.floor((x - radius) / this.cell);
    const ix1 = Math.floor((x + radius) / this.cell);
    const iz0 = Math.floor((z - radius) / this.cell);
    const iz1 = Math.floor((z + radius) / this.cell);
    let best: SegmentHit<T> | null = null;
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        for (const s of this.cells.get(this.key(ix, iz)) ?? []) {
          if (accept && !accept(s.data)) continue;
          const dx = s.x1 - s.x0;
          const dz = s.z1 - s.z0;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - s.x0) * dx + (z - s.z0) * dz) / l2)) : 0;
          const d = Math.hypot(s.x0 + dx * t - x, s.z0 + dz * t - z);
          if (d <= radius && (!best || d < best.dist)) best = { dist: d, y: s.y0 + (s.y1 - s.y0) * t, data: s.data };
        }
      }
    }
    return best;
  }
}

/** Coverage raster of building footprints (roof triangles), used to keep walls out of buildings. */
export class FootprintGrid {
  private readonly data: Uint8Array;
  private readonly nx: number;
  private readonly nz: number;

  constructor(
    readonly x0: number,
    readonly z0: number,
    size: number,
    readonly cell: number,
  ) {
    this.nx = Math.ceil(size / cell);
    this.nz = this.nx;
    this.data = new Uint8Array(this.nx * this.nz);
  }

  /** Fills the cells whose centre lies inside the triangle, plus the cells holding its corners. */
  addTriangle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): void {
    const minX = Math.min(ax, bx, cx);
    const maxX = Math.max(ax, bx, cx);
    const minZ = Math.min(az, bz, cz);
    const maxZ = Math.max(az, bz, cz);
    const i0 = Math.max(0, Math.floor((minX - this.x0) / this.cell));
    const i1 = Math.min(this.nx - 1, Math.floor((maxX - this.x0) / this.cell));
    const j0 = Math.max(0, Math.floor((minZ - this.z0) / this.cell));
    const j1 = Math.min(this.nz - 1, Math.floor((maxZ - this.z0) / this.cell));
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) > 1e-9) {
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const px = this.x0 + (i + 0.5) * this.cell;
          const pz = this.z0 + (j + 0.5) * this.cell;
          const l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / det;
          const l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / det;
          if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) this.data[j * this.nx + i] = 1;
        }
      }
    }
    this.mark(ax, az);
    this.mark(bx, bz);
    this.mark(cx, cz);
  }

  /**
   * Fills the cells whose centre lies inside the polygon grown by `margin`: a hand-made landmark whose baked roof
   * is hidden still stands there, so no compound wall may be planned into it.
   */
  addPolygon(poly: readonly XZ[], margin: number): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of poly) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    const i0 = Math.max(0, Math.floor((minX - margin - this.x0) / this.cell));
    const i1 = Math.min(this.nx - 1, Math.floor((maxX + margin - this.x0) / this.cell));
    const j0 = Math.max(0, Math.floor((minZ - margin - this.z0) / this.cell));
    const j1 = Math.min(this.nz - 1, Math.floor((maxZ + margin - this.z0) / this.cell));
    // Scanline fill for the inside, then each edge marks the cells within `margin` of it: the cost follows the
    // outline and the area, not (cells x vertices) as testing every cell against every edge did.
    const n = poly.length;
    const crossings: number[] = [];
    for (let j = j0; j <= j1; j++) {
      const pz = this.z0 + (j + 0.5) * this.cell;
      crossings.length = 0;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const [ax, az] = poly[b] as XZ;
        const [bx, bz] = poly[a] as XZ;
        if (bz > pz !== az > pz) crossings.push(((ax - bx) * (pz - bz)) / (az - bz) + bx);
      }
      crossings.sort((p, q) => p - q);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        // A cell is inside when an odd number of crossings lie right of its centre: centres in [c(k), c(k+1)).
        const from = Math.max(i0, Math.ceil(((crossings[k] as number) - this.x0) / this.cell - 0.5));
        const to = Math.min(i1, Math.ceil(((crossings[k + 1] as number) - this.x0) / this.cell - 0.5) - 1);
        for (let i = from; i <= to; i++) this.data[j * this.nx + i] = 1;
      }
    }
    if (margin <= 0) return;
    const m2 = margin * margin;
    for (let a = 0, b = n - 1; a < n; b = a++) {
      const [ax, az] = poly[b] as XZ;
      const [bx, bz] = poly[a] as XZ;
      const ei0 = Math.max(i0, Math.floor((Math.min(ax, bx) - margin - this.x0) / this.cell));
      const ei1 = Math.min(i1, Math.floor((Math.max(ax, bx) + margin - this.x0) / this.cell));
      const ej0 = Math.max(j0, Math.floor((Math.min(az, bz) - margin - this.z0) / this.cell));
      const ej1 = Math.min(j1, Math.floor((Math.max(az, bz) + margin - this.z0) / this.cell));
      const ex = bx - ax;
      const ez = bz - az;
      const len2 = ex * ex + ez * ez;
      for (let j = ej0; j <= ej1; j++) {
        const pz = this.z0 + (j + 0.5) * this.cell;
        for (let i = ei0; i <= ei1; i++) {
          const px = this.x0 + (i + 0.5) * this.cell;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / len2)) : 0;
          const dx = px - (ax + ex * t);
          const dz = pz - (az + ez * t);
          if (dx * dx + dz * dz <= m2) this.data[j * this.nx + i] = 1;
        }
      }
    }
  }

  private mark(x: number, z: number): void {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((z - this.z0) / this.cell);
    if (i >= 0 && j >= 0 && i < this.nx && j < this.nz) this.data[j * this.nx + i] = 1;
  }

  /** True when the point lies in a building (points outside the raster count as free). */
  blocked(x: number, z: number): boolean {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return false;
    return this.data[j * this.nx + i] === 1;
  }
}

// ── Plan input ────────────────────────────────────────────────────────────────────────────────────

export interface PlanInput {
  readonly key: string;
  readonly originX: number;
  readonly originZ: number;
  readonly chunkSize: number;
  /** Road edges that belong to this chunk (their dressing is built here). */
  readonly edges: readonly DressEdge[];
  /** Every loaded edge near the chunk (own included) — other carriageways the dressing must stay clear of. */
  readonly nearbyEdges: readonly DressEdge[];
  /** Every loaded walk path near the chunk. */
  readonly nearbyWalks: readonly DressWalk[];
  readonly nodeInfo: (node: number, ownEdgeId: number) => NodeInfo;
  readonly footprints: FootprintGrid | null;
  readonly config: StreetDressingConfig;
  /** Places no poster may go near (mosques, shrines, memorials). */
  readonly avoid?: readonly NoWeaponZone[];
  /** Vertical building triangles of the chunk (see `buildingWallSpots`), for the banner poster. */
  readonly walls?: { readonly positions: Float32Array; readonly normals: Float32Array };
  /** Upward building triangles of the chunk (world xyz triplets, 9 numbers each), for roof clutter. */
  readonly roofs?: Float32Array;
  /** Lamp posts and tree trunks of the chunk's baked props: power poles keep their distance from them. */
  readonly poles?: readonly ColliderBox[];
  /** In-game shops (world x/z) whose trade sign goes on the nearest awning bay of the chunk they stand in. */
  readonly forcedSigns?: readonly ForcedSign[];
}

export interface ForcedSign {
  readonly x: number;
  readonly z: number;
  readonly trade: Trade;
}

interface Context {
  readonly input: PlanInput;
  readonly plan: DressingPlan;
  readonly sidewalks: SegmentGrid<number>;
  readonly roads: SegmentGrid<DressEdge>;
  readonly cfg: StreetDressingConfig;
  /** Pedestrian-street ends shared by two walks (a street continuing, not ending) — no bollards there. */
  readonly joined: Set<string>;
}

function budgetLeft(ctx: Context): boolean {
  return ctx.plan.prisms.length < ctx.cfg.maxPrismsPerChunk;
}

function pushBox(
  ctx: Context,
  s: PathSample,
  y: number,
  halfLen: number,
  halfWid: number,
  height: number,
  top: Rgb,
  side: Rgb,
  below = 0.3,
): void {
  ctx.plan.prisms.push({
    x0: s.x - s.dx * halfLen,
    y0: y,
    z0: s.z - s.dz * halfLen,
    x1: s.x + s.dx * halfLen,
    y1: y,
    z1: s.z + s.dz * halfLen,
    half: halfWid,
    height,
    below,
    top,
    side,
    capStart: true,
    capEnd: true,
  });
}

/** Adds a straight box along `samples[i]..samples[j]` and the collider(s) for the chain. */
function addSpan(
  ctx: Context,
  a: PolyPt,
  b: PolyPt,
  half: number,
  height: number,
  below: number,
  top: Rgb,
  side: Rgb,
  capStart: boolean,
  capEnd: boolean,
): void {
  ctx.plan.prisms.push({
    x0: a.x,
    y0: a.y,
    z0: a.z,
    x1: b.x,
    y1: b.y,
    z1: b.z,
    half,
    height,
    below,
    top,
    side,
    capStart,
    capEnd,
  });
}

function addChainColliders(
  ctx: Context,
  samples: readonly PolyPt[],
  halfWid: number,
  height: number,
  below = 0.5,
  metal = false,
): void {
  for (const [i, j] of chainPieces(samples, 30, 0.12)) {
    const a = samples[i] as PolyPt;
    const b = samples[j] as PolyPt;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 0.05) continue;
    let yMin = Infinity;
    let yMax = -Infinity;
    for (let k = i; k <= j; k++) {
      const y = (samples[k] as PolyPt).y;
      yMin = Math.min(yMin, y);
      yMax = Math.max(yMax, y);
    }
    ctx.plan.colliders.push({
      x: (a.x + b.x) / 2,
      z: (a.z + b.z) / 2,
      y0: yMin - below,
      y1: yMax + height,
      dx: (b.x - a.x) / len,
      dz: (b.z - a.z) / len,
      halfLen: len / 2 + halfWid * 0.5,
      halfWid,
      metal,
    });
  }
}

/** The next or previous piece of the same street: shares a node, same class, similar width. */
export function isContinuation(e: DressEdge, own: DressEdge): boolean {
  const shares = e.a === own.a || e.a === own.b || e.b === own.a || e.b === own.b;
  return shares && e.cls === own.cls && Math.abs(e.width - own.width) <= 2;
}

/** True when a carriageway other than `own` (and not a plain continuation of it) covers the point. */
function onOtherRoad(ctx: Context, x: number, z: number, own: DressEdge, clearance: number): boolean {
  const hit = ctx.roads.nearest(x, z, 14 + clearance, (e) => e !== own && !isContinuation(e, own));
  return hit !== null && hit.dist < hit.data.width / 2 + clearance;
}

function maxLateral(ctx: Context, cls: number): number {
  return (ctx.cfg.sidewalkWidth[cls] ?? 2) / 2 + 1.1;
}

function sidewalkWidthOf(ctx: Context, e: DressEdge): number {
  return ctx.cfg.sidewalkWidth[e.cls] ?? 0;
}

// ── Medians ───────────────────────────────────────────────────────────────────────────────────────

function planMedian(ctx: Context, edge: DressEdge): void {
  const { input, cfg } = ctx;
  const m = cfg.median;
  const pts = pointsOf(edge.points);
  if (pts.length < 2) return;
  const path = new Path(pts);
  const first = pts[0] as PolyPt;
  const last = pts[pts.length - 1] as PolyPt;
  const chunk = { originX: input.originX, originZ: input.originZ, size: input.chunkSize };
  const t0 = junctionTrim(edge.a, first.x, first.z, input.nodeInfo(edge.a, edge.id), chunk, edge.width, m);
  const t1 = junctionTrim(edge.b, last.x, last.z, input.nodeInfo(edge.b, edge.id), chunk, edge.width, m);
  const s0 = t0;
  const s1 = path.length - t1;
  if (s1 - s0 < m.minRunLength) return;

  const mid = path.at((s0 + s1) / 2);
  // One look per stretch of road: the style cell is coarse so neighbouring pieces of a street agree.
  const style = mulberry32(hash32(`median:${Math.floor(mid.x / 500)}:${Math.floor(mid.z / 500)}:${edge.cls}`));
  const hasFence = style() < m.fenceChance;
  const fenceColor = pick(m.fenceColors, style);
  const kerbColor = pick(m.kerbColors, style);
  const painted = style() < m.paintedKerbChance;
  const planted = style() < 0.8;
  const rnd = mulberry32(hash32(`${input.key}:median:${Math.round(first.x * 10)}:${Math.round(first.z * 10)}`));

  const half = medianHalfWidth(edge.width, edge.lanes, m);
  const step = painted ? m.paintedKerbStripe : 4;
  const samples = path.slice(s0, s1, step);
  const soil: Rgb = [0.32, 0.3, 0.2];

  for (let i = 0; i + 1 < samples.length && budgetLeft(ctx); i++) {
    const a = samples[i] as PathSample;
    const b = samples[i + 1] as PathSample;
    let side = kerbColor;
    if (painted) side = i % 2 === 0 ? [0.08, 0.08, 0.09] : [0.88, 0.88, 0.86];
    addSpan(ctx, a, b, half, m.kerbHeight, 0.4, planted ? soil : side, side, i === 0, i === samples.length - 2);
  }
  // A bare kerb median collides only as high as the kerb, so cars mount it and people step over it (no invisible fence).
  addChainColliders(ctx, samples, half, m.kerbHeight + (hasFence ? m.fenceHeight : 0), undefined, hasFence);

  const top = m.kerbHeight;
  if (hasFence) {
    const fenceSamples = path.slice(s0, s1, m.postSpacing);
    for (let i = 0; i < fenceSamples.length && budgetLeft(ctx); i++) {
      const p = fenceSamples[i] as PathSample;
      pushBox(ctx, p, p.y + top, 0.035, 0.035, m.fenceHeight, fenceColor, fenceColor, 0);
      if (i + 1 >= fenceSamples.length) break;
      const q = fenceSamples[i + 1] as PathSample;
      const railTop = { ...p, y: p.y + top + m.fenceHeight - 0.05 };
      const railTopB = { ...q, y: q.y + top + m.fenceHeight - 0.05 };
      addSpan(ctx, railTop, railTopB, 0.03, 0.05, 0, fenceColor, fenceColor, false, false);
      const railLow = { ...p, y: p.y + top + 0.12 };
      const railLowB = { ...q, y: q.y + top + 0.12 };
      addSpan(ctx, railLow, railLowB, 0.03, 0.04, 0, fenceColor, fenceColor, false, false);
      ctx.plan.panels.push({
        x0: p.x,
        z0: p.z,
        x1: q.x,
        z1: q.z,
        yBottom0: p.y + top + 0.16,
        yBottom1: q.y + top + 0.16,
        height: m.fenceHeight - 0.22,
        color: fenceColor,
      });
    }
  }

  const total = s1 - s0;
  if (planted) {
    const spacing = hasFence ? m.shrubSpacing : m.shrubSpacing * 0.7;
    for (let s = s0 + spacing / 2; s < s1; s += spacing) {
      if (rnd() > m.shrubChance) continue;
      const p = path.at(s);
      const lateral = hasFence ? (rnd() < 0.5 ? -1 : 1) * Math.min(0.22, half * 0.5) : (rnd() - 0.5) * 0.2;
      const r = range(0.17, 0.3, rnd);
      const x = p.x - p.dz * lateral;
      const z = p.z + p.dx * lateral;
      const color = pick(m.shrubColors, rnd);
      ctx.plan.blobs.push({
        x,
        y: p.y + top + r * 0.55,
        z,
        rx: r,
        ry: r * 0.8,
        rz: r,
        color,
        seed: Math.floor(rnd() * 1e6),
      });
      if (rnd() < 0.22) {
        const br = r * 0.45;
        ctx.plan.blobs.push({
          x: x + (rnd() - 0.5) * 0.2,
          y: p.y + top + r * 1.15,
          z: z + (rnd() - 0.5) * 0.2,
          rx: br,
          ry: br * 0.8,
          rz: br,
          color: pick(m.blossomColors, rnd),
          seed: Math.floor(rnd() * 1e6),
        });
      }
    }
    for (
      let s = s0 + range(4, m.treeSpacing, rnd);
      s < s1 - 3 && total > 24;
      s += m.treeSpacing * range(0.8, 1.3, rnd)
    ) {
      if (rnd() > m.treeChance) continue;
      const p = path.at(s);
      const scale = range(0.8, 1.15, rnd);
      ctx.plan.trees.push({
        x: p.x,
        y: p.y + top,
        z: p.z,
        yaw: rnd() * Math.PI * 2,
        scale,
        species: pickSpecies(TREE_CONTEXT.median, rnd()),
      });
      ctx.plan.colliders.push(
        poleCollider(p.x, p.y + top, p.z, PROP_COLLIDERS.tree.radius * scale, PROP_COLLIDERS.tree.height),
      );
    }
  }
}

// ── Sidewalk-edge runs (railings, walls) ──────────────────────────────────────────────────────────

interface Run {
  readonly s0: number;
  readonly s1: number;
}

/** Valid stretches of an offset path, judged by `valid` at every `step` metres. */
function validRuns(path: Path, step: number, valid: (p: PathSample) => boolean, minLen: number): Run[] {
  const runs: Run[] = [];
  let start = -1;
  const total = path.length;
  const n = Math.max(1, Math.ceil(total / step));
  for (let i = 0; i <= n; i++) {
    const s = Math.min(total, i * step);
    const ok = valid(path.at(s));
    if (ok && start < 0) start = s;
    if ((!ok || i === n) && start >= 0) {
      const end = ok ? s : Math.max(start, s - step);
      if (end - start >= minLen) runs.push({ s0: start, s1: end });
      start = -1;
    }
  }
  return runs;
}

/** Re-seats an offset path on the sidewalk surface; null points mean there is no sidewalk there. */
function seatOnSidewalk(ctx: Context, p: PathSample, edge: DressEdge, extra: number): number | null {
  const hit = ctx.sidewalks.nearest(p.x, p.z, maxLateral(ctx, edge.cls) + extra);
  return hit ? hit.y : null;
}

function planRailings(ctx: Context, edge: DressEdge, rnd: Rng): void {
  const r = ctx.cfg.railing;
  const sw = sidewalkWidthOf(ctx, edge);
  if (sw <= 0) return;
  const base = pointsOf(edge.points);
  const hw = edge.width / 2;
  for (const side of [1, -1]) {
    const path = new Path(offsetPolyline(base, side * (hw + r.edgeOffset)));
    const runs = validRuns(
      path,
      1.5,
      (p) => seatOnSidewalk(ctx, p, edge, 0) !== null && !onOtherRoad(ctx, p.x, p.z, edge, 0.4),
      r.minRun,
    );
    const colorRnd = mulberry32(
      hash32(`rail:${Math.floor((base[0]?.x ?? 0) / 400)}:${Math.floor((base[0]?.z ?? 0) / 400)}`),
    );
    const color = pick(r.colors, colorRnd);
    for (const run of runs) {
      let cursor = run.s0 + rnd() * (r.maxGap - r.minGap);
      while (cursor + r.minRun <= run.s1 && budgetLeft(ctx)) {
        const len = Math.min(range(r.minRun, r.maxRun, rnd), run.s1 - cursor);
        if (rnd() < r.coverage) buildRailing(ctx, path, edge, cursor, cursor + len, color);
        cursor += len + range(r.minGap, r.maxGap, rnd);
      }
    }
  }
}

function seated(ctx: Context, path: Path, edge: DressEdge, s0: number, s1: number, step: number): PathSample[] {
  return path.slice(s0, s1, step).map((p) => ({ ...p, y: seatOnSidewalk(ctx, p, edge, 0.6) ?? p.y }));
}

function buildRailing(ctx: Context, path: Path, edge: DressEdge, s0: number, s1: number, color: Rgb): void {
  const r = ctx.cfg.railing;
  const samples = seated(ctx, path, edge, s0, s1, r.postSpacing);
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i] as PathSample;
    pushBox(ctx, p, p.y, 0.03, 0.03, r.height, color, color, 0.3);
    if (i + 1 >= samples.length) break;
    const q = samples[i + 1] as PathSample;
    addSpan(
      ctx,
      { ...p, y: p.y + r.height - 0.05 },
      { ...q, y: q.y + r.height - 0.05 },
      0.03,
      0.05,
      0,
      color,
      color,
      false,
      false,
    );
    addSpan(ctx, { ...p, y: p.y + 0.18 }, { ...q, y: q.y + 0.18 }, 0.025, 0.04, 0, color, color, false, false);
    ctx.plan.panels.push({
      x0: p.x,
      z0: p.z,
      x1: q.x,
      z1: q.z,
      yBottom0: p.y + 0.22,
      yBottom1: q.y + 0.22,
      height: r.height - 0.3,
      color,
    });
  }
  addChainColliders(ctx, samples, 0.06, r.height, undefined, true);
}

// ── Compound walls ────────────────────────────────────────────────────────────────────────────────

export type SpanKind = 'wall' | 'carGate' | 'door';

export interface LotSpan {
  readonly from: number;
  readonly to: number;
  readonly kind: SpanKind;
}

/** Lays out one walled lot of length `len`: wall, with at most one gate (car gate or small door). */
export function layoutLot(len: number, cfg: StreetDressingConfig['wall'], rnd: Rng): LotSpan[] {
  if (rnd() > cfg.gateChance) return [{ from: 0, to: len, kind: 'wall' }];
  const kind: SpanKind = rnd() < 0.65 ? 'carGate' : 'door';
  const gateWidth = kind === 'carGate' ? cfg.carGateWidth : cfg.doorWidth;
  const margin = 0.6;
  if (len < gateWidth + 2 * margin) return [{ from: 0, to: len, kind: 'wall' }];
  const gateFrom = margin + rnd() * (len - gateWidth - 2 * margin);
  const spans: LotSpan[] = [];
  if (gateFrom > 0.05) spans.push({ from: 0, to: gateFrom, kind: 'wall' });
  spans.push({ from: gateFrom, to: gateFrom + gateWidth, kind });
  if (len - gateFrom - gateWidth > 0.05) spans.push({ from: gateFrom + gateWidth, to: len, kind: 'wall' });
  return spans;
}

function lotCoverage(ctx: Context, x: number, z: number): number {
  const w = ctx.cfg.wall;
  const d = Math.hypot(x, z);
  return w.coverage * (d < w.oldCoreRadius ? w.oldCoreFactor : 1);
}

function planWalls(ctx: Context, edge: DressEdge, rnd: Rng): void {
  const cfg = ctx.cfg;
  const w = cfg.wall;
  const sw = sidewalkWidthOf(ctx, edge);
  if (sw <= 0 || !ctx.input.footprints) return;
  const grid = ctx.input.footprints;
  const base = pointsOf(edge.points);
  const hw = edge.width / 2;
  const offset = hw + sw + w.outerOffset;
  for (const side of [1, -1]) {
    const path = new Path(offsetPolyline(base, side * offset));
    const runs = validRuns(
      path,
      w.sampleStep,
      (p) => {
        if (seatOnSidewalk(ctx, p, edge, 0.4) === null) return false;
        if (onOtherRoad(ctx, p.x, p.z, edge, w.roadClearance)) return false;
        // The wall line and the yard behind it (further from the road) must be free of buildings.
        const nx = -p.dz * side;
        const nz = p.dx * side;
        for (let k = 0; k <= w.yardDepth; k += 0.4) {
          if (grid.blocked(p.x + nx * (k + w.thickness / 2), p.z + nz * (k + w.thickness / 2))) return false;
        }
        return !grid.blocked(p.x, p.z);
      },
      w.minRun,
    );
    for (const run of runs) {
      let cursor = run.s0;
      while (cursor + w.minRun * 0.5 < run.s1 && budgetLeft(ctx)) {
        const lotLen = Math.min(range(w.lotMin, w.lotMax, rnd), run.s1 - cursor);
        const mid = path.at(cursor + lotLen / 2);
        if (lotLen >= w.minRun * 0.5 && rnd() < lotCoverage(ctx, mid.x, mid.z)) {
          buildLot(ctx, path, edge, cursor + 0.2, cursor + lotLen - 0.2, rnd);
        }
        cursor += lotLen;
      }
    }
  }
}

function buildLot(ctx: Context, path: Path, edge: DressEdge, s0: number, s1: number, rnd: Rng): void {
  const w = ctx.cfg.wall;
  if (s1 - s0 < 2) return;
  const height = range(w.minHeight, w.maxHeight, rnd);
  const mixed = rnd() < w.mixedChance;
  const wallColor = pick(w.wallColors, rnd);
  const gateColor = pick(w.gateColors, rnd);
  const spans = layoutLot(s1 - s0, w, rnd);
  const half = w.thickness / 2;
  const sit = (s: number): PathSample => {
    const p = path.at(s);
    return { ...p, y: seatOnSidewalk(ctx, p, edge, 1.2) ?? p.y };
  };

  const pillar = (s: number, tall: boolean): void => {
    const p = sit(s);
    const h = tall ? height + 0.3 : height + 0.12;
    pushBox(ctx, p, p.y, w.pillarSize / 2, w.pillarSize / 2, h, w.copingColor, wallColor, 0.5);
    pushBox(ctx, p, p.y + h, w.pillarSize / 2 + 0.05, w.pillarSize / 2 + 0.05, 0.08, w.copingColor, w.copingColor, 0);
  };

  pillar(s0, false);
  for (const span of spans) {
    const a = s0 + span.from;
    const b = s0 + span.to;
    if (span.kind === 'wall') {
      const bays = Math.max(1, Math.round((b - a) / w.pillarSpacing));
      for (let i = 0; i < bays; i++) {
        const sa = a + ((b - a) * i) / bays;
        const sb = a + ((b - a) * (i + 1)) / bays;
        buildWallBay(ctx, sit, sa, sb, height, mixed, wallColor, gateColor, half);
        if (i + 1 < bays) pillar(sb, false);
      }
      addChainColliders(
        ctx,
        path.slice(a, b, 3).map((p) => ({ ...p, y: seatOnSidewalk(ctx, p, edge, 1.2) ?? p.y })),
        half,
        height,
      );
    } else {
      pillar(a, true);
      buildGate(ctx, sit, a, b, Math.min(height, 2.2), span.kind, gateColor, half);
      pillar(b, true);
      addChainColliders(
        ctx,
        path.slice(a, b, 3).map((p) => ({ ...p, y: seatOnSidewalk(ctx, p, edge, 1.2) ?? p.y })),
        half,
        Math.min(height, 2.2),
      );
    }
  }
  pillar(s1, false);
}

function buildWallBay(
  ctx: Context,
  sit: (s: number) => PathSample,
  sa: number,
  sb: number,
  height: number,
  mixed: boolean,
  wallColor: Rgb,
  ironColor: Rgb,
  half: number,
): void {
  const w = ctx.cfg.wall;
  const a = sit(sa);
  const b = sit(sb);
  const baseH = mixed ? w.mixedBaseHeight : height;
  addSpan(ctx, a, b, half, baseH, 0.5, w.copingColor, wallColor, false, false);
  // Darker plinth band at the foot of every wall (kerb-side stonework).
  addSpan(ctx, a, b, half + 0.02, 0.4, 0.5, w.baseColor, w.baseColor, false, false);
  if (mixed) {
    const lift = (p: PathSample, h: number): PolyPt => ({ x: p.x, y: p.y + h, z: p.z });
    addSpan(ctx, lift(a, baseH), lift(b, baseH), half + 0.03, 0.06, 0, w.copingColor, w.copingColor, false, false);
    addSpan(ctx, lift(a, height - 0.06), lift(b, height - 0.06), half, 0.06, 0, ironColor, ironColor, false, false);
    ctx.plan.panels.push({
      x0: a.x,
      z0: a.z,
      x1: b.x,
      z1: b.z,
      yBottom0: a.y + baseH + 0.06,
      yBottom1: b.y + baseH + 0.06,
      height: height - baseH - 0.12,
      color: ironColor,
    });
  } else {
    const lift = (p: PathSample, h: number): PolyPt => ({ x: p.x, y: p.y + h, z: p.z });
    addSpan(ctx, lift(a, height), lift(b, height), half + 0.04, 0.07, 0, w.copingColor, w.copingColor, false, false);
  }
}

/**
 * Banner spots on tall building walls that face a street close by (ADR-less: content in `poster`): `walls` holds
 * vertical building triangles as world xyz triplets (9 numbers each), `normals` their outward unit (nx, nz).
 */
export function buildingWallSpots(
  walls: Float32Array,
  normals: Float32Array,
  edges: readonly DressEdge[],
  cfg: StreetDressingConfig['poster'],
): Poster[] {
  const out: Poster[] = [];
  for (let t = 0; t * 9 < walls.length; t++) {
    const nx = normals[t * 2] ?? 0;
    const nz = normals[t * 2 + 1] ?? 0;
    const tx = -nz;
    const tz = nx;
    let s0 = Infinity;
    let s1 = -Infinity;
    let y1 = -Infinity;
    const ox = walls[t * 9] ?? 0;
    const oz = walls[t * 9 + 2] ?? 0;
    for (let k = 0; k < 3; k++) {
      const x = walls[t * 9 + k * 3] ?? 0;
      const y = walls[t * 9 + k * 3 + 1] ?? 0;
      const z = walls[t * 9 + k * 3 + 2] ?? 0;
      const s = (x - ox) * tx + (z - oz) * tz;
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
      y1 = Math.max(y1, y);
    }
    if (s1 - s0 < cfg.minWall) continue;
    const sc = (s0 + s1) / 2;
    const x = ox + tx * sc + nx * 0.08;
    const z = oz + tz * sc + nz * 0.08;
    // Walls reach below ground on slopes, so the banner hangs from the street level in front of it.
    const street = streetInFront(x, z, nx, nz, edges, cfg.streetReach);
    if (street === null || y1 - street < cfg.bottom + cfg.height + 0.5) continue;
    out.push({ x, y: street + cfg.bottom + cfg.height / 2, z, nx, nz });
  }
  return out;
}

/** Height of the nearest road centreline within `reach` in front of (x, z) along (nx, nz), or null. */
export function streetInFront(
  x: number,
  z: number,
  nx: number,
  nz: number,
  edges: readonly DressEdge[],
  reach: number,
): number | null {
  let best = reach;
  let height: number | null = null;
  for (const e of edges) {
    const pts = e.points;
    for (let i = 0; i + 5 < pts.length; i += 3) {
      const ax = pts[i] ?? 0;
      const az = pts[i + 2] ?? 0;
      const bx = pts[i + 3] ?? 0;
      const bz = pts[i + 5] ?? 0;
      // Most segments are far from the wall point: reject by their box before any maths (this runs per roof edge).
      if (
        (ax < x - best && bx < x - best) ||
        (ax > x + best && bx > x + best) ||
        (az < z - best && bz < z - best) ||
        (az > z + best && bz > z + best)
      )
        continue;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const px = ax + dx * k - x;
      const pz = az + dz * k - z;
      const d2 = px * px + pz * pz;
      if (d2 >= best * best) continue;
      const d = Math.sqrt(d2);
      if (px * nx + pz * nz > d * 0.6) {
        best = d;
        height = (pts[i + 1] ?? 0) + ((pts[i + 4] ?? 0) - (pts[i + 1] ?? 0)) * k;
      }
    }
  }
  return height;
}

/**
 * Picks the chunk's banners (deterministic in its key): up to `perChunk`, at least `spacing` metres apart, away from
 * every avoided zone; a share `chunkChance` of chunks gets any.
 */
export function pickPosters(
  key: string,
  spots: readonly Poster[],
  avoid: readonly NoWeaponZone[],
  cfg: StreetDressingConfig['poster'],
): Poster[] {
  const rnd = mulberry32(hash32(`${key}:poster`));
  if (rnd() >= cfg.chunkChance) return [];
  const pool = spots.filter((s) => !avoid.some((z) => Math.hypot(s.x - z.x, s.z - z.z) < z.r + cfg.zoneMargin));
  const out: Poster[] = [];
  while (out.length < cfg.perChunk && pool.length > 0) {
    const [pick] = pool.splice(Math.floor(rnd() * pool.length), 1);
    if (pick && out.every((o) => Math.hypot(o.x - pick.x, o.z - pick.z) >= cfg.spacing)) out.push(pick);
  }
  return out;
}

function buildGate(
  ctx: Context,
  sit: (s: number) => PathSample,
  sa: number,
  sb: number,
  height: number,
  kind: SpanKind,
  color: Rgb,
  half: number,
): void {
  const a = sit(sa);
  const b = sit(sb);
  const lift = (p: PathSample, h: number): PolyPt => ({ x: p.x, y: p.y + h, z: p.z });
  if (kind === 'door') {
    addSpan(ctx, a, b, half * 0.8, height - 0.3, 0.2, color, color, true, true);
    addSpan(
      ctx,
      lift(a, 1.0),
      lift(b, 1.0),
      half * 0.8 + 0.03,
      0.08,
      0,
      [0.7, 0.6, 0.2],
      [0.7, 0.6, 0.2],
      false,
      false,
    );
    return;
  }
  // Car gate: a frame with bar infill and a solid kick plate.
  addSpan(ctx, a, b, half * 0.8, 0.6, 0.3, color, color, true, true);
  addSpan(ctx, lift(a, height - 0.12), lift(b, height - 0.12), half * 0.8, 0.12, 0, color, color, true, true);
  addSpan(ctx, lift(a, height * 0.5), lift(b, height * 0.5), half * 0.8, 0.07, 0, color, color, false, false);
  ctx.plan.panels.push({
    x0: a.x,
    z0: a.z,
    x1: b.x,
    z1: b.z,
    yBottom0: a.y + 0.6,
    yBottom1: b.y + 0.6,
    height: height - 0.72,
    color,
  });
}

// ── Bollards ──────────────────────────────────────────────────────────────────────────────────────

function planBollards(ctx: Context, walk: DressWalk, rnd: Rng): void {
  const b = ctx.cfg.bollard;
  const pts = pointsOf(walk.points);
  if (pts.length < 2) return;
  for (const end of [0, 1]) {
    if (!budgetLeft(ctx)) return;
    const p = (end === 0 ? pts[0] : pts[pts.length - 1]) as PolyPt;
    const q = (end === 0 ? pts[1] : pts[pts.length - 2]) as PolyPt;
    const len = Math.hypot(q.x - p.x, q.z - p.z);
    if (len < 1e-3) continue;
    const dx = (q.x - p.x) / len;
    const dz = (q.z - p.z) / len;
    const cx = p.x + dx * 1.2;
    const cz = p.z + dz * 1.2;
    // Only where a carriageway lies just beyond the end of the pedestrian street.
    const road = ctx.roads.nearest(p.x, p.z, 16);
    if (!road) continue;
    // A walk that simply continues into the next piece of the same street has another walk end right here.
    if (ctx.joined.has(`${Math.round(p.x / 3)}_${Math.round(p.z / 3)}`)) continue;
    const color = pick(b.colors, rnd);
    for (let i = 0; i < b.perRow; i++) {
      const lateral = (i - (b.perRow - 1) / 2) * b.spacing;
      const x = cx - dz * lateral;
      const z = cz + dx * lateral;
      ctx.plan.cylinders.push({
        x,
        y: p.y,
        z,
        radius: b.radius,
        height: b.height,
        sides: 7,
        color,
        band: b.bandColor,
      });
      ctx.plan.colliders.push({
        x,
        z,
        y0: p.y - 0.3,
        y1: p.y + b.height,
        dx: 1,
        dz: 0,
        halfLen: b.radius,
        halfWid: b.radius,
      });
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────────────────────────

/** Plans every piece of street dressing for one chunk. Deterministic in `input.key` and the nav data. */
export function* planChunkSteps(input: PlanInput): Generator<void, DressingPlan> {
  const cfg = input.config;
  const sidewalks = new SegmentGrid<number>(8);
  for (const w of input.nearbyWalks) if (w.kind === WALK_SIDEWALK) sidewalks.addPolyline(w.points, 0);
  yield;
  const roads = new SegmentGrid<DressEdge>(16);
  for (const e of input.nearbyEdges) roads.addPolyline(e.points, e);
  yield;
  const ctx: Context = { input, plan: emptyPlan(), sidewalks, roads, cfg, joined: new Set() };

  const ends = new Map<string, number>();
  const endKey = (x: number, z: number): string => `${Math.round(x / 3)}_${Math.round(z / 3)}`;
  const pedestrian = input.nearbyWalks.filter((w) => w.kind === WALK_PEDESTRIAN);
  for (const w of pedestrian) {
    const n = w.points.length / 3;
    for (const i of [0, n - 1]) {
      const k = endKey(w.points[i * 3] ?? 0, w.points[i * 3 + 2] ?? 0);
      ends.set(k, (ends.get(k) ?? 0) + 1);
    }
  }
  for (const [k, count] of ends) if (count > 1) ctx.joined.add(k);

  for (const edge of input.edges) {
    if (!budgetLeft(ctx)) break;
    const first = edge.points;
    const rnd = mulberry32(
      hash32(`${input.key}:${Math.round((first[0] ?? 0) * 10)}:${Math.round((first[2] ?? 0) * 10)}`),
    );
    const m = cfg.median;
    const wide = edge.width >= m.minRoadWidth;
    if (wide && m.classes.includes(edge.cls)) planMedian(ctx, edge);
    if (edge.width >= cfg.railing.minRoadWidth && cfg.railing.classes.includes(edge.cls)) planRailings(ctx, edge, rnd);
    if (cfg.wall.classes.includes(edge.cls)) planWalls(ctx, edge, rnd);
    yield;
  }

  const bollardRnd = mulberry32(hash32(`${input.key}:bollards`));
  let rows = 0;
  for (const w of input.nearbyWalks) {
    if (w.kind !== WALK_PEDESTRIAN || rows > 40) continue;
    const x = w.points[0] ?? 0;
    const z = w.points[2] ?? 0;
    if (
      x < input.originX ||
      x >= input.originX + input.chunkSize ||
      z < input.originZ ||
      z >= input.originZ + input.chunkSize
    )
      continue;
    planBollards(ctx, w, bollardRnd);
    rows++;
    if (rows % 8 === 0) yield;
  }
  const spots = input.walls
    ? buildingWallSpots(input.walls.positions, input.walls.normals, input.edges, cfg.poster)
    : [];
  ctx.plan.posters.push(...pickPosters(input.key, spots, input.avoid ?? [], cfg.poster));
  yield* planStreetProps(input, ctx.plan, sidewalks, roads);
  yield* planClutter(input, ctx.plan, sidewalks, roads);
  return ctx.plan;
}

/** Plans every piece of street dressing for one chunk in one go (the game steps `planChunkSteps` over frames). */
export function planChunkDressing(input: PlanInput): DressingPlan {
  const steps = planChunkSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
