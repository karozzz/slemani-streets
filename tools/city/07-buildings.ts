import { encodeFacade, FACADE_DROP_RANGE, FACADE_STYLES, FacadeStyleId } from '../../src/content/facades.ts';
import { HEIGHT_SCALE } from '../../src/engine/streaming/ChunkFormat.ts';
import { CHUNK_SIZE, FLOOR_HEIGHT_M, TERRAIN_CELLS_PER_CHUNK } from './00-config.ts';
import {
  buildingHeight,
  buildingStoreys,
  MAX_SLENDERNESS,
  PARAPET_M,
  taggedHeight,
  type Building,
  type Features,
} from './04-normalize.ts';
import type { Ground } from './05-terrain.ts';
import {
  centroid,
  densify,
  hash32,
  latticeHeight,
  pointInRings,
  ringGroundRange,
  type LatticeHeight,
  type XZ,
} from './lib/geom.ts';
import { MeshBuilder } from './lib/mesh.ts';
import { extrude, PARAPET_THICKNESS } from './lib/shapes.ts';
import { buildingOverride, minAreaRect, siteExtras } from './09-landmarks.ts';

/**
 * Step 07 — extruded footprints with flat roofs. Every vertex carries `_FACADE` = (floor line, style id, seed, roof)
 * so the building shader can draw floors, window bays and shopfronts (src/content/facades.ts). Walls reach down to
 * the lowest terrain along the outline; the floor line is the highest, so on a slope no storey is buried on the
 * uphill side. Each vertex's ground drop below the floor line goes into its colour alpha (`FACADE_DROP_RANGE`): the
 * shader adds whole storeys where the ground falls away and a plinth under the lowest one.
 */
export const FACADE_ATTRIBUTE_SIZE = 4;
/** Walls and the floor line start this far under the terrain (on flat ground the plinth meets the street). */
const SINK = 0.4;
const LATTICE_CELL = CHUNK_SIZE / TERRAIN_CELLS_PER_CHUNK;

/**
 * Terrain lattice vertex heights as the baked tiles store them (decimetres), memoised: the walls are measured
 * against the very triangles the game draws, not the smooth DEM between them.
 */
function bakedLattice(ground: Ground): LatticeHeight {
  const memo = new Map<number, number>();
  return (i, j) => {
    const key = (i + 32768) * 65536 + (j + 32768);
    let h = memo.get(key);
    if (h === undefined) {
      h = Math.round(ground.height(i * LATTICE_CELL, j * LATTICE_CELL) * HEIGHT_SCALE) / HEIGHT_SCALE;
      memo.set(key, h);
    }
    return h;
  };
}

/** Writes each vertex's ground drop under the floor line (`floorGround` = ground at the floor line) into its alpha. */
function markGroundDrop(m: MeshBuilder, from: number, floorGround: number, lattice: LatticeHeight): void {
  for (let v = from; v < m.vertexCount; v++) {
    const g = latticeHeight(m.positions[v * 3] ?? 0, m.positions[v * 3 + 2] ?? 0, lattice, LATTICE_CELL);
    m.alphas[v] = 1 - Math.min(1, Math.max(0, (floorGround - g) / FACADE_DROP_RANGE));
  }
}

/** Old core (bazaar / Sara Square) radius around the origin, metres. */
const OLD_CORE_RADIUS = 650;
const COMMERCIAL = new Set([
  'commercial',
  'retail',
  'office',
  'hotel',
  'supermarket',
  'kiosk',
  'industrial',
  'warehouse',
]);
const RELIGIOUS = new Set(['mosque', 'church', 'religious', 'shrine', 'temple', 'chapel']);

