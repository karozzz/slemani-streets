import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { z } from 'zod';
import { LANDMARK_OVERRIDES } from '../../src/content/landmarkModels.ts';
import { makeProjection } from '../../src/engine/geo/projection.ts';
import { RoadClassCode, WalkKind, decodeNav } from '../../src/engine/nav/NavData.ts';
import { chunkKey, decodeProps, decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';
import {
  distanceToPolygonEdge,
  orientedFrame,
  pointInPolygon,
  type OrientedRect,
} from '../../src/game/world/LandmarkFootprint.ts';
import { ORIGIN, PATHS, ROAD_WIDTH_M } from '../city/00-config.ts';
import { SIDEWALK_WIDTH } from '../city/06-roads.ts';
import type { XZ } from '../city/lib/geom.ts';

/**
 * Site sheet for hand-modelling a landmark in Blender on the un-flattened terrain: the runtime frame
 * (`orientedFrame`), a terrain height grid, and what the bake already has around the footprint (roads, walks,
 * props, neighbouring roofs), all in that frame's Blender XY (x - cx, -(z - cz)). Writes
 * ~/Documents/ErbilLandmarks/sites/<id>.{json,md,png}.
 *
 *     npm run landmark:site -- <id>                                   # footprint of a LANDMARK_OVERRIDES entry
 *     npm run landmark:site -- <id> <footprint.json> [<feature index>]  # ring_latlon of features[i] / footprints[i]
 *     npm run landmark:site -- <id> --step 1                          # terrain grid step in metres (default below)
 *     npm run landmark:site -- <id> --ground                          # <id>.ground.json: the exact ground to drape on
 */

const OUT_DIR = `${homedir()}/Documents/ErbilLandmarks/sites`;
const TERRAIN_MARGIN = 30;
const BAKED_MARGIN = 15;
const NEIGHBOUR_REACH = 60;
const ROOF_NORMAL_Y = 0.7;
const PLOT_PX = 1400;

export type XY = readonly [number, number];

const r2 = (v: number): number => Math.round(v * 100) / 100;
const r1 = (v: number): number => Math.round(v * 10) / 10;

export function toBlender(frame: Pick<OrientedRect, 'cx' | 'cz'>, [x, z]: XZ): XY {
  return [r2(x - frame.cx), r2(-(z - frame.cz))];
}

/** Grid spacing: 2.5 m for footprints under 60 m across, else 5 m. */
export function gridStep(ring: readonly XZ[]): number {
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const across = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  return across < 60 ? 2.5 : 5;
}

/**
 * Height of a terrain tile at (x, z), interpolated on the same two triangles per cell (diagonal from (i+1, j) to
 * (i, j+1)) that terrainGridArrays and the Rapier heightfield use, so it matches what the player stands on.
 */
export function tileHeight(tile: TerrainTile, x0: number, z0: number, x: number, z: number): number {
  const { n, cell, heights } = tile;
  const fx = Math.max(0, Math.min(n - 1, (x - x0) / cell));
  const fz = Math.max(0, Math.min(n - 1, (z - z0) / cell));
  const i = Math.min(n - 2, Math.floor(fx));
  const j = Math.min(n - 2, Math.floor(fz));
  const u = fx - i;
  const v = fz - j;
  const h = (a: number, b: number): number => heights[b * n + a] ?? 0;
  if (u + v <= 1) return h(i, j) + u * (h(i + 1, j) - h(i, j)) + v * (h(i, j + 1) - h(i, j));
  const e = h(i + 1, j + 1);
  return e + (1 - u) * (h(i, j + 1) - e) + (1 - v) * (h(i + 1, j) - e);
}

/** A height grid in Blender XY: `rows[r][c]` is at (origin[0] + c * step, origin[1] + r * step), rows run north. */
export interface GroundGrid {
  origin: XY;
  step: number;
  cols: number;
  rowCount: number;
  rows: number[][];
}

/** `height` (world x, z) sampled every `step` m over the Blender-XY box from (x0, y0) up to (x1, y1). */
export function sampleGrid(
  height: (x: number, z: number) => number,
  frame: Pick<OrientedRect, 'cx' | 'cz'>,
  [x0, y0]: XY,
  [x1, y1]: XY,
  step: number,
): GroundGrid {
  const ox = Math.floor(x0 / step) * step;
  const oy = Math.floor(y0 / step) * step;
  const rows: number[][] = [];
  for (let y = oy; y <= y1 + step - 1e-6; y += step) {
    const row: number[] = [];
    for (let x = ox; x <= x1 + step - 1e-6; x += step) row.push(r2(height(frame.cx + x, frame.cz - y)));
    rows.push(row);
  }
  return { origin: [r2(ox), r2(oy)], step, cols: rows[0]?.length ?? 0, rowCount: rows.length, rows };
}

/**
 * The terrain's own vertices (world x and z multiples of `cell`) covering the Blender-XY box, as a grid whose
 * origin is the south-west vertex; heights are the tile values exactly (no rounding).
 */
export function nativeGrid(
  height: (x: number, z: number) => number,
  frame: Pick<OrientedRect, 'cx' | 'cz'>,
  cell: number,
  [x0, y0]: XY,
  [x1, y1]: XY,
): GroundGrid {
  const i0 = Math.floor((frame.cx + x0) / cell);
  const i1 = Math.ceil((frame.cx + x1) / cell);
  const jSouth = Math.ceil((frame.cz - y0) / cell);
  const jNorth = Math.floor((frame.cz - y1) / cell);
  const rows: number[][] = [];
  for (let j = jSouth; j >= jNorth; j--) {
    const row: number[] = [];
    for (let i = i0; i <= i1; i++) row.push(Math.round(height(i * cell, j * cell) * 1000) / 1000);
    rows.push(row);
  }
  const origin: XY = [
    Math.round((i0 * cell - frame.cx) * 1e4) / 1e4,
    Math.round(-(jSouth * cell - frame.cz) * 1e4) / 1e4,
  ];
  return { origin, step: cell, cols: rows[0]?.length ?? 0, rowCount: rows.length, rows };
}

/**
 * Height at Blender (x, y) on a `nativeGrid` as the game draws and collides it: each cell is two flat triangles
 * split along its south-west to north-east diagonal (tileHeight's (i+1, j)–(i, j+1) in world terms).
 */
export function nativeHeight(g: GroundGrid, x: number, y: number): number {
  const fx = Math.max(0, Math.min(g.cols - 1, (x - g.origin[0]) / g.step));
  const fy = Math.max(0, Math.min(g.rowCount - 1, (y - g.origin[1]) / g.step));
  const c = Math.min(g.cols - 2, Math.floor(fx));
  const r = Math.min(g.rowCount - 2, Math.floor(fy));
  const u = fx - c;
  const v = fy - r;
  const at = (rr: number, cc: number): number => g.rows[rr]?.[cc] ?? 0;
  const sw = at(r, c);
  const se = at(r, c + 1);
  const nw = at(r + 1, c);
  const ne = at(r + 1, c + 1);
  return u >= v ? sw + u * (se - sw) + v * (ne - se) : sw + v * (nw - sw) + u * (ne - nw);
}

/**
 * Parts of a polyline within reach of a region: the line is resampled at `step` metres and each run of consecutive
 * samples for which `keep` holds becomes one output polyline (runs of a single sample are dropped).
 */
export function clipPolyline(points: readonly XZ[], keep: (x: number, z: number) => boolean, step: number): XZ[][] {
  const out: XZ[][] = [];
  let run: XZ[] = [];
  const flush = (): void => {
    if (run.length > 1) out.push(run);
    run = [];
  };
  const visit = (p: XZ): void => {
    if (keep(p[0], p[1])) run.push(p);
    else flush();
  };
  for (let k = 0; k < points.length; k++) {
    const a = points[k] as XZ;
    if (k === 0) visit(a);
    const b = points[k + 1];
    if (!b) break;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let s = 1; s <= n; s++) visit([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n]);
  }
  flush();
  return out;
}

