import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import type { Blob, Cylinder, DressingPlan, Panel, PlacedTree, Prism, Rgb } from '../world/dressingPlacement';
import { TREE_SPECIES } from '../../content/trees';
import { propsGeometry } from '../../engine/streaming/ChunkManager';
import { mergePropInstances, type PropSource } from '../../engine/streaming/mergeProps';
import { treeMesh, treePropSource } from '../world/treeModels';

/**
 * Turns a street dressing plan into geometries sharing the chunk-local origin (originX, 0, originZ):
 * `solid` (kerbs, walls, posts, rails, shrubs, bollards — vertex coloured), `bars` (alpha-tested iron-bar panels,
 * with uvs) and `trees` (median trees in the prop format of the buildings material, so they sway like chunk trees). Flat-shaded boxes, smooth-shaded plants, no indices. Pure data in, geometry out; the caller owns
 * disposal. Writes straight into growable typed arrays (a chunk has thousands of boxes; this runs on the main thread).
 */

type V3 = readonly [number, number, number];

/** Four corner points of the quad being emitted (reused, so emitting allocates nothing). */
const QUAD = new Float64Array(12);

function fill(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  dx: number,
  dy: number,
  dz: number,
): void {
  QUAD[0] = ax;
  QUAD[1] = ay;
  QUAD[2] = az;
  QUAD[3] = bx;
  QUAD[4] = by;
  QUAD[5] = bz;
  QUAD[6] = cx;
  QUAD[7] = cy;
  QUAD[8] = cz;
  QUAD[9] = dx;
  QUAD[10] = dy;
  QUAD[11] = dz;
}

/** Corner order of the two triangles of a quad, as emitted (straight) or mirrored (flipped to face the other way). */
const STRAIGHT = [0, 1, 2, 0, 2, 3] as const;
const FLIPPED = [0, 3, 2, 0, 2, 1] as const;

class Buffers {
  private position: Float32Array;
  private normal: Float32Array;
  private color: Float32Array;
  private uv: Float32Array | null;
  private count = 0;

  constructor(withUv: boolean, capacity = 4096) {
    this.position = new Float32Array(capacity * 3);
    this.normal = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 3);
    this.uv = withUv ? new Float32Array(capacity * 2) : null;
  }

  private ensure(extra: number): void {
    const capacity = this.position.length / 3;
    if (this.count + extra <= capacity) return;
    let next = capacity * 2;
    while (next < this.count + extra) next *= 2;
    const grow = (a: Float32Array, size: number): Float32Array => {
      const out = new Float32Array(next * size);
      out.set(a);
      return out;
    };
    this.position = grow(this.position, 3);
    this.normal = grow(this.normal, 3);
    this.color = grow(this.color, 3);
    if (this.uv) this.uv = grow(this.uv, 2);
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, r: number, g: number, b: number): void {
    this.ensure(1);
    const i = this.count * 3;
    this.position[i] = x;
    this.position[i + 1] = y;
    this.position[i + 2] = z;
    this.normal[i] = nx;
    this.normal[i + 1] = ny;
    this.normal[i + 2] = nz;
    this.color[i] = r;
    this.color[i + 1] = g;
    this.color[i + 2] = b;
    this.count++;
  }

  /** Emits QUAD (any winding), flipped so its geometric normal agrees with the hint; `u` is the bar-texture span. */
  quad(hx: number, hy: number, hz: number, color: Rgb, u?: number): void {
    const q = QUAD;
    const ux = (q[3] ?? 0) - (q[0] ?? 0);
    const uy = (q[4] ?? 0) - (q[1] ?? 0);
    const uz = (q[5] ?? 0) - (q[2] ?? 0);
    const vx = (q[6] ?? 0) - (q[0] ?? 0);
    const vy = (q[7] ?? 0) - (q[1] ?? 0);
    const vz = (q[8] ?? 0) - (q[2] ?? 0);
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const flip = nx * hx + ny * hy + nz * hz < 0;
    if (flip) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const order = flip ? FLIPPED : STRAIGHT;
    for (let t = 0; t < 6; t++) {
      const k = order[t] ?? 0;
      this.vertex(q[k * 3] ?? 0, q[k * 3 + 1] ?? 0, q[k * 3 + 2] ?? 0, nx, ny, nz, color[0], color[1], color[2]);
      if (this.uv) {
        const o = (this.count - 1) * 2;
        this.uv[o] = k === 1 || k === 2 ? (u ?? 1) : 0;
        this.uv[o + 1] = k >= 2 ? 1 : 0;
      }
    }
  }

  toGeometry(): BufferGeometry | null {
    if (this.count === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.position.slice(0, this.count * 3), 3));
    g.setAttribute('normal', new BufferAttribute(this.normal.slice(0, this.count * 3), 3));
    g.setAttribute('color', new BufferAttribute(this.color.slice(0, this.count * 3), 3));
    if (this.uv) g.setAttribute('uv', new BufferAttribute(this.uv.slice(0, this.count * 2), 2));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

