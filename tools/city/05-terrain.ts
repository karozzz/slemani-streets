import { makeProjection } from '../../src/engine/geo/projection.ts';
import { GroundClass, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import {
  CHUNK_SIZE,
  DEM_GROUND_BLUR_PX,
  DEM_GROUND_OPEN_RADIUS_PX,
  FAR_CELL,
  FAR_RADIUS,
  ORIGIN,
  BUILD_AREA,
  TERRAIN_CELLS_PER_CHUNK,
} from './00-config.ts';
import { DEM_FILE } from './02-fetch-dem.ts';
import type { Features } from './04-normalize.ts';
import { loadDemWindow } from './lib/dem.ts';
import { densify, ringsBBox, type Rect, type XZ } from './lib/geom.ts';
import { ERBIL_CITADEL, sculptTell } from './lib/tell.ts';

/** Step 05 — ground heightfield (relative to Sara Square = 0) and per-vertex ground classes. */

export interface Ground {
  readonly originElevation: number;
  /** Bare-ground height in local metres. */
  height(x: number, z: number): number;
}

export interface ChunkCoord {
  readonly cx: number;
  readonly cz: number;
}

/** City-wide ground-class raster on the terrain vertex grid. */
export interface GroundRaster {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  readonly cols: number;
  readonly rows: number;
  readonly classes: Uint8Array;
}

export interface TerrainResult {
  readonly ground: Ground;
  readonly raster: GroundRaster;
  readonly chunks: ChunkCoord[];
  readonly bounds: Rect;
  readonly tiles: Map<string, TerrainTile>;
  readonly far: TerrainTile;
}

const proj = makeProjection(ORIGIN);

export function sliceBounds(): Rect {
  const a = proj.toLocal(BUILD_AREA.maxLat, BUILD_AREA.minLon);
  const b = proj.toLocal(BUILD_AREA.minLat, BUILD_AREA.maxLon);
  return { minX: a.x, minZ: a.z, maxX: b.x, maxZ: b.z };
}

export function sliceChunks(bounds: Rect): ChunkCoord[] {
  const out: ChunkCoord[] = [];
  const cx0 = Math.floor(bounds.minX / CHUNK_SIZE);
  const cx1 = Math.floor((bounds.maxX - 1e-6) / CHUNK_SIZE);
  const cz0 = Math.floor(bounds.minZ / CHUNK_SIZE);
  const cz1 = Math.floor((bounds.maxZ - 1e-6) / CHUNK_SIZE);
  for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) out.push({ cx, cz });
  return out;
}

/** Priority when several area classes cover one vertex (higher wins). */
const PRIORITY: Record<number, number> = {
  [GroundClass.bare]: 0,
  [GroundClass.farmland]: 1,
  [GroundClass.sand]: 2,
  [GroundClass.grass]: 3,
  [GroundClass.trees]: 4,
  [GroundClass.paved]: 5,
  [GroundClass.water]: 6,
};