/**
 * Outer outline of a set of triangles that share corner positions: the edges used by exactly one triangle, chained
 * into loops; the longest loop is returned (courtyard loops are dropped). Corners match to 5 cm.
 */
export function triangleOutline(tris: ReadonlyArray<readonly [XZ, XZ, XZ]>): XZ[] {
  const key = (q: XZ): string => `${Math.round(q[0] * 20)},${Math.round(q[1] * 20)}`;
  const at = new Map<string, XZ>();
  const uses = new Map<string, number>();
  for (const t of tris)
    for (let e = 0; e < 3; e++) {
      const a = t[e] as XZ;
      const b = t[(e + 1) % 3] as XZ;
      at.set(key(a), a);
      const ka = key(a);
      const kb = key(b);
      if (ka === kb) continue;
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      uses.set(k, (uses.get(k) ?? 0) + 1);
    }
  const next = new Map<string, string[]>();
  for (const [k, n] of uses) {
    if (n !== 1) continue;
    const [a, b] = k.split('|') as [string, string];
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  let best: XZ[] = [];
  const seen = new Set<string>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: XZ[] = [];
    let prev = '';
    let cur: string | undefined = start;
    while (cur !== undefined && !seen.has(cur)) {
      seen.add(cur);
      loop.push(at.get(cur) as XZ);
      const from: string = prev;
      const options: string[] = (next.get(cur) ?? []).filter((v) => v !== from && !seen.has(v));
      prev = cur;
      cur = options[0];
    }
    if (loop.length > best.length) best = loop;
  }
  return best;
}

/** Inside the ring, or within `margin` metres of its outline. */
const near = (ring: readonly XZ[], margin: number) => (x: number, z: number) =>
  pointInPolygon(x, z, ring) || distanceToPolygonEdge(x, z, ring) <= margin;

// ---------------------------------------------------------------- input

const LatLonRingSchema = z.array(z.tuple([z.number(), z.number()])).optional();
const FeatureListSchema = z.array(z.object({ ring_latlon: LatLonRingSchema })).optional();
/** Research packs name the list `features` or `footprints`; every item may carry a [lat, lon] ring. */
const RefFileSchema = z.object({ features: FeatureListSchema, footprints: FeatureListSchema });
const proj = makeProjection(ORIGIN);

/** Ring in world x/z from a research pack's [lat, lon] pairs (order checked against the city origin). */
function refRing(path: string, index: number): XZ[] {
  const file = RefFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const list = file.features ?? file.footprints ?? [];
  const feature = list[index];
  if (!feature) throw new Error(`${path}: no feature ${index} (has ${list.length})`);
  const pts = feature.ring_latlon;
  if (!pts || pts.length < 3) throw new Error(`${path}: feature ${index} has no ring_latlon area ring`);
  const [a, b] = pts[0] as [number, number];
  const latFirst =
    Math.abs(a - ORIGIN.lat) + Math.abs(b - ORIGIN.lon) < Math.abs(b - ORIGIN.lat) + Math.abs(a - ORIGIN.lon);
  const ring = pts.map(([p, q]): XZ => {
    const l = latFirst ? proj.toLocal(p, q) : proj.toLocal(q, p);
    return [l.x, l.z];
  });
  const first = ring[0] as XZ;
  const last = ring[ring.length - 1] as XZ;
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.01) ring.pop();
  return ring;
}

// ---------------------------------------------------------------- baked city