function addPrism(b: Buffers, p: Prism, ox: number, oz: number): void {
  const dx = p.x1 - p.x0;
  const dz = p.z1 - p.z0;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return;
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz * p.half;
  const nz = ux * p.half;
  const x0 = p.x0 - ox;
  const z0 = p.z0 - oz;
  const x1 = p.x1 - ox;
  const z1 = p.z1 - oz;
  const lo0 = p.y0 - p.below;
  const lo1 = p.y1 - p.below;
  const hi0 = p.y0 + p.height;
  const hi1 = p.y1 + p.height;
  fill(x0 + nx, hi0, z0 + nz, x1 + nx, hi1, z1 + nz, x1 - nx, hi1, z1 - nz, x0 - nx, hi0, z0 - nz);
  b.quad(0, 1, 0, p.top);
  fill(x0 + nx, lo0, z0 + nz, x1 + nx, lo1, z1 + nz, x1 + nx, hi1, z1 + nz, x0 + nx, hi0, z0 + nz);
  b.quad(-uz, 0, ux, p.side);
  fill(x0 - nx, lo0, z0 - nz, x1 - nx, lo1, z1 - nz, x1 - nx, hi1, z1 - nz, x0 - nx, hi0, z0 - nz);
  b.quad(uz, 0, -ux, p.side);
  if (p.capStart) {
    fill(x0 + nx, lo0, z0 + nz, x0 - nx, lo0, z0 - nz, x0 - nx, hi0, z0 - nz, x0 + nx, hi0, z0 + nz);
    b.quad(-ux, 0, -uz, p.side);
  }
  if (p.capEnd) {
    fill(x1 + nx, lo1, z1 + nz, x1 - nx, lo1, z1 - nz, x1 - nx, hi1, z1 - nz, x1 + nx, hi1, z1 + nz);
    b.quad(ux, 0, uz, p.side);
  }
}

function addPanel(b: Buffers, p: Panel, ox: number, oz: number, tile: number): void {
  const len = Math.hypot(p.x1 - p.x0, p.z1 - p.z0);
  if (len < 1e-4) return;
  const top0 = p.yBottom0 + p.height;
  const top1 = p.yBottom1 + p.height;
  fill(
    p.x0 - ox,
    p.yBottom0,
    p.z0 - oz,
    p.x1 - ox,
    p.yBottom1,
    p.z1 - oz,
    p.x1 - ox,
    top1,
    p.z1 - oz,
    p.x0 - ox,
    top0,
    p.z0 - oz,
  );
  b.quad(-(p.z1 - p.z0) / len, 0, (p.x1 - p.x0) / len, p.color, len / tile);
}

const PHI = (1 + Math.sqrt(5)) / 2;
const ICO_NORM = Math.hypot(1, PHI);
const ICO_RAW: ReadonlyArray<V3> = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
];
const ICO_VERTS: ReadonlyArray<V3> = ICO_RAW.map((v): V3 => [v[0] / ICO_NORM, v[1] / ICO_NORM, v[2] / ICO_NORM]);
const ICO_FACES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

