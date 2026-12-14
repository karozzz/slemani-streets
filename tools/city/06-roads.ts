import { STREET_SURFACES } from '../../src/content/streetSurfaces.ts';
import type { NavData } from '../../src/engine/nav/NavData.ts';
import {
  junctionNodesByOwner,
  layoutJunction,
  markingsMesh,
  surfaceMesh,
  type EdgeInput,
  type JunctionLayout,
  type MeshData,
} from '../../src/game/world/junctionGeometry.ts';
import { CHUNK_SIZE } from './00-config.ts';
import type { Features, Road } from './04-normalize.ts';
import type { Ground } from './05-terrain.ts';
import { densify, type XZ } from './lib/geom.ts';
import { MeshBuilder } from './lib/mesh.ts';

/** Step 06 — v0 road ribbons draped on the terrain, split per chunk. Junction meshes & lane graph come in M2. */

export const RANK: Record<string, number> = {
  motorway: 9,
  trunk: 8,
  primary: 7,
  secondary: 6,
  tertiary: 5,
  unclassified: 4,
  residential: 4,
  living_street: 3,
  service: 2,
  pedestrian: 1,
  unknown: 2,
};

const ASPHALT: [number, number, number] = [0.2, 0.2, 0.21];
const ASPHALT_MINOR: [number, number, number] = [0.27, 0.27, 0.27];
const PAVING: [number, number, number] = [0.66, 0.62, 0.55];
const TRACK: [number, number, number] = [0.55, 0.47, 0.36];

export const FOOT = new Set(['footway', 'pedestrian', 'steps', 'path', 'cycleway', 'bridleway']);

function roadColor(r: Road): [number, number, number] {
  if (r.subclass === 'sidewalk' || r.subclass === 'crosswalk' || FOOT.has(r.cls)) return PAVING;
  if (r.cls === 'track') return TRACK;
  if ((RANK[r.cls] ?? 0) >= 5) return ASPHALT;
  return ASPHALT_MINOR;
}

export interface RoadChunks {
  readonly meshes: Map<string, MeshBuilder>;
  readonly sidewalks: Map<string, MeshBuilder>;
  readonly counts: Map<string, number>;
}

const UP: [number, number, number] = [0, 1, 0];
const SIDEWALK: [number, number, number] = [0.7, 0.68, 0.63];
const CURB: [number, number, number] = [0.78, 0.77, 0.74];
const CURB_HEIGHT = 0.15;
/** `_ROAD` attribute: (lateral −1..1, along distance / 4096, width / 32 — negative = paving, near-junction 0/1). */
export const ROAD_ATTRIBUTE_SIZE = 4;

export const VEHICLE = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'unknown',
]);
export const SIDEWALK_WIDTH: Record<string, number> = {
  trunk: 3,
  primary: 3,
  secondary: 3,
  tertiary: 2.5,
  unclassified: 2,
  residential: 1.8,
  living_street: 1.5,
};

interface Junction {
  x: number;
  z: number;
  degree: number;
  maxHalfWidth: number;
}

/** Road-network nodes where sidewalks must stop and markings fade: degree ≠ 2 endpoints of vehicle roads. */
export function findJunctions(roads: readonly Road[]): Junction[] {
  const nodes = new Map<string, Junction>();
  for (const r of roads) {
    if (!VEHICLE.has(r.cls) || r.subclass === 'sidewalk' || r.subclass === 'crosswalk') continue;
    for (const p of [r.points[0], r.points[r.points.length - 1]]) {
      if (!p) continue;
      const key = `${Math.round(p[0] * 2)}_${Math.round(p[1] * 2)}`;
      const n = nodes.get(key) ?? { x: p[0], z: p[1], degree: 0, maxHalfWidth: 0 };
      n.degree++;
      n.maxHalfWidth = Math.max(n.maxHalfWidth, r.width / 2);
      nodes.set(key, n);
    }
  }
  return Array.from(nodes.values()).filter((n) => n.degree !== 2);
}

export class JunctionIndex {
  private readonly grid = new Map<string, Junction[]>();
  constructor(
    junctions: readonly Junction[],
    private readonly cell = 40,
  ) {
    for (const j of junctions) {
      const k = `${Math.floor(j.x / cell)}_${Math.floor(j.z / cell)}`;
      const list = this.grid.get(k) ?? [];
      list.push(j);
      this.grid.set(k, list);
    }
  }
  /** Distance-to-clearance: < 0 means (x, z) is inside some junction's clear zone (radius = its half width + pad). */
  clearance(x: number, z: number, pad: number): number {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const j of this.grid.get(`${cx + dx}_${cz + dz}`) ?? []) {
          best = Math.min(best, Math.hypot(j.x - x, j.z - z) - (j.maxHalfWidth + pad));
        }
      }
    }
    return best;
  }
}

function meshFor(map: Map<string, MeshBuilder>, key: string, extra: number): MeshBuilder {
  let m = map.get(key);
  if (!m) {
    m = new MeshBuilder(extra);
    map.set(key, m);
  }
  return m;
}

