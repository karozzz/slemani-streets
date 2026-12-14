import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { decodeNav, EdgeFlag } from '../../src/engine/nav/NavData.ts';
import { chunkKey, decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { WorldManifestSchema, type WorldManifest } from '../../src/engine/streaming/Manifest.ts';
import {
  MapClass,
  encodeMap,
  hillshade,
  simplifyPolyline,
  type MapRoad,
  type StreetName,
} from '../../src/engine/streaming/MapFormat.ts';
import { PATHS } from './00-config.ts';
import { loadStreetNames, type XZ } from './04-normalize.ts';

/** Metres per map pixel. */
export const MAP_CELL = 8;
/** Road polyline simplification tolerance (m). */
const ROAD_TOLERANCE = 1.5;
/** Roof triangles: normal.y above this counts as a building footprint. */
const ROOF_NORMAL_Y = 0.7;

/** A lane-graph edge takes the name of the source road its middle point lies on, within this distance (m). */
const NAME_SNAP_M = 1;
const NAME_GRID_M = 50;

type Log = (m: string) => void;

/**
 * Street names for the map roads: each road's middle point is matched to the nearest named Overture centreline (nav
 * edges are densified pieces of those lines, so a match is ~0 m away). Returns the deduped table and a name index per
 * road (-1 = unnamed). Pure; unit-tested.
 */
export function nameRoads(
  roads: readonly MapRoad[],
  points: readonly number[],
  named: ReadonlyArray<{ name: StreetName; points: readonly XZ[] }>,
): { names: StreetName[]; index: number[] } {
  const grid = new Map<string, Array<[XZ, XZ, number]>>();
  const cell = (x: number, z: number): string => `${Math.floor(x / NAME_GRID_M)},${Math.floor(z / NAME_GRID_M)}`;
  const names: StreetName[] = [];
  const ids = new Map<string, number>();
  named.forEach(({ name, points: line }) => {
    const key = JSON.stringify([name.ckb, name.en, name.ar, name.number]);
    let id = ids.get(key);
    if (id === undefined) {
      id = names.push(name) - 1;
      ids.set(key, id);
    }
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1] as XZ;
      const b = line[i] as XZ;
      // Segments longer than a grid cell register in every cell their bounding box spans.
      for (
        let gz = Math.floor(Math.min(a[1], b[1]) / NAME_GRID_M);
        gz <= Math.floor(Math.max(a[1], b[1]) / NAME_GRID_M);
        gz++
      )
        for (
          let gx = Math.floor(Math.min(a[0], b[0]) / NAME_GRID_M);
          gx <= Math.floor(Math.max(a[0], b[0]) / NAME_GRID_M);
          gx++
        ) {
          const k = `${gx},${gz}`;
          const list = grid.get(k);
          if (list) list.push([a, b, id]);
          else grid.set(k, [[a, b, id]]);
        }
    }
  });
  const index = roads.map((r) => {
    const m = r.pointStart + Math.floor(r.pointCount / 2);
    const x = points[m * 2] ?? 0;
    const z = points[m * 2 + 1] ?? 0;
    let best = -1;
    let bestD = NAME_SNAP_M;
    for (const [a, b, id] of grid.get(cell(x, z)) ?? []) {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
      if (d <= bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  });
  // Keep only names some road uses, renumbered.
  const used = new Map<number, number>();
  const kept: StreetName[] = [];
  const remapped = index.map((i) => {
    if (i < 0) return -1;
    let j = used.get(i);
    if (j === undefined) {
      j = kept.push(names[i] as StreetName) - 1;
      used.set(i, j);
    }
    return j;
  });
  return { names: kept, index: remapped };
}

async function readBin(path: string): Promise<ArrayBuffer> {
  const raw = await readFile(path);
  const bytes = path.endsWith('z') ? gunzipSync(raw) : raw;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function farHeight(far: TerrainTile, radius: number, x: number, z: number): number {
  const fx = Math.max(0, Math.min(far.n - 1.001, (x + radius) / far.cell));
  const fz = Math.max(0, Math.min(far.n - 1.001, (z + radius) / far.cell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const h = (a: number, b: number): number => far.heights[b * far.n + a] ?? 0;
  return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
}

/** Marks pixels whose centre lies inside a roof triangle as buildings. */
function rasterTriangle(
  classes: Uint8Array,
  w: number,
  h: number,
  minX: number,
  minZ: number,
  t: readonly number[],
): void {
  const [ax, az, bx, bz, cx, cz] = t as [number, number, number, number, number, number];
  const px0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - minX) / MAP_CELL));
  const px1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) - minX) / MAP_CELL));
  const pz0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - minZ) / MAP_CELL));
  const pz1 = Math.min(h - 1, Math.floor((Math.max(az, bz, cz) - minZ) / MAP_CELL));
  const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  if (Math.abs(area) < 1e-6) return;
  let hit = false;
  for (let pz = pz0; pz <= pz1; pz++) {
    const z = minZ + (pz + 0.5) * MAP_CELL;
    for (let px = px0; px <= px1; px++) {
      const x = minX + (px + 0.5) * MAP_CELL;
      const w0 = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / area;
      const w1 = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        classes[pz * w + px] = MapClass.building;
        hit = true;
      }
    }
  }
  // Small roofs between pixel centres still show as one pixel.
  if (!hit) {
    const px = Math.floor(((ax + bx + cx) / 3 - minX) / MAP_CELL);
    const pz = Math.floor(((az + bz + cz) / 3 - minZ) / MAP_CELL);
    if (px >= 0 && pz >= 0 && px < w && pz < h) classes[pz * w + px] = MapClass.building;
  }
}