const readBin = (path: string): ArrayBuffer => {
  const raw = readFileSync(path);
  const bytes = path.endsWith('z') ? gunzipSync(raw) : raw;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

interface Roof {
  /** Outer outline of the roof (same-height roofs sharing corners merge into one). */
  outline: XZ[];
  roofY: number;
  area: number;
}

interface Baked {
  height: (x: number, z: number) => number;
  /** Terrain vertex spacing (m): every chunk tile is one lattice of this step from world (0, 0). */
  cell: number;
  roads: Array<{ cls: string; width: number; sidewalk: number; points: XZ[] }>;
  walks: Array<{ kind: string; width: number; points: XZ[] }>;
  props: Array<{ type: string; x: number; y: number; z: number; scale: number }>;
  roofs: Roof[];
  /** Roof triangles in x–z (for the offset check). */
  roofTris: Array<readonly [XZ, XZ, XZ]>;
}

const nameOf = <T extends Record<string, number>>(table: T, code: number): string =>
  Object.keys(table).find((k) => table[k] === code) ?? `#${code}`;

async function loadBaked(minX: number, minZ: number, maxX: number, maxZ: number): Promise<Baked> {
  const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${PATHS.out}/manifest.json`, 'utf8')));
  const s = manifest.chunkSize;
  const entries = manifest.chunks.filter(
    (c) => (c.cx + 1) * s >= minX && c.cx * s <= maxX && (c.cz + 1) * s >= minZ && c.cz * s <= maxZ,
  );
  const tiles = new Map<string, TerrainTile>();
  for (const c of entries) tiles.set(chunkKey(c.cx, c.cz), decodeTerrainTile(readBin(`${PATHS.out}/${c.terrain}`)));
  const height = (x: number, z: number): number => {
    const cx = Math.floor(x / s);
    const cz = Math.floor(z / s);
    const tile = tiles.get(chunkKey(cx, cz));
    if (!tile) throw new Error(`no baked terrain at ${x.toFixed(0)}, ${z.toFixed(0)}`);
    return tileHeight(tile, cx * s, cz * s, x, z);
  };

  const cell = tiles.values().next().value?.cell ?? s;
  const baked: Baked = { height, cell, roads: [], walks: [], props: [], roofs: [], roofTris: [] };
  const linePoints = (pts: Float32Array, start: number, count: number): XZ[] => {
    const out: XZ[] = [];
    for (let i = 0; i < count; i++) out.push([pts[(start + i) * 3] ?? 0, pts[(start + i) * 3 + 2] ?? 0]);
    return out;
  };
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (const c of entries) {
    if (c.nav) {
      const nav = decodeNav(readBin(`${PATHS.out}/${c.nav}`));
      for (const e of nav.edges) {
        const cls = nameOf(RoadClassCode, e.cls);
        baked.roads.push({
          cls,
          width: e.width,
          sidewalk: SIDEWALK_WIDTH[cls] ?? 0,
          points: linePoints(nav.points, e.pointStart, e.pointCount),
        });
      }
      for (const w of nav.walks) {
        const kind = nameOf(WalkKind, w.kind);
        baked.walks.push({
          kind,
          width: kind === 'sidewalk' ? (ROAD_WIDTH_M.sidewalk ?? 2) : (ROAD_WIDTH_M[kind] ?? 2),
          points: linePoints(nav.points, w.pointStart, w.pointCount),
        });
      }
    }
    if (c.props) {
      for (const p of decodeProps(readBin(`${PATHS.out}/${c.props}`)))
        baked.props.push({
          type: manifest.propTypes[p.type] ?? `#${p.type}`,
          x: p.x + c.cx * s,
          y: p.y,
          z: p.z + c.cz * s,
          scale: p.scale,
        });
    }
    if (c.mesh) addRoofs(await io.readBinary(new Uint8Array(readBin(`${PATHS.out}/${c.mesh}`))), baked);
  }
  return baked;
}

/** Up-facing triangles of the chunk's building meshes, grouped into roofs by shared vertex positions. */
function addRoofs(doc: Awaited<ReturnType<NodeIO['readBinary']>>, baked: Baked): void {
  const p = [0, 0, 0];
  const n = [0, 0, 0];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMaterial()?.getName() !== 'buildings') continue;
      const pos = prim.getAttribute('POSITION');
      const nrm = prim.getAttribute('NORMAL');
      const idx = prim.getIndices();
      if (!pos || !nrm || !idx) continue;
      const parent = new Map<string, string>();
      const find = (k: string): string => {
        let r = k;
        while (parent.get(r) !== r) r = parent.get(r) ?? r;
        parent.set(k, r);
        return r;
      };
      const verts = new Map<string, { x: number; y: number; z: number }>();
      const roofTris: Array<{ keys: readonly [string, string, string]; xz: readonly [XZ, XZ, XZ]; y: number }> = [];
      const world = (i: number): string => {
        pos.getElement(i, p);
        const [x, y, z] = p as [number, number, number];
        const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
        const k = `${Math.round(wx * 20)},${Math.round(wy * 20)},${Math.round(wz * 20)}`;
        if (!verts.has(k)) {
          verts.set(k, { x: wx, y: wy, z: wz });
          parent.set(k, k);
        }
        return k;
      };
      for (let t = 0; t < idx.getCount(); t += 3) {
        nrm.getElement(idx.getScalar(t), n);
        if ((n[1] ?? 0) < ROOF_NORMAL_Y) continue;
        const ks = [world(idx.getScalar(t)), world(idx.getScalar(t + 1)), world(idx.getScalar(t + 2))] as const;
        parent.set(find(ks[1]), find(ks[0]));
        parent.set(find(ks[2]), find(ks[0]));
        const xz = ks.map((k): XZ => {
          const v = verts.get(k) as { x: number; z: number };
          return [v.x, v.z];
        });
        const tri = [xz[0] as XZ, xz[1] as XZ, xz[2] as XZ] as const;
        baked.roofTris.push(tri);
        roofTris.push({ keys: ks, xz: tri, y: Math.max(...ks.map((k) => verts.get(k)?.y ?? -Infinity)) });
      }
      const groups = new Map<string, { tris: Array<readonly [XZ, XZ, XZ]>; y: number; area: number }>();
      for (const t of roofTris) {
        const r = find(t.keys[0]);
        const g = groups.get(r) ?? { tris: [], y: -Infinity, area: 0 };
        const [a, b, c] = t.xz;
        g.tris.push(t.xz);
        g.y = Math.max(g.y, t.y);
        g.area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
        groups.set(r, g);
      }
      for (const g of groups.values()) {
        const outline = triangleOutline(g.tris);
        if (outline.length >= 3) baked.roofs.push({ outline, roofY: g.y, area: g.area });
      }
    }
  }
}

const COVER_CELL = 2;