export async function buildTerrain(features: Features, log: (m: string) => void): Promise<TerrainResult> {
  const farGeo = {
    minLat: ORIGIN.lat - FAR_RADIUS / 111000 - 0.01,
    maxLat: ORIGIN.lat + FAR_RADIUS / 111000 + 0.01,
    minLon: ORIGIN.lon - FAR_RADIUS / (111000 * Math.cos((ORIGIN.lat * Math.PI) / 180)) - 0.01,
    maxLon: ORIGIN.lon + FAR_RADIUS / (111000 * Math.cos((ORIGIN.lat * Math.PI) / 180)) + 0.01,
  };
  const raw = await loadDemWindow(DEM_FILE, farGeo);
  const bare = raw.groundEstimate(DEM_GROUND_OPEN_RADIUS_PX, DEM_GROUND_BLUR_PX);
  const originElevation = bare.sample(ORIGIN.lat, ORIGIN.lon);
  const dem = (x: number, z: number): number => {
    const g = proj.toGeo(x, z);
    return bare.sample(g.lat, g.lon) - originElevation;
  };
  const ground: Ground = {
    originElevation,
    height: (x, z) => sculptTell(ERBIL_CITADEL, dem, x, z),
  };
  log(`05 terrain: DEM window ${raw.width}×${raw.height}, Sara Square ground ≈ ${originElevation.toFixed(1)} m`);

  const bounds = sliceBounds();
  const chunks = sliceChunks(bounds);
  const n = TERRAIN_CELLS_PER_CHUNK + 1;
  const cell = CHUNK_SIZE / TERRAIN_CELLS_PER_CHUNK;

  const areaBoxes = features.areas.filter((a) => a.ground !== null).map((a) => ({ area: a, box: ringsBBox(a.rings) }));
  const water = features.waterLines.map((w) => ({ w, pts: densify(w.points, 2) }));

  // Ground classes are rasterised once into a city-wide vertex grid, then sliced per chunk.
  const cx0 = Math.min(...chunks.map((c) => c.cx));
  const cz0 = Math.min(...chunks.map((c) => c.cz));
  const cx1 = Math.max(...chunks.map((c) => c.cx));
  const cz1 = Math.max(...chunks.map((c) => c.cz));
  const per = TERRAIN_CELLS_PER_CHUNK;
  const cols = (cx1 - cx0 + 1) * per + 1;
  const rows = (cz1 - cz0 + 1) * per + 1;
  const gx0 = cx0 * CHUNK_SIZE;
  const gz0 = cz0 * CHUNK_SIZE;
  const raster = new Uint8Array(cols * rows);
  for (const { area, box } of areaBoxes) {
    const g = area.ground ?? GroundClass.bare;
    const pri = PRIORITY[g] ?? 0;
    const r0 = Math.max(0, Math.ceil((box.minZ - gz0) / cell));
    const r1 = Math.min(rows - 1, Math.floor((box.maxZ - gz0) / cell));
    const edges: Array<[number, number, number, number]> = [];
    for (const ring of area.rings) {
      for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
        const a = ring[k] as XZ;
        const b = ring[l] as XZ;
        if (a[1] !== b[1]) edges.push([a[0], a[1], b[0], b[1]]);
      }
    }
    // Bucket edges by row so each scanline only visits the edges that cross it.
    const byRow = new Map<number, number[]>();
    edges.forEach(([, az, , bz], ei) => {
      const lo = Math.max(r0, Math.ceil((Math.min(az, bz) - gz0) / cell));
      const hi = Math.min(r1, Math.floor((Math.max(az, bz) - gz0) / cell));
      for (let r = lo; r <= hi; r++) {
        const list = byRow.get(r) ?? [];
        list.push(ei);
        byRow.set(r, list);
      }
    });
    for (const [r, list] of byRow) {
      const z = gz0 + r * cell;
      const xs: number[] = [];
      for (const ei of list) {
        const [ax, az, bx, bz] = edges[ei] as [number, number, number, number];
        if (az > z !== bz > z) xs.push(ax + ((z - az) * (bx - ax)) / (bz - az));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(((xs[k] as number) - gx0) / cell));
        const c1 = Math.min(cols - 1, Math.floor(((xs[k + 1] as number) - gx0) / cell));
        for (let c = c0; c <= c1; c++) {
          const idx = r * cols + c;
          if (pri > (PRIORITY[raster[idx] ?? 0] ?? 0)) raster[idx] = g;
        }
      }
    }
  }
  for (const { w, pts } of water) {
    const rad = w.width / 2 + cell * 0.5;
    const reach = Math.ceil(rad / cell);
    for (const [x, z] of pts) {
      const c = Math.round((x - gx0) / cell);
      const r = Math.round((z - gz0) / cell);
      for (let dr = -reach; dr <= reach; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          if (Math.hypot(dc * cell, dr * cell) <= rad) raster[rr * cols + cc] = GroundClass.water;
        }
      }
    }
  }

  const tiles = new Map<string, TerrainTile>();
  for (const { cx, cz } of chunks) {
    const x0 = cx * CHUNK_SIZE;
    const z0 = cz * CHUNK_SIZE;
    const heights = new Float32Array(n * n);
    const groundCls = new Uint8Array(n * n);
    const oc = (cx - cx0) * per;
    const or = (cz - cz0) * per;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        heights[j * n + i] = ground.height(x0 + i * cell, z0 + j * cell);
        groundCls[j * n + i] = raster[(or + j) * cols + oc + i] ?? 0;
      }
    }
    tiles.set(`${cx}_${cz}`, { n, cell, heights, ground: groundCls });
  }

  const fn = Math.round((2 * FAR_RADIUS) / FAR_CELL) + 1;
  const farHeights = new Float32Array(fn * fn);
  const farGround = new Uint8Array(fn * fn);
  for (let j = 0; j < fn; j++) {
    for (let i = 0; i < fn; i++) {
      const x = -FAR_RADIUS + i * FAR_CELL;
      const z = -FAR_RADIUS + j * FAR_CELL;
      const g = proj.toGeo(x, z);
      const surface = raw.sample(g.lat, g.lon) * 0.35 + bare.sample(g.lat, g.lon) * 0.65 - originElevation;
      farHeights[j * fn + i] = surface + ground.height(x, z) - dem(x, z);
    }
  }
  log(`05 terrain: ${tiles.size} chunk tiles (${n}×${n}), far ${fn}×${fn} @ ${FAR_CELL} m`);
  return {
    ground,
    raster: { x0: gx0, z0: gz0, cell, cols, rows, classes: raster },
    chunks,
    bounds,
    tiles,
    far: { n: fn, cell: FAR_CELL, heights: farHeights, ground: farGround },
  };
}