function normalised(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function midpoint(a: V3, b: V3): V3 {
  return normalised([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
}

/** Soft, lumpy ellipsoid: one subdivision for big crowns, smooth normals, per-vertex tint from the direction. */
function addBlob(b: Buffers, bl: Blob, ox: number, oz: number): void {
  const phase = (bl.seed % 1000) / 37;
  const detail = Math.max(bl.rx, bl.ry, bl.rz) > 0.7;
  const emit = (da: V3, db: V3, dc: V3): void => {
    for (const d of [da, db, dc]) {
      const lump = 1 + 0.12 * Math.sin(d[0] * 5.1 + d[1] * 3.7 + phase) * Math.cos(d[2] * 4.3 + phase * 0.7);
      // Ellipsoid normal is proportional to position / radii².
      const n = normalised([d[0] / bl.rx, d[1] / bl.ry, d[2] / bl.rz]);
      const tint = 0.9 + 0.2 * (0.5 + 0.5 * Math.sin(d[0] * 9 + d[2] * 7 + phase));
      b.vertex(
        bl.x - ox + d[0] * bl.rx * lump,
        bl.y + d[1] * bl.ry * lump,
        bl.z - oz + d[2] * bl.rz * lump,
        n[0],
        n[1],
        n[2],
        bl.color[0] * tint,
        bl.color[1] * tint,
        bl.color[2] * tint,
      );
    }
  };
  for (const [i, j, k] of ICO_FACES) {
    const va = ICO_VERTS[i] ?? [0, 1, 0];
    const vb = ICO_VERTS[j] ?? [0, 1, 0];
    const vc = ICO_VERTS[k] ?? [0, 1, 0];
    if (!detail) {
      emit(va, vb, vc);
      continue;
    }
    const ab = midpoint(va, vb);
    const bc = midpoint(vb, vc);
    const ca = midpoint(vc, va);
    emit(va, ab, ca);
    emit(ab, vb, bc);
    emit(ca, bc, vc);
    emit(ab, bc, ca);
  }
}

function addCylinder(b: Buffers, c: Cylinder, ox: number, oz: number): void {
  const stripes: Array<{ y0: number; y1: number; color: Rgb }> = c.band
    ? [
        { y0: 0, y1: c.height * 0.6, color: c.color },
        { y0: c.height * 0.6, y1: c.height * 0.75, color: c.band },
        { y0: c.height * 0.75, y1: c.height, color: c.color },
      ]
    : [{ y0: 0, y1: c.height, color: c.color }];
  const cx = c.x - ox;
  const cz = c.z - oz;
  const top = c.y + c.height;
  const apex = top + c.radius * 0.5;
  for (let i = 0; i < c.sides; i++) {
    const a0 = (i / c.sides) * Math.PI * 2;
    const a1 = ((i + 1) / c.sides) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const x0 = cx + Math.cos(a0) * c.radius;
    const z0 = cz + Math.sin(a0) * c.radius;
    const x1 = cx + Math.cos(a1) * c.radius;
    const z1 = cz + Math.sin(a1) * c.radius;
    for (const s of stripes) {
      fill(x0, c.y + s.y0, z0, x1, c.y + s.y0, z1, x1, c.y + s.y1, z1, x0, c.y + s.y1, z0);
      b.quad(Math.cos(mid), 0, Math.sin(mid), s.color);
    }
    // Shallow cap, as a degenerate quad (the second triangle has no area).
    fill(x0, top, z0, x1, top, z1, cx, apex, cz, cx, apex, cz);
    b.quad(Math.cos(mid) * 0.5, 1, Math.sin(mid) * 0.5, c.color);
  }
}

let treeSources: PropSource[] | null = null;

/** The median trees merged like streamed chunk props (indexed, `_facade` wind weights). */
function medianTrees(trees: readonly PlacedTree[], ox: number, oz: number): BufferGeometry | null {
  treeSources ??= TREE_SPECIES.map((sp) => treePropSource(treeMesh(sp)));
  const records = trees.map((t) => ({ ...t, type: TREE_SPECIES.indexOf(t.species) }));
  const merged = mergePropInstances(treeSources, records, -ox, -oz);
  return merged ? propsGeometry(merged) : null;
}

export interface DressingGeometry {
  readonly solid: BufferGeometry | null;
  readonly bars: BufferGeometry | null;
  readonly trees: BufferGeometry | null;
}

/**
 * Incremental builder: `step(deadline)` emits geometry until the `performance.now()` deadline passes (checked every
 * few dozen items) and returns true once everything is built; `finish()` then returns the geometries.
 */
export class DressingGeometryBuilder {
  private readonly solid = new Buffers(false);
  private readonly bars = new Buffers(true, 1024);
  private phase = 0;
  private cursor = 0;

  constructor(
    private readonly plan: DressingPlan,
    private readonly originX: number,
    private readonly originZ: number,
    private readonly barTileMetres: number,
  ) {}

  step(deadline: number): boolean {
    const { plan, originX: ox, originZ: oz } = this;
    while (this.phase < 4) {
      const list =
        this.phase === 0
          ? plan.prisms
          : this.phase === 1
            ? plan.blobs
            : this.phase === 2
              ? plan.cylinders
              : plan.panels;
      while (this.cursor < list.length) {
        const item = list[this.cursor];
        if (this.phase === 0) addPrism(this.solid, item as Prism, ox, oz);
        else if (this.phase === 1) addBlob(this.solid, item as Blob, ox, oz);
        else if (this.phase === 2) addCylinder(this.solid, item as Cylinder, ox, oz);
        else addPanel(this.bars, item as Panel, ox, oz, this.barTileMetres);
        this.cursor++;
        if (this.cursor % 32 === 0 && performance.now() >= deadline) return false;
      }
      this.phase++;
      this.cursor = 0;
    }
    return true;
  }

  finish(): DressingGeometry {
    return {
      solid: this.solid.toGeometry(),
      bars: this.bars.toGeometry(),
      trees: medianTrees(this.plan.trees, this.originX, this.originZ),
    };
  }
}

export function createStreetDressingGeometry(
  plan: DressingPlan,
  originX: number,
  originZ: number,
  barTileMetres: number,
): DressingGeometry {
  const builder = new DressingGeometryBuilder(plan, originX, originZ, barTileMetres);
  builder.step(Infinity);
  return builder.finish();
}