/** 2 m cells (`i,j` keys) whose centre lies inside a baked roof triangle. */
function roofCells(tris: Baked['roofTris']): Set<string> {
  const cells = new Set<string>();
  for (const [a, b, c] of tris) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-6) continue;
    for (let i = Math.floor(Math.min(a[0], b[0], c[0]) / COVER_CELL); i <= Math.max(a[0], b[0], c[0]) / COVER_CELL; i++)
      for (
        let j = Math.floor(Math.min(a[1], b[1], c[1]) / COVER_CELL);
        j <= Math.max(a[1], b[1], c[1]) / COVER_CELL;
        j++
      ) {
        const x = (i + 0.5) * COVER_CELL;
        const z = (j + 0.5) * COVER_CELL;
        const w0 = ((b[0] - x) * (c[1] - z) - (b[1] - z) * (c[0] - x)) / area;
        const w1 = ((c[0] - x) * (a[1] - z) - (c[1] - z) * (a[0] - x)) / area;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) cells.add(`${i},${j}`);
      }
  }
  return cells;
}

/** Share of the ring's 2 m cells that are roof cells when the ring is shifted by (di, dj) cells. */
function roofCoverage(
  ringCells: ReadonlyArray<readonly [number, number]>,
  roofs: Set<string>,
  di: number,
  dj: number,
): number {
  let hit = 0;
  for (const [i, j] of ringCells) if (roofs.has(`${i + di},${j + dj}`)) hit++;
  return ringCells.length === 0 ? 0 : hit / ringCells.length;
}

// ---------------------------------------------------------------- site

interface Stats {
  min: number;
  max: number;
  mean: number;
}
const stats = (v: readonly number[]): Stats => ({
  min: r2(v.reduce((a, b) => Math.min(a, b), Infinity)),
  max: r2(v.reduce((a, b) => Math.max(a, b), -Infinity)),
  mean: r2(v.reduce((a, b) => a + b, 0) / v.length),
});

export async function buildSite(
  id: string,
  ring: readonly XZ[],
  extra: Record<string, unknown> = {},
  terrainStep?: number,
): Promise<void> {
  const frame = orientedFrame(ring);
  const bl = (q: XZ): XY => toBlender(frame, q);
  const xs = ring.map((q) => q[0]);
  const zs = ring.map((q) => q[1]);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const baked = await loadBaked(
    minX - NEIGHBOUR_REACH - 10,
    minZ - NEIGHBOUR_REACH - 10,
    maxX + NEIGHBOUR_REACH + 10,
    maxZ + NEIGHBOUR_REACH + 10,
  );

  // Terrain grid, origin = south-west corner in Blender XY, rows run north (+Y), columns east (+X).
  const step = terrainStep ?? (id === 'erbil_citadel' ? 5 : gridStep(ring));
  const bx0 = Math.floor((minX - TERRAIN_MARGIN - frame.cx) / step) * step;
  const bx1 = Math.ceil((maxX + TERRAIN_MARGIN - frame.cx) / step) * step;
  const by0 = Math.floor((-(maxZ - frame.cz) - TERRAIN_MARGIN) / step) * step;
  const by1 = Math.ceil((-(minZ - frame.cz) + TERRAIN_MARGIN) / step) * step;
  const rows: number[][] = [];
  for (let y = by0; y <= by1 + 1e-6; y += step) {
    const row: number[] = [];
    for (let x = bx0; x <= bx1 + 1e-6; x += step) row.push(r2(baked.height(frame.cx + x, frame.cz - y)));
    rows.push(row);
  }
  const inside: number[] = [];
  for (let x = minX; x <= maxX; x += 1)
    for (let z = minZ; z <= maxZ; z += 1) {
      if (pointInPolygon(x, z, ring)) inside.push(baked.height(x, z));
    }
  const outline: Array<{ x: number; z: number; y: number }> = [];
  for (const run of clipPolyline([...ring, ring[0] as XZ], () => true, 1))
    for (const [x, z] of run) outline.push({ x, z, y: baked.height(x, z) });
  const outlineStats = stats(outline.map((o) => o.y));
  const insideStats = stats(inside.length > 0 ? inside : outline.map((o) => o.y));
  const sides: Record<string, number[]> = { north: [], east: [], south: [], west: [] };
  for (const o of outline) {
    const bearing = (Math.atan2(o.x - frame.cx, -(o.z - frame.cz)) * 180) / Math.PI;
    const side = Math.abs(bearing) <= 45 ? 'north' : Math.abs(bearing) >= 135 ? 'south' : bearing > 0 ? 'east' : 'west';
    sides[side]?.push(o.y);
  }
  const sideMeans = Object.fromEntries(
    Object.entries(sides)
      .filter(([, v]) => v.length > 0)
      .map(([k, v]) => [k, r2(v.reduce((a, b) => a + b, 0) / v.length)]),
  );

  const nearBaked = near(ring, BAKED_MARGIN);
  const insideRing = (x: number, z: number): boolean => pointInPolygon(x, z, ring);
  const lenOf = (pts: readonly XZ[]): number =>
    pts.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - (pts[i] as XZ)[0], q[1] - (pts[i] as XZ)[1]), 0);
  const roads = baked.roads.flatMap((r) =>
    clipPolyline(r.points, nearBaked, 2).map((pts) => ({
      cls: r.cls,
      width: r.width,
      sidewalk: r.sidewalk,
      insideM: r1(clipPolyline(pts, insideRing, 1).reduce((a, q) => a + lenOf(q), 0)),
      gap: r1(Math.max(0, Math.min(...pts.map(([x, z]) => distanceToPolygonEdge(x, z, ring))) - r.width / 2)),
      points: pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1).map(bl),
    })),
  );
  const walks = baked.walks.flatMap((w) =>
    clipPolyline(w.points, nearBaked, 2).map((pts) => ({
      kind: w.kind,
      width: w.width,
      insideM: r1(clipPolyline(pts, insideRing, 1).reduce((a, q) => a + lenOf(q), 0)),
      points: pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1).map(bl),
    })),
  );
  const props = baked.props
    .filter((p) => nearBaked(p.x, p.z))
    .map((p) => ({ type: p.type, at: bl([p.x, p.z]), y: r2(p.y), scale: r2(p.scale), inside: insideRing(p.x, p.z) }));
  const reach = near(ring, NEIGHBOUR_REACH);
  const buildings = baked.roofs
    .filter((r) => r.outline.some(([x, z]) => reach(x, z)))
    .map((r) => {
      const c = r.outline.reduce<[number, number]>(
        (a, q) => [a[0] + q[0] / r.outline.length, a[1] + q[1] / r.outline.length],
        [0, 0],
      );
      return {
        outline: r.outline.map(bl),
        roofY: r2(r.roofY),
        area: Math.round(r.area),
        ground: r2(baked.height(c[0], c[1])),
        inside: insideRing(c[0], c[1]),
        gap: r1(
          Math.max(
            0,
            Math.min(...r.outline.map(([x, z]) => (insideRing(x, z) ? 0 : distanceToPolygonEdge(x, z, ring)))),
          ),
        ),
      };
    })
    .sort((a, b) => a.gap - b.gap);

  // Offset check: does the ring sit better on the baked roofs a few metres away?
  const roofs = roofCells(baked.roofTris);
  const ringCells: Array<[number, number]> = [];
  for (let i = Math.floor(minX / COVER_CELL); i <= maxX / COVER_CELL; i++)
    for (let j = Math.floor(minZ / COVER_CELL); j <= maxZ / COVER_CELL; j++)
      if (pointInPolygon((i + 0.5) * COVER_CELL, (j + 0.5) * COVER_CELL, ring)) ringCells.push([i, j]);
  const zero = roofCoverage(ringCells, roofs, 0, 0);
  let best = { dx: 0, dz: 0, cover: zero };
  const reachCells = 15;
  for (let di = -reachCells; di <= reachCells; di++)
    for (let dj = -reachCells; dj <= reachCells; dj++) {
      const cover = roofCoverage(ringCells, roofs, di, dj);
      if (cover > best.cover + 1e-9) best = { dx: di * COVER_CELL, dz: dj * COVER_CELL, cover };
    }
  const offset =
    // A best fit on the search edge is a neighbour, not this building.
    best.cover >= 0.6 &&
    best.cover - zero >= 0.3 &&
    Math.hypot(best.dx, best.dz) >= 6 &&
    Math.max(Math.abs(best.dx), Math.abs(best.dz)) < reachCells * COVER_CELL
      ? {
          dx: best.dx,
          dz: best.dz,
          coverHere: r2(zero),
          coverShifted: r2(best.cover),
          shiftedRing: ring.map(([x, z]) => bl([x + best.dx, z + best.dz])),
        }
      : null;

  const geo = proj.toGeo(frame.cx, frame.cz);
  const site = {
    id,
    generatedAt: new Date().toISOString(),
    notes:
      'World: x east, z south, y = elevation - 426.5 m. Blender XY = (x - cx, -(z - cz)), Z = world y - groundY. ' +
      'Heading 180 = no rotation. terrain.rows[r][c] is at Blender (origin[0] + c*step, origin[1] + r*step), rows run north.',
    frame: {
      cx: r2(frame.cx),
      cz: r2(frame.cz),
      halfLong: r2(frame.halfLong),
      halfShort: r2(frame.halfShort),
      angle: frame.angle,
      lat: geo.lat,
      lon: geo.lon,
    },
    footprint: {
      world: ring.map(([x, z]) => [r2(x), r2(z)]),
      blender: ring.map(bl),
      latlon: ring.map(([x, z]) => {
        const g = proj.toGeo(x, z);
        return [Number(g.lat.toFixed(7)), Number(g.lon.toFixed(7))];
      }),
      sizeM: [r1(maxX - minX), r1(maxZ - minZ)],
    },
    terrain: {
      origin: [bx0, by0],
      step,
      cols: rows[0]?.length ?? 0,
      rowCount: rows.length,
      rows,
      inside: insideStats,
      outline: outlineStats,
      outlineBySide: sideMeans,
      groundY_max: Math.max(insideStats.max, outlineStats.max),
      groundY_min: Math.min(insideStats.min, outlineStats.min),
    },
    baked: { roads, walks, props, buildings, roofCover: r2(zero), offset },
    ...extra,
  };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(`${OUT_DIR}/${id}.json`, JSON.stringify(site));
  writeFileSync(`${OUT_DIR}/${id}.md`, sheetText(site));
  writePlot(id, site, ring.map(bl), baked, frame);
  console.log(`${id}: centre ${site.frame.cx}, ${site.frame.cz}; terrain ${insideStats.min}..${insideStats.max}`);
}