export function buildRoads(
  features: Features,
  ground: Ground,
  keep: (cx: number, cz: number) => boolean,
  log: (m: string) => void,
): RoadChunks {
  const meshes = new Map<string, MeshBuilder>();
  const sidewalks = new Map<string, MeshBuilder>();
  const counts = new Map<string, number>();
  const sorted = features.roads.filter((r) => !r.tunnel).sort((a, b) => (RANK[a.cls] ?? 0) - (RANK[b.cls] ?? 0));
  const junctions = new JunctionIndex(findJunctions(sorted));
  let quads = 0;
  let walkQuads = 0;
  for (const road of sorted) {
    const isFoot = FOOT.has(road.cls) || road.subclass === 'sidewalk' || road.subclass === 'crosswalk';
    const lift = isFoot ? 0.08 : 0.1 + (RANK[road.cls] ?? 0) * 0.008;
    const pts = densify(road.points, 8);
    if (pts.length < 2) continue;
    const hw = road.width / 2;
    const color = roadColor(road);
    const sw = isFoot || road.subclass !== null ? 0 : (SIDEWALK_WIDTH[road.cls] ?? 0);
    const widthCode = (isFoot ? -1 : 1) * Math.min(1, road.width / 32);
    // Per-vertex offsets (miter-limited) and cumulative distance.
    const normals: XZ[] = [];
    const along: number[] = [];
    let dist = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i] as XZ;
      const prev = pts[Math.max(0, i - 1)] as XZ;
      const next = pts[Math.min(pts.length - 1, i + 1)] as XZ;
      if (i > 0) dist += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      along.push(dist);
      let dx = next[0] - prev[0];
      let dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      let scale = 1;
      if (i > 0 && i < pts.length - 1) {
        const ax = p[0] - prev[0];
        const az = p[1] - prev[1];
        const al = Math.hypot(ax, az) || 1;
        const cos = Math.abs((-az / al) * -dz + (ax / al) * dx);
        scale = Math.min(2, 1 / Math.max(cos, 0.5));
      }
      normals.push([-dz * scale, dx * scale]);
    }
    const at = (i: number, off: number): XZ => {
      const p = pts[i] as XZ;
      const n = normals[i] as XZ;
      return [p[0] + n[0] * off, p[1] + n[1] * off];
    };
    // Strips share vertices with the previous sub-segment while it stays in the same chunk.
    let prevKey = '';
    let prevRoad: [number, number] | null = null;
    const prevWalk = new Map<number, [number, number, number, number] | null>([
      [1, null],
      [-1, null],
    ]);
    const roadVertex = (m: MeshBuilder, i: number, lat: number, nearJunction: number): number => {
      const c = at(i, lat * hw);
      return m.vertex(c[0], ground.height(c[0], c[1]) + lift, c[1], UP, color, [
        lat,
        ((along[i] ?? 0) % 4096) / 4096,
        widthCode,
        nearJunction,
      ]);
    };
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i] as XZ;
      const b = pts[i + 1] as XZ;
      const mx = (a[0] + b[0]) / 2;
      const mz = (a[1] + b[1]) / 2;
      const cx = Math.floor(mx / CHUNK_SIZE);
      const cz = Math.floor(mz / CHUNK_SIZE);
      if (!keep(cx, cz)) {
        prevKey = '';
        continue;
      }
      const key = `${cx}_${cz}`;
      const continuous = key === prevKey;
      const m = meshFor(meshes, key, ROAD_ATTRIBUTE_SIZE);
      const nearJunction = isFoot ? 0 : junctions.clearance(mx, mz, 2) < 0 ? 1 : 0;
      const [i0, i1] =
        continuous && prevRoad ? prevRoad : [roadVertex(m, i, 1, nearJunction), roadVertex(m, i, -1, nearJunction)];
      const i2 = roadVertex(m, i + 1, 1, nearJunction);
      const i3 = roadVertex(m, i + 1, -1, nearJunction);
      m.tri(i0, i1, i2, UP);
      m.tri(i2, i1, i3, UP);
      prevRoad = [i2, i3];
      quads++;
      counts.set(key, (counts.get(key) ?? 0) + 1);

      const walkHere = sw > 0 && junctions.clearance(mx, mz, sw + 1.5) >= 0;
      if (!walkHere) {
        prevWalk.set(1, null);
        prevWalk.set(-1, null);
        prevKey = key;
        continue;
      }
      // Raised sidewalks with a curb face on both sides of the carriageway.
      const w = meshFor(sidewalks, key, 0);
      for (const side of [1, -1]) {
        const n = normals[i] as XZ;
        const nl = Math.hypot(n[0], n[1]) || 1;
        const curbFacing: [number, number, number] = [(-n[0] / nl) * side, 0, (-n[1] / nl) * side];
        const ring = (j: number): [number, number, number, number] => {
          const inner = at(j, side * hw);
          const outer = at(j, side * (hw + sw));
          const hIn = ground.height(inner[0], inner[1]) + lift;
          const top = hIn + CURB_HEIGHT;
          return [
            w.vertex(inner[0], hIn, inner[1], curbFacing, CURB),
            w.vertex(inner[0], top, inner[1], curbFacing, CURB),
            w.vertex(inner[0], top, inner[1], UP, CURB),
            w.vertex(
              outer[0],
              Math.max(top, ground.height(outer[0], outer[1]) + lift + CURB_HEIGHT),
              outer[1],
              UP,
              SIDEWALK,
            ),
          ];
        };
        const prev = continuous ? prevWalk.get(side) : null;
        const r0 = prev ?? ring(i);
        const r1 = ring(i + 1);
        w.tri(r0[0], r1[0], r1[1], curbFacing);
        w.tri(r0[0], r1[1], r0[1], curbFacing);
        w.tri(r0[2], r1[2], r1[3], UP);
        w.tri(r0[2], r1[3], r0[3], UP);
        prevWalk.set(side, r1);
        walkQuads++;
      }
      prevKey = key;
    }
  }
  log(`06 roads: ${sorted.length} lines → ${quads} ribbon quads, ${walkQuads} sidewalk quads in ${meshes.size} chunks`);
  return { meshes, sidewalks, counts };
}