async function rasterBuildings(
  manifest: WorldManifest,
  classes: Uint8Array,
  w: number,
  h: number,
  minX: number,
  minZ: number,
): Promise<number> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  let roofs = 0;
  const p = [0, 0, 0];
  for (const key of manifest.lod.tiles) {
    const doc = await io.readBinary(new Uint8Array(await readBin(`${PATHS.out}/lod/${key}.glbz`)));
    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const m = node.getWorldMatrix();
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        const nrm = prim.getAttribute('NORMAL');
        const idx = prim.getIndices();
        if (!pos || !nrm || !idx) continue;
        const world = (i: number): [number, number] => {
          pos.getElement(i, p);
          const [x, y, z] = p as [number, number, number];
          return [m[0] * x + m[4] * y + m[8] * z + m[12], m[2] * x + m[6] * y + m[10] * z + m[14]];
        };
        const n = [0, 0, 0];
        for (let t = 0; t < idx.getCount(); t += 3) {
          const a = idx.getScalar(t);
          nrm.getElement(a, n);
          if ((n[1] ?? 0) < ROOF_NORMAL_Y) continue;
          rasterTriangle(classes, w, h, minX, minZ, [
            ...world(a),
            ...world(idx.getScalar(t + 1)),
            ...world(idx.getScalar(t + 2)),
          ]);
          roofs++;
        }
      }
    }
  }
  return roofs;
}

/**
 * Step 13 — city map: ground classes, building blocks and hillshade rasterised at 8 m, plus simplified road
 * centrelines from the lane graph, named from the cached Overture segments (data/overture/segments.json).
 */