export function facadeStyle(b: Building, height: number, cx: number, cz: number, seed: number): number {
  if (b.cls && RELIGIOUS.has(b.cls)) return FacadeStyleId.plainReligious;
  if (b.names.all.some((n) => /mosque|مزگەوت|جامع|مسجد/i.test(n))) return FacadeStyleId.plainReligious;
  if (height > 24) return seed % 3 === 0 ? FacadeStyleId.whitePanel : FacadeStyleId.glassTower;
  const inCore = Math.hypot(cx, cz) < OLD_CORE_RADIUS;
  if (inCore && height < 14) return FacadeStyleId.oldCoreShops;
  if (b.cls && COMMERCIAL.has(b.cls)) return seed % 2 === 0 ? FacadeStyleId.stoneCommercial : FacadeStyleId.whitePanel;
  return seed % 10 < 3 ? FacadeStyleId.stoneCommercial : FacadeStyleId.residentialRender;
}

type RGB = [number, number, number];
const LOWRISE: RGB[] = [
  [0.86, 0.8, 0.68], // cream render
  [0.79, 0.71, 0.57], // beige stone
  [0.8, 0.65, 0.44], // ochre render
  [0.84, 0.71, 0.66], // pale pink
  [0.72, 0.7, 0.66], // grey render
  [0.66, 0.5, 0.38], // old brick
];
const HIGHRISE: RGB[] = [
  [0.47, 0.6, 0.65], // blue-green glass
  [0.86, 0.86, 0.84], // white panel
  [0.62, 0.66, 0.7], // grey glass
];