export interface JunctionChunks {
  /** Asphalt fans over the junctions, per owning chunk (material `junctions` = the road material). */
  readonly surfaces: Map<string, MeshBuilder>;
  /** Crosswalk bars and stop lines, per owning chunk (material `junction_marks`). */
  readonly marks: Map<string, MeshBuilder>;
  readonly counts: Map<string, number>;
}

function intoBuilder(data: MeshData, extraSize: number): MeshBuilder {
  const m = new MeshBuilder(extraSize);
  const color: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < data.positions.length / 3; i++) {
    color[0] = data.colors[i * 3] as number;
    color[1] = data.colors[i * 3 + 1] as number;
    color[2] = data.colors[i * 3 + 2] as number;
    m.vertex(
      data.positions[i * 3] as number,
      data.positions[i * 3 + 1] as number,
      data.positions[i * 3 + 2] as number,
      UP,
      color,
      extraSize > 0 ? data.road.slice(i * extraSize, i * extraSize + extraSize) : undefined,
    );
  }
  for (let t = 0; t < data.indices.length; t += 3) {
    m.tri(data.indices[t] as number, data.indices[t + 1] as number, data.indices[t + 2] as number, UP);
  }
  return m;
}

/**
 * Bakes the same junction surfaces, crosswalks and stop lines the runtime overlay (src/game/world/Junctions.ts) draws,
 * from the nav lane graph via the shared `junctionGeometry`. Opt-in (`CITY_BAKE_JUNCTIONS=1`, see run.ts): a bake that
 * writes them puts a mesh named `junctions` in the chunk, and the runtime overlay then skips that chunk, so nothing
 * is drawn twice. Each node is built once, by the chunk that contains it.
 */
export function buildJunctionChunks(
  nav: ReadonlyMap<string, NavData>,
  ground: Ground,
  keep: (cx: number, cz: number) => boolean,
  log: (m: string) => void,
): JunctionChunks {
  const look = STREET_SURFACES.junctions;
  const edges: EdgeInput[] = [];
  let id = 1;
  for (const key of Array.from(nav.keys()).sort()) {
    const data = nav.get(key) as NavData;
    for (const e of data.edges) {
      edges.push({
        id: id++,
        a: e.a,
        b: e.b,
        cls: e.cls,
        width: e.width,
        points: data.points.subarray(e.pointStart * 3, (e.pointStart + e.pointCount) * 3),
      });
    }
  }
  const surfaces = new Map<string, MeshBuilder>();
  const marks = new Map<string, MeshBuilder>();
  const counts = new Map<string, number>();
  let junctions = 0;
  let crosswalks = 0;
  const height = (x: number, z: number): number => ground.height(x, z);
  for (const [key, nodes] of junctionNodesByOwner(edges, CHUNK_SIZE, look.minArms)) {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    if (!keep(cx, cz)) continue;
    const layouts: JunctionLayout[] = [];
    for (const n of nodes) {
      const layout = layoutJunction(n.node, n.edges, look);
      if (layout) layouts.push(layout);
    }
    if (layouts.length === 0) continue;
    surfaces.set(key, intoBuilder(surfaceMesh(layouts, height, look), ROAD_ATTRIBUTE_SIZE));
    const paint = markingsMesh(layouts, height, look);
    if (paint.indices.length > 0) marks.set(key, intoBuilder(paint, 0));
    counts.set(key, layouts.length);
    junctions += layouts.length;
    crosswalks += layouts.reduce((n, l) => n + l.arms.filter((a) => a.crosswalk).length, 0);
  }
  log(`06 junctions: ${junctions} surfaces, ${crosswalks} crosswalks in ${surfaces.size} chunks`);
  return { surfaces, marks, counts };
}