export async function buildMap(log: Log): Promise<void> {
  const manifestPath = `${PATHS.out}/manifest.json`;
  const manifest = WorldManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  const b = manifest.bounds;
  const s = manifest.chunkSize;
  const minX = Math.floor(b.minX / s) * s;
  const minZ = Math.floor(b.minZ / s) * s;
  const width = Math.ceil((Math.ceil(b.maxX / s) * s - minX) / MAP_CELL);
  const height = Math.ceil((Math.ceil(b.maxZ / s) * s - minZ) / MAP_CELL);
  const far = decodeTerrainTile(await readBin(`${PATHS.out}/${manifest.far.file}`));

  const tiles = new Map<string, TerrainTile>();
  for (const c of manifest.chunks)
    tiles.set(chunkKey(c.cx, c.cz), decodeTerrainTile(await readBin(`${PATHS.out}/${c.terrain}`)));

  const classes = new Uint8Array(width * height).fill(MapClass.outside);
  const heights = new Float32Array(width * height);
  for (let pz = 0; pz < height; pz++) {
    const z = minZ + (pz + 0.5) * MAP_CELL;
    for (let px = 0; px < width; px++) {
      const x = minX + (px + 0.5) * MAP_CELL;
      const cx = Math.floor(x / s);
      const cz = Math.floor(z / s);
      const tile = tiles.get(chunkKey(cx, cz));
      const i = pz * width + px;
      if (!tile) {
        heights[i] = farHeight(far, manifest.far.radius, x, z);
        continue;
      }
      const tx = Math.round((x - cx * s) / tile.cell);
      const tz = Math.round((z - cz * s) / tile.cell);
      const k = Math.min(tile.n - 1, tz) * tile.n + Math.min(tile.n - 1, tx);
      classes[i] = tile.ground[k] ?? MapClass.bare;
      heights[i] = tile.heights[k] ?? 0;
    }
  }
  const roofs = await rasterBuildings(manifest, classes, width, height, minX, minZ);
  const shade = hillshade(heights, width, height, MAP_CELL);
  const raster = new Uint8Array(width * height);
  for (let i = 0; i < raster.length; i++) raster[i] = ((classes[i] ?? 0) & 15) | ((shade[i] ?? 0) << 4);

  const roads: MapRoad[] = [];
  const points: number[] = [];
  for (const c of manifest.chunks) {
    if (!c.nav) continue;
    const nav = decodeNav(await readBin(`${PATHS.out}/${c.nav}`));
    for (const e of nav.edges) {
      const line: number[] = [];
      for (let i = 0; i < e.pointCount; i++) {
        const o = (e.pointStart + i) * 3;
        line.push(nav.points[o] ?? 0, nav.points[o + 2] ?? 0);
      }
      const simple = simplifyPolyline(line, ROAD_TOLERANCE);
      roads.push({
        pointStart: points.length / 2,
        pointCount: simple.length / 2,
        cls: e.cls,
        width: e.width,
        oneway: (e.flags ?? 0) & EdgeFlag.forwardOnly ? 1 : (e.flags ?? 0) & EdgeFlag.backwardOnly ? -1 : 0,
      });
      points.push(...simple);
    }
  }
  const { names, index } = nameRoads(roads, points, await loadStreetNames());
  index.forEach((n, i) => {
    if (n >= 0) roads[i] = { ...(roads[i] as MapRoad), name: n };
  });
  const byLang = (['ckb', 'en', 'ar', 'number'] as const).map((f) => `${f} ${names.filter((n) => n[f]).length}`);
  log(
    `13 map: ${index.filter((n) => n >= 0).length} / ${roads.length} roads named, ${names.length} names (${byLang.join(', ')})`,
  );
  // Major roads last so they draw on top.
  const order = roads.map((_, i) => i).sort((a, b) => (roads[b]?.cls ?? 0) - (roads[a]?.cls ?? 0));
  const sortedRoads: MapRoad[] = [];
  const sortedPoints: number[] = [];
  for (const i of order) {
    const r = roads[i] as MapRoad;
    sortedRoads.push({ ...r, pointStart: sortedPoints.length / 2 });
    for (let k = 0; k < r.pointCount * 2; k++) sortedPoints.push(points[r.pointStart * 2 + k] ?? 0);
  }

  const bytes = encodeMap({
    minX,
    minZ,
    cell: MAP_CELL,
    width,
    height,
    raster,
    roads: sortedRoads,
    points: Float32Array.from(sortedPoints),
    names,
  });
  const gz = gzipSync(bytes, { level: 9 });
  await writeFile(`${PATHS.out}/map.binz`, gz);
  await writeFile(manifestPath, JSON.stringify({ ...manifest, map: 'map.binz' }));
  log(
    `13 map: ${width}×${height} px at ${MAP_CELL} m, ${roofs} roof triangles, ${sortedRoads.length} roads / ` +
      `${sortedPoints.length / 2} points, ${(gz.length / 1e6).toFixed(2)} MB gzipped`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const t0 = performance.now();
  await buildMap((m) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)}s] ${m}`));
}