function shade(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** Standard shoelace in x/z; > 0 means counter-clockwise when x is right and z is up. */
function area2(ring: readonly XZ[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as XZ;
    const b = ring[(i + 1) % ring.length] as XZ;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

function open(ring: readonly XZ[]): XZ[] {
  const r = ring.slice();
  const f = r[0];
  const l = r[r.length - 1];
  if (f && l && f[0] === l[0] && f[1] === l[1]) r.pop();
  return r;
}

const TANK_COLORS: RGB[] = [
  [0.92, 0.92, 0.9], // white plastic
  [0.2, 0.38, 0.62], // blue plastic
  [0.72, 0.73, 0.74], // galvanised steel
  [0.9, 0.86, 0.6], // sun-faded yellow
];
/** One rooftop water tank instance (rendered with EXT_mesh_gpu_instancing, one mesh per colour). */
export interface TankInstance {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly color: number;
}
export const TANK_PALETTE = TANK_COLORS;

/** Rooftop water tanks: 0–3 per low/mid-rise roof, seeded, kept inside the footprint. */
function roofTanks(
  outer: readonly XZ[],
  rings: readonly XZ[][],
  top: number,
  seed: number,
  height: number,
): TankInstance[] {
  if (height > 30) return [];
  const area = Math.abs(area2(outer)) / 2;
  if (area < 35) return [];
  const count = Math.min(3, Math.floor(area / 90) + (seed % 3 === 0 ? 0 : 1));
  const [cx, cz] = centroid(outer);
  let rnd = seed;
  const next = (): number => {
    rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0;
    return rnd / 4294967296;
  };
  const out: TankInstance[] = [];
  for (let t = 0; t < count; t++) {
    let px = cx;
    let pz = cz;
    let ok = false;
    for (let attempt = 0; attempt < 6 && !ok; attempt++) {
      const r = Math.sqrt(area) * 0.35 * next();
      const a = next() * Math.PI * 2;
      px = cx + Math.cos(a) * r;
      pz = cz + Math.sin(a) * r;
      ok = pointInRings(px, pz, rings) && pointInRings(px + 0.8, pz, rings) && pointInRings(px - 0.8, pz, rings);
    }
    if (!ok) continue;
    out.push({
      x: px,
      y: top + 0.4, // on a small steel stand
      z: pz,
      radius: 0.55 + next() * 0.25,
      height: 1.1 + next() * 0.4,
      color: Math.floor(next() * TANK_COLORS.length),
    });
  }
  return out;
}

/** LOD tiles are 1 km (4 × 4 chunks); `_CHUNK` = local chunk index / 16 lets the shader hide loaded chunks. */
export const LOD_TILE_SIZE = 1000;
const LOD_CHUNKS = LOD_TILE_SIZE / CHUNK_SIZE;
/** Coarse LOD tiles (drawn past a tier's `lodCoarseFrom`) keep only boxes with at least this footprint (m²). */
export const COARSE_MIN_AREA = 250;
/** ... and only the arterial roads, sampled this coarsely (metres). */
const COARSE_ROADS = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
const COARSE_ROAD_STEP = 40;

export interface BuildingChunks {
  readonly meshes: Map<string, MeshBuilder>;
  readonly lods: Map<string, MeshBuilder>;
  /** Coarser LOD tiles: big footprints only, flat roofs, arterial roads. */
  readonly coarse: Map<string, MeshBuilder>;
  readonly counts: Map<string, number>;
  readonly tanks: Map<string, TankInstance[]>;
}

function lodMesh(lods: Map<string, MeshBuilder>, x: number, z: number): { m: MeshBuilder; local: number } {
  const tx = Math.floor(x / LOD_TILE_SIZE);
  const tz = Math.floor(z / LOD_TILE_SIZE);
  const key = `${tx}_${tz}`;
  let m = lods.get(key);
  if (!m) {
    m = new MeshBuilder(5);
    lods.set(key, m);
  }
  const lx = Math.min(LOD_CHUNKS - 1, Math.floor((x - tx * LOD_TILE_SIZE) / CHUNK_SIZE));
  const lz = Math.min(LOD_CHUNKS - 1, Math.floor((z - tz * LOD_TILE_SIZE) / CHUNK_SIZE));
  return { m, local: (lz * LOD_CHUNKS + lx) / 16 };
}

/**
 * Low-detail stand-in: the footprint's minimum-area rectangle as a box with the same facade data. With a parapet the
 * roof drops `parapet` inside a rectangle inset by the parapet thickness, ringed by four inner faces (no coping: too
 * small to see from LOD distance).
 */
function lodBox(
  lods: Map<string, MeshBuilder>,
  outer: readonly XZ[],
  lattice: LatticeHeight,
  footprintBase: number,
  floorGround: number,
  top: number,
  wall: readonly [number, number, number],
  roof: readonly [number, number, number],
  facade: readonly number[],
  parapet: number,
  minArea = 25,
): void {
  const r = minAreaRect(outer);
  if (r.w * r.d < minArea) return;
  // The chunk is decided by the footprint centroid, exactly like the full-detail mesh.
  const [ccx, ccz] = centroid(outer);
  const { m, local } = lodMesh(lods, ccx, ccz);
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  const corner = (u: number, v: number): XZ => [r.cx + u * c - v * s, r.cz + u * s + v * c];
  const ring: XZ[] = [
    corner(-r.w / 2, -r.d / 2),
    corner(r.w / 2, -r.d / 2),
    corner(r.w / 2, r.d / 2),
    corner(-r.w / 2, r.d / 2),
  ];
  // The rectangle reaches past the footprint, so its walls go down to the ground under its own outline too.
  const base = Math.min(footprintBase, ringGroundRange([ring], lattice, LATTICE_CELL).min - SINK);
  const extra = [...facade, local];
  const first = m.vertexCount;
  const area = (pts: readonly XZ[]): number =>
    pts.reduce((acc, p, i) => {
      const q = pts[(i + 1) % pts.length] as XZ;
      return acc + p[0] * q[1] - q[0] * p[1];
    }, 0);
  const ccw = area(ring) > 0;
  for (let i = 0; i < 4; i++) {
    const a = ring[i] as XZ;
    const b = ring[(i + 1) % 4] as XZ;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const n: [number, number, number] = ccw ? [dz / len, 0, -dx / len] : [-dz / len, 0, dx / len];
    const v0 = m.vertex(a[0], base, a[1], n, wall, extra);
    const v1 = m.vertex(b[0], base, b[1], n, wall, extra);
    const v2 = m.vertex(b[0], top, b[1], n, wall, extra);
    const v3 = m.vertex(a[0], top, a[1], n, wall, extra);
    m.tri(v0, v1, v2, n);
    m.tri(v0, v2, v3, n);
  }
  const up: [number, number, number] = [0, 1, 0];
  let roofRing = ring;
  let deck = top;
  if (parapet > 0 && Math.min(r.w, r.d) > 4 * PARAPET_THICKNESS) {
    const iw = r.w / 2 - PARAPET_THICKNESS;
    const id = r.d / 2 - PARAPET_THICKNESS;
    deck = top - parapet;
    roofRing = [corner(-iw, -id), corner(iw, -id), corner(iw, id), corner(-iw, id)];
    for (let i = 0; i < 4; i++) {
      const a = roofRing[i] as XZ;
      const b = roofRing[(i + 1) % 4] as XZ;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const k = (ccw ? -1 : 1) / len;
      const n: [number, number, number] = [(b[1] - a[1]) * k, 0, -(b[0] - a[0]) * k];
      const v0 = m.vertex(a[0], deck, a[1], n, wall, extra);
      const v1 = m.vertex(b[0], deck, b[1], n, wall, extra);
      const v2 = m.vertex(b[0], top, b[1], n, wall, extra);
      const v3 = m.vertex(a[0], top, a[1], n, wall, extra);
      m.tri(v0, v1, v2, n);
      m.tri(v0, v2, v3, n);
    }
  }
  const t = roofRing.map(([x, z]) => m.vertex(x, deck, z, up, roof, extra));
  m.tri(t[0] as number, t[1] as number, t[2] as number, up);
  m.tri(t[0] as number, t[2] as number, t[3] as number, up);
  markGroundDrop(m, first, floorGround, lattice);
}

const LOD_ROADS = new Set([
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential',
  'unclassified',
  'living_street',
]);

/** Flat asphalt strips for the LOD tiles so distant districts show their street network. */
function lodRoads(
  lods: Map<string, MeshBuilder>,
  features: Features,
  ground: Ground,
  keep: (cx: number, cz: number) => boolean,
  classes: ReadonlySet<string> = LOD_ROADS,
  step = 20,
): void {
  const asphalt: RGB = [0.24, 0.24, 0.25];
  const up: [number, number, number] = [0, 1, 0];
  const facade = encodeFacade(-400, FacadeStyleId.plainProp, 0);
  for (const road of features.roads) {
    if (!classes.has(road.cls) || road.subclass !== null || road.tunnel) continue;
    const pts = densify(road.points, step);
    const hw = road.width / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i] as XZ;
      const b = pts[i + 1] as XZ;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      if (!keep(Math.floor(mx / CHUNK_SIZE), Math.floor(mz / CHUNK_SIZE))) continue;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      const nx = (-dz / len) * hw;
      const nz = (dx / len) * hw;
      const { m, local } = lodMesh(lods, mx, mz);
      const extra = [...facade, local];
      const y = (x: number, z: number): number => ground.height(x, z) + 0.5;
      const v0 = m.vertex(a[0] + nx, y(a[0] + nx, a[1] + nz), a[1] + nz, up, asphalt, extra);
      const v1 = m.vertex(a[0] - nx, y(a[0] - nx, a[1] - nz), a[1] - nz, up, asphalt, extra);
      const v2 = m.vertex(b[0] + nx, y(b[0] + nx, b[1] + nz), b[1] + nz, up, asphalt, extra);
      const v3 = m.vertex(b[0] - nx, y(b[0] - nx, b[1] - nz), b[1] - nz, up, asphalt, extra);
      m.tri(v0, v1, v2, up);
      m.tri(v2, v1, v3, up);
    }
  }
}

export function buildBuildings(
  features: Features,
  ground: Ground,
  keep: (cx: number, cz: number) => boolean,
  log: (m: string) => void,
): BuildingChunks {
  const meshes = new Map<string, MeshBuilder>();
  const lods = new Map<string, MeshBuilder>();
  const coarse = new Map<string, MeshBuilder>();
  const tanks = new Map<string, TankInstance[]>();
  const counts = new Map<string, number>();
  const meshAt = (x: number, z: number): MeshBuilder | null => {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    if (!keep(cx, cz)) return null;
    const key = `${cx}_${cz}`;
    let m = meshes.get(key);
    if (!m) {
      m = new MeshBuilder(FACADE_ATTRIBUTE_SIZE);
      meshes.set(key, m);
    }
    return m;
  };
  const landmarkCounts = new Map<string, number>();
  const lattice = bakedLattice(ground);
  let skipped = 0;
  let clamped = 0;
  let snapped = 0;
  let thick = 0;
  let thin = 0;
  for (const b of features.buildings) {
    const rings = b.rings.map(open).filter((r) => r.length >= 3);
    const outer = rings[0];
    if (!outer) continue;
    const [ccx, ccz] = centroid(outer);
    const m = meshAt(ccx, ccz);
    if (!m) continue;
    const area = Math.abs(area2(outer)) / 2;
    if (area < 6) {
      skipped++;
      continue;
    }
    const key = `${Math.floor(ccx / CHUNK_SIZE)}_${Math.floor(ccz / CHUNK_SIZE)}`;
    const seed = hash32(b.id);
    const override = buildingOverride(b);
    const range = ringGroundRange(rings, lattice, LATTICE_CELL);
    const base = range.min - SINK;
    const tagged = taggedHeight(b);
    const storeys = tagged === null ? buildingStoreys(b, seed, area, Math.hypot(ccx, ccz) < OLD_CORE_RADIUS) : 0;
    const raw = tagged ?? storeys * FLOOR_HEIGHT_M + PARAPET_M;
    const styleHeight = Math.min(raw, MAX_SLENDERNESS * Math.sqrt(area));
    const style = override?.style ?? facadeStyle(b, styleHeight, ccx, ccz, seed);
    // Heights are whole storeys of the style the shader draws, so its floor lines meet the parapet.
    const floorHeight = FACADE_STYLES[style]?.floorHeight ?? FLOOR_HEIGHT_M;
    const height = override
      ? Math.max(override.height, b.height ?? 0)
      : buildingHeight(tagged, storeys, floorHeight, area);
    if (!override) {
      if (height < raw - floorHeight / 2) clamped++;
      else if (tagged !== null && height !== tagged) snapped++;
    }
    const top = range.max + height;
    const facade = encodeFacade(range.max - SINK, style, ((seed >>> 12) % 1000) / 1000, top);
    const palette = height > 24 ? HIGHRISE : LOWRISE;
    const wall = override?.wall ?? (palette[seed % palette.length] as RGB);
    const roof = override?.roof ?? shade([0.74, 0.72, 0.68], 0.85 + ((seed >> 8) % 10) / 60);
    const first = m.vertexCount;
    const parapet = override ? 0 : PARAPET_M;
    if (extrude(m, rings, base, top, wall, roof, facade, parapet)) thick++;
    else if (parapet > 0) thin++;
    markGroundDrop(m, first, range.max, lattice);
    lodBox(lods, outer, lattice, base, range.max, top, wall, roof, facade, parapet);
    lodBox(coarse, outer, lattice, base, range.max, top, wall, roof, facade, 0, COARSE_MIN_AREA);
    if (override?.extras) {
      override.extras({ m, b, outer, base, top, cx: ccx, cz: ccz, seed, ground });
      landmarkCounts.set(override.id, (landmarkCounts.get(override.id) ?? 0) + 1);
    } else if (!override) {
      const roofT = roofTanks(outer, rings, top - PARAPET_M, seed, height);
      if (roofT.length) tanks.set(key, [...(tanks.get(key) ?? []), ...roofT]);
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  siteExtras(features, ground, meshAt, log);
  lodRoads(lods, features, ground, keep);
  lodRoads(coarse, features, ground, keep, COARSE_ROADS, COARSE_ROAD_STEP);
  let total = 0;
  for (const c of counts.values()) total += c;
  log(`07 buildings: ${total} extruded in ${meshes.size} chunks (${skipped} slivers skipped)`);
  log(
    `07 buildings: ${clamped} heights clamped by footprint, ${snapped} tags snapped to storeys, parapets ${thick} thick / ${thin} thin`,
  );
  log(
    `09 landmarks: ${Array.from(landmarkCounts.entries())
      .map(([k, v]) => `${k} ×${v}`)
      .join(', ')}`,
  );
  return { meshes, lods, coarse, counts, tanks };
}