type Site = {
  id: string;
  note?: string;
  frame: { cx: number; cz: number; halfLong: number; halfShort: number; lat: number; lon: number };
  footprint: { sizeM: number[] };
  terrain: {
    inside: Stats;
    outline: Stats;
    outlineBySide: Record<string, number>;
    groundY_max: number;
    groundY_min: number;
    step: number;
  };
  baked: {
    roads: Array<{ cls: string; width: number; insideM: number; gap: number }>;
    walks: Array<{ kind: string; insideM: number }>;
    props: Array<{ type: string; inside: boolean }>;
    buildings: Array<{ roofY: number; inside: boolean; gap: number; area: number }>;
    roofCover: number;
    offset: { dx: number; dz: number; coverHere: number; coverShifted: number } | null;
  };
};

function sheetText(s: Site): string {
  const t = s.terrain;
  const sides = Object.entries(t.outlineBySide).sort((a, b) => a[1] - b[1]);
  const low = sides[0];
  const high = sides[sides.length - 1];
  const fall = r2(t.groundY_max - t.groundY_min);
  const sum = (v: Array<{ insideM: number }>): number => r1(v.reduce((a, q) => a + q.insideM, 0));
  const roadIn = s.baked.roads.filter((r) => r.insideM > 0);
  const walkIn = s.baked.walks.filter((r) => r.insideM > 0);
  const touching = s.baked.roads.filter((r) => r.insideM === 0 && r.gap <= 3);
  const propIn = s.baked.props.filter((p) => p.inside);
  const count = (v: Array<{ type: string }>): string =>
    Object.entries(v.reduce<Record<string, number>>((a, p) => ({ ...a, [p.type]: (a[p.type] ?? 0) + 1 }), {}))
      .map(([k, n]) => `${n} ${k}`)
      .join(', ');
  const own = s.baked.buildings.filter((b) => b.inside);
  const next = s.baked.buildings.filter((b) => !b.inside);
  const lines = [
    `# Site: ${s.id}`,
    '',
    `- Frame centre (Blender origin): world x ${s.frame.cx}, z ${s.frame.cz} = ${s.frame.lat.toFixed(6)} N, ${s.frame.lon.toFixed(6)} E. Oriented rect ${r1(s.frame.halfLong * 2)} × ${r1(s.frame.halfShort * 2)} m; footprint bbox ${s.footprint.sizeM.join(' × ')} m (x × z).`,
    `- Terrain inside: ${t.inside.min} … ${t.inside.max} (mean ${t.inside.mean}); outline ${t.outline.min} … ${t.outline.max}. Fall ${fall} m → plinth ≥ ${r1(fall + 1)} m below a groundY of ${t.groundY_min}.`,
    `- Low side: ${low ? `${low[0]} (${low[1]})` : '-'}; high side: ${high ? `${high[0]} (${high[1]})` : '-'}. Outline means by side: ${sides.map(([k, v]) => `${k} ${v}`).join(', ')}.`,
    `- groundY_max ${t.groundY_max}, groundY_min ${t.groundY_min}. Grid ${t.step} m, footprint + 30 m.`,
    roadIn.length > 0
      ? `- CONFLICT roads inside the footprint: ${sum(roadIn)} m (${[...new Set(roadIn.map((r) => `${r.cls} ${r.width} m`))].join(', ')}).`
      : '- No baked road centreline inside the footprint.',
    touching.length > 0
      ? `- Roads whose carriageway edge comes within 3 m of the outline: ${[...new Set(touching.map((r) => `${r.cls} ${r.width} m`))].join(', ')} (min gap ${Math.min(...touching.map((r) => r.gap))} m).`
      : '- No road carriageway within 3 m of the outline.',
    walkIn.length > 0
      ? `- Walks inside: ${sum(walkIn)} m (${[...new Set(walkIn.map((w) => w.kind))].join(', ')}).`
      : '- No baked walk inside the footprint.',
    propIn.length > 0
      ? `- CONFLICT props inside (not removed by the override): ${count(propIn)}.`
      : '- No baked props inside.',
    `- Baked roofs inside (the override has to hide them): ${own.length}${own.length > 0 ? `, roof y up to ${Math.max(...own.map((b) => b.roofY))}` : ''}.`,
    `- Neighbours within 60 m: ${next.length}; nearest ${next
      .slice(0, 4)
      .map((b) => `${b.gap} m (roof ${b.roofY})`)
      .join(', ')}.`,
    s.baked.offset
      ? `- POSSIBLE OFFSET (check against the photos; a park or plaza ring can fit a neighbour by chance): the ring covers baked roofs ${Math.round(s.baked.offset.coverHere * 100)} %; shifted by (${s.baked.offset.dx}, ${s.baked.offset.dz}) m world x/z it covers ${Math.round(s.baked.offset.coverShifted * 100)} %. Both rings are in the JSON (baked.offset.shiftedRing).`
      : `- Ring vs bake: baked roofs cover ${Math.round(s.baked.roofCover * 100)} % of the ring; no better fit within 30 m.`,
    ...(s.note ? [`- ${s.note}`] : []),
    '',
    `Files: ${s.id}.json (all data, Blender XY), ${s.id}.png (plot).`,
  ];
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- plot

function writePlot(
  id: string,
  site: { terrain: { origin: number[]; step: number; rows: number[][] } } & Record<string, unknown>,
  ring: readonly XY[],
  baked: Baked,
  frame: OrientedRect,
): void {
  const bl = (q: XZ): XY => toBlender(frame, q);
  const xsB = ring.map((q) => q[0]);
  const ysB = ring.map((q) => q[1]);
  const pad = NEIGHBOUR_REACH;
  const minX = Math.min(...xsB) - pad;
  const maxX = Math.max(...xsB) + pad;
  const minY = Math.min(...ysB) - pad;
  const maxY = Math.max(...ysB) + pad;
  const scale = (PLOT_PX - 110) / Math.max(maxX - minX, maxY - minY);
  // Square canvas: qlmanage renders thumbnails square and would crop a tall or wide one.
  const W = PLOT_PX;
  const H = PLOT_PX;
  const px = (x: number): number => r1(20 + (x - minX) * scale);
  const py = (y: number): number => r1(70 + (maxY - y) * scale);
  const path = (pts: readonly XY[], close: boolean): string =>
    pts.map((q, i) => `${i === 0 ? 'M' : 'L'}${px(q[0])},${py(q[1])}`).join('') + (close ? 'Z' : '');
  const out: string[] = [];
  const { origin, step, rows } = site.terrain;
  const all = rows.flat();
  const lo = all.reduce((a, b) => Math.min(a, b), Infinity);
  const hi = all.reduce((a, b) => Math.max(a, b), -Infinity);
  const colour = (h: number): string => {
    const t = hi - lo < 1e-6 ? 0.5 : (h - lo) / (hi - lo);
    return `hsl(${Math.round(220 - t * 190)},55%,${Math.round(78 - t * 18)}%)`;
  };
  const cellPx = step * scale;
  // Large sites: shade every k-th sample as a k×k block so the SVG stays small enough for qlmanage.
  const k = Math.max(1, Math.ceil(6 / cellPx));
  rows.forEach((row, r) =>
    row.forEach((h, c) => {
      if (r % k !== 0 || c % k !== 0) return;
      const x = (origin[0] ?? 0) + c * step;
      const y = (origin[1] ?? 0) + r * step;
      out.push(
        `<rect x="${px(x - step / 2)}" y="${py(y - step / 2 + k * step)}" width="${r1(k * cellPx + 0.5)}" height="${r1(k * cellPx + 0.5)}" fill="${colour(h)}"/>`,
      );
    }),
  );
  const every = Math.max(1, Math.ceil(48 / cellPx));
  rows.forEach((row, r) =>
    row.forEach((h, c) => {
      if (r % every !== 0 || c % every !== 0) return;
      const x = (origin[0] ?? 0) + c * step;
      const y = (origin[1] ?? 0) + r * step;
      out.push(`<text x="${px(x)}" y="${py(y)}" class="h">${h.toFixed(1)}</text>`);
    }),
  );
  const inView = (q: XY): boolean => q[0] >= minX && q[0] <= maxX && q[1] >= minY && q[1] <= maxY;
  for (const roof of baked.roofs) {
    const hull = roof.outline.map(bl);
    if (!hull.some(inView)) continue;
    out.push(`<path d="${path(hull, true)}" class="b"/>`);
    const c = hull.reduce<[number, number]>((a, q) => [a[0] + q[0] / hull.length, a[1] + q[1] / hull.length], [0, 0]);
    if (roof.area * scale * scale > 900)
      out.push(`<text x="${px(c[0])}" y="${py(c[1])}" class="r">${roof.roofY.toFixed(0)}</text>`);
  }
  const view = (pts: readonly XZ[]): XY[][] => clipPolyline(pts, (x, z) => inView(bl([x, z])), 2).map((p) => p.map(bl));
  for (const r of baked.roads)
    for (const p of view(r.points)) {
      out.push(`<path d="${path(p, false)}" class="sw" stroke-width="${r1((r.width + 2 * r.sidewalk) * scale)}"/>`);
      out.push(`<path d="${path(p, false)}" class="rd" stroke-width="${r1(r.width * scale)}"/>`);
    }
  for (const w of baked.walks) for (const p of view(w.points)) out.push(`<path d="${path(p, false)}" class="wk"/>`);
  for (const p of baked.props) {
    const q = bl([p.x, p.z]);
    if (!inView(q)) continue;
    const kind = p.type.startsWith('tree') ? 'tr' : p.type === 'lamp' ? 'lp' : 'tk';
    const rad = kind === 'tr' ? 2.4 * p.scale : kind === 'lp' ? 0.6 : 1;
    out.push(`<circle cx="${px(q[0])}" cy="${py(q[1])}" r="${r1(Math.max(2.5, rad * scale))}" class="${kind}"/>`);
  }
  const offset = (site['baked'] as { offset: { shiftedRing: XY[] } | null }).offset;
  if (offset) out.push(`<path d="${path(offset.shiftedRing, true)}" class="off"/>`);
  out.push(`<path d="${path(ring, true)}" class="fp"/>`);
  out.push(`<circle cx="${px(0)}" cy="${py(0)}" r="5" class="o"/>`);
  for (const key of ['crown', 'ramps', 'gate'] as const) {
    const v = site[key];
    if (key === 'crown' && Array.isArray(v)) out.push(`<path d="${path(v as XY[], true)}" class="cr"/>`);
    if (key === 'ramps' && Array.isArray(v))
      for (const ramp of v as Array<{ path: XY[]; width: number }>)
        out.push(`<path d="${path(ramp.path, false)}" class="rp" stroke-width="${r1(ramp.width * scale)}"/>`);
    if (key === 'gate' && v && typeof v === 'object' && 'centre' in v) {
      const g = (v as { centre: XY }).centre;
      out.push(`<rect x="${px(g[0]) - 6}" y="${py(g[1]) - 6}" width="12" height="12" class="gt"/>`);
    }
  }
  const bar = 10;
  out.push(
    `<rect x="0" y="0" width="${W}" height="62" fill="#fff"/>`,
    `<text x="20" y="26" class="t">${id}: terrain y ${lo.toFixed(1)} … ${hi.toFixed(1)} (blue low → tan high), grid ${step} m, Blender XY around the frame centre (dot)</text>`,
    `<text x="20" y="50" class="l">red = footprint · grey = baked roofs (roof y) · dark = road, light = sidewalk · dotted = walks · green trees · yellow lamps · blue tanks${offset ? ' · magenta = ring shifted onto the bake' : ''}</text>`,
    `<g transform="translate(${W - 50},${H - 70})"><path d="M0,-30 L10,0 L0,-6 L-10,0 Z" fill="#000"/><text x="0" y="16" class="n">N</text></g>`,
    `<g transform="translate(20,${H - 24})"><rect width="${r1(bar * scale)}" height="6" fill="#000"/><text x="${r1(bar * scale) + 8}" y="7" class="l">${bar} m</text></g>`,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<style>
.h{font:10px sans-serif;fill:#223;text-anchor:middle;dominant-baseline:middle}
.r{font:bold 11px sans-serif;fill:#333;text-anchor:middle}
.t{font:bold 16px sans-serif}.l{font:13px sans-serif}.n{font:bold 14px sans-serif;text-anchor:middle}
.b{fill:#8888;stroke:#444;stroke-width:1}
.sw{fill:none;stroke:#d8d4cc;stroke-opacity:.8;stroke-linecap:round}
.rd{fill:none;stroke:#555;stroke-opacity:.75;stroke-linecap:round}
.wk{fill:none;stroke:#963;stroke-width:1.5;stroke-dasharray:3 3}
.tr{fill:#2a2a;stroke:#060}.lp{fill:#fd0;stroke:#860}.tk{fill:#39f;stroke:#036}
.fp{fill:none;stroke:#e00;stroke-width:3}.off{fill:none;stroke:#d0d;stroke-width:2;stroke-dasharray:8 4}
.cr{fill:none;stroke:#a40;stroke-width:2}.rp{fill:none;stroke:#a40;stroke-opacity:.35}.gt{fill:#a40}
.o{fill:#000}
</style>
<rect width="${W}" height="${H}" fill="#fff"/>
${out.join('\n')}
</svg>`;
  const dir = `${OUT_DIR}/.svg`;
  mkdirSync(dir, { recursive: true });
  const svgPath = `${dir}/${id}.svg`;
  writeFileSync(svgPath, svg);
  execFileSync('qlmanage', ['-t', '-s', String(Math.max(W, H)), '-o', dir, svgPath], {
    stdio: 'ignore',
    timeout: 120_000,
  });
  renameSync(`${svgPath}.png`, `${OUT_DIR}/${id}.png`);
  rmSync(svgPath);
}

// ---------------------------------------------------------------- citadel extras

const CitadelSchema = z.object({
  tell: z.object({
    ring: z.array(z.tuple([z.number(), z.number()])),
    ramps: z.array(z.object({ path: z.array(z.tuple([z.number(), z.number()])), width: z.number() })),
  }),
});

/** Crown, ramps and the Grand Gate (as build_erbil_citadel.py places it) in the footprint's Blender XY. */
function citadelExtras(ring: readonly XZ[]): Record<string, unknown> {
  const frame = orientedFrame(ring);
  const bl = (q: XZ): XY => toBlender(frame, q);
  const { tell } = CitadelSchema.parse(JSON.parse(readFileSync('tools/landmarks/erbil_citadel.json', 'utf8')));
  const gIn = bl([67.8, -2.4]);
  const gFar = bl([60.9, -31.2]);
  const len = Math.hypot(gFar[0] - gIn[0], gFar[1] - gIn[1]);
  const axis: XY = [(gFar[0] - gIn[0]) / len, (gFar[1] - gIn[1]) / len];
  return {
    note:
      'Citadel: the tell is in the bake, so model in absolute world heights (groundY 0, Blender Z = world y). ' +
      'crown, ramps (lower town first, gate last) and gate (as build_erbil_citadel.py places it) are in the JSON.',
    crown: tell.ring.map(bl),
    ramps: tell.ramps.map((r) => ({ width: r.width, path: r.path.map(bl) })),
    gate: { crownVertex: gIn, axis: axis.map(r2), centre: [r2(gIn[0] + axis[0] * 3), r2(gIn[1] + axis[1] * 3)] },
  };
}

/** Blender-XY boxes the ground sheet samples at 0.5 m: the ramps, the Grand Gate passage and the north road. */
function citadelDetail(ring: readonly XZ[]): Array<{ name: string; min: XY; max: XY }> {
  const frame = orientedFrame(ring);
  const extras = citadelExtras(ring) as { ramps: Array<{ width: number; path: XY[] }>; gate: { centre: XY } };
  const box = (name: string, pts: readonly XY[], pad: number): { name: string; min: XY; max: XY } => ({
    name,
    min: [Math.min(...pts.map((p) => p[0])) - pad, Math.min(...pts.map((p) => p[1])) - pad],
    max: [Math.max(...pts.map((p) => p[0])) + pad, Math.max(...pts.map((p) => p[1])) + pad],
  });
  const road = LANDMARK_OVERRIDES.find((o) => o.id === 'erbil_citadel')?.areas.filter((a) => a.pedestrian)[1];
  if (!road) throw new Error('erbil_citadel has no north road pedestrian area');
  const [gx, gy] = extras.gate.centre;
  return [
    ...extras.ramps.map((r, i) => box(`ramp ${i}`, r.path, r.width / 2 + 8)),
    box('gate passage', [[gx, gy]], 16),
    box(
      'north road',
      road.outline.map((q) => toBlender(frame, q)),
      4,
    ),
  ];
}

/**
 * The ground sheet a modeller drapes on (<id>.ground.json): the visible terrain at 1 m over the site sheet's box,
 * 0.5 m over the detail boxes, and the terrain's own vertices with the rule that reproduces it exactly.
 */
async function writeGround(id: string, ring: readonly XZ[]): Promise<void> {
  const frame = orientedFrame(ring);
  const xs = ring.map((q) => q[0]);
  const zs = ring.map((q) => q[1]);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const baked = await loadBaked(minX - 40, minZ - 40, maxX + 40, maxZ + 40);
  const min: XY = [minX - TERRAIN_MARGIN - frame.cx, -(maxZ - frame.cz) - TERRAIN_MARGIN];
  const max: XY = [maxX + TERRAIN_MARGIN - frame.cx, -(minZ - frame.cz) + TERRAIN_MARGIN];
  const detail = id === 'erbil_citadel' ? citadelDetail(ring) : [];
  const c = baked.cell;
  const sheet = {
    id,
    generatedAt: new Date().toISOString(),
    frame: { cx: frame.cx, cz: frame.cz },
    notes:
      'World: x east, z south. Blender XY = (x - cx, -(z - cz)), Z = world y (groundY 0). Every grid: rows[r][c] is at ' +
      'Blender (origin[0] + c*step, origin[1] + r*step), rows run north.',
    sampled:
      `Sees = stands: every node is the baked terrain tile (public/city) at that point, interpolated on the tile's own ` +
      `triangles (tileHeight), which is the drawn terrain mesh and the Rapier heightfield alike (measured in game: ` +
      `max |mesh - heightfield| 0.001 m), so there is no second grid.`,
    reproduce:
      `The visible ground is flat triangles on a ${c} m lattice of world x, z multiples of ${c} (= \`native\`), each ` +
      `cell split along its south-west to north-east diagonal. A bilinear drape of the 1 m grid is off by up to 0.22 m ` +
      `at creases (p99 0.04 m); to stay within 3 cm put drape vertices on every \`native\` vertex and on every cell ` +
      `edge and SW-NE diagonal crossing (or sample \`native\` with that rule at <= 0.5 m spacing on flat parts only).`,
    terrain: sampleGrid(baked.height, frame, min, max, 1),
    detail: detail.map((d) => ({ name: d.name, ...sampleGrid(baked.height, frame, d.min, d.max, 0.5) })),
    native: { diagonal: 'SW-NE', ...nativeGrid(baked.height, frame, c, min, max) },
  };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(`${OUT_DIR}/${id}.ground.json`, JSON.stringify(sheet));
  console.log(
    `${id}.ground.json: 1 m ${sheet.terrain.cols} x ${sheet.terrain.rowCount}, native ${c} m ` +
      `${sheet.native.cols} x ${sheet.native.rowCount}, 0.5 m: ${sheet.detail.map((d) => `${d.name} ${d.cols} x ${d.rowCount}`).join(', ')}`,
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const ground = args.indexOf('--ground');
  if (ground >= 0) args.splice(ground, 1);
  const stepAt = args.indexOf('--step');
  const step = stepAt < 0 ? undefined : Number(args.splice(stepAt, 2)[1]);
  if (step !== undefined && !(step > 0)) throw new Error('--step needs a positive number of metres');
  const [id, file, index] = args;
  if (!id || !/^[a-z0-9_]+$/.test(id))
    throw new Error('usage: npm run landmark:site -- <snake_case id> [<footprint.json> [<feature index>]]');
  let ring: XZ[];
  if (file) ring = refRing(file, Number(index ?? 0));
  else {
    const o = LANDMARK_OVERRIDES.find((l) => l.id === id);
    if (!o) throw new Error(`${id} is not in LANDMARK_OVERRIDES; pass a footprint.json`);
    ring = o.footprint.map(([x, z]): XZ => [x, z]);
  }
  if (ground >= 0) await writeGround(id, ring);
  else await buildSite(id, ring, id === 'erbil_citadel' ? citadelExtras(ring) : {}, step);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
