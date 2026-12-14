import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Logger, NodeIO, type Node as GltfNode } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { z } from 'zod';
import { LANDMARK_OVERRIDES, type LandmarkOverride } from '../../src/content/landmarkModels.ts';
import { chunkKey, decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';
import { headingYaw, orientedFrame } from '../../src/game/world/LandmarkFootprint.ts';
import { PATHS } from '../city/00-config.ts';
import { nativeHeight, tileHeight, type GroundGrid } from './site.ts';

/**
 * Ground audit of the hand-modelled landmarks as the game places them (owner's rule: a building sits ON the baked
 * terrain, never under it; where the ground falls away the gap is filled; everything in the .blend is in the game).
 *
 *     npm run landmark:audit -- <id> [<id> …] | --all   [--ground: against sites/<id>.ground.json]
 *
 * Per landmark, with the packed full model + collider at the override's origin / heading / groundY on the baked
 * terrain: SUNK = up-facing model surface within 3 m of the ground lying > 5 cm below the terrain where no other
 * model surface covers the terrain (terrain pokes through / the floor is buried); FLOAT = lowest edge of the model
 * (nothing of it below, down to the terrain) 5 cm to 3 m above the terrain and seen from outside (at least 3 of 16
 * level rays from the gap clear the model and the terrain for 60 m and reach open sky within 10 m); overhangs (model
 * reaching the ground within 0.35 m) and door / arch heads between jambs are left out.
 * SUNK `poke` = share of hits on triangles that rise above the terrain elsewhere (terrain pokes through), the rest
 * are wholly buried (often a footing ledge nobody sees). Hits are clustered in 5 m cells cut into 20 m blocks.
 * Completeness: triangle counts of the packed .glbz files vs models/<id>.json vs the .blend (audit_blend.py), and
 * what the exporter would skip. Writes ~/Documents/ErbilLandmarks/audit/<id>.json.
 */

const ROOT = `${homedir()}/Documents/ErbilLandmarks`;
const BLENDER = process.env.BLENDER ?? '/Applications/Blender.app/Contents/MacOS/Blender';
const TOLERANCE = 0.05;
const GROUND_BAND = 3;
const SURFACE_STEP = 0.5;
const EDGE_STEP = 0.5;
const CELL = 5;
const BLOCK = 20;
const UP = 0.7;
const OUTWARD_REACH = 60;
/** Of 16 level rays, how many must escape: one alone runs down a void inside the model (under a stand, say). */
const MIN_OPEN_DIRECTIONS = 3;
const SKY_REACH = 10;
/** Metres around a lowest edge in which model geometry reaching the ground makes it an overhang, not a gap. */
const ATTACHED = 0.35;
/** Clusters per kind in the printed table (the JSON has all). */
const TOP = 8;

export interface Hit {
  x: number;
  y: number;
  z: number;
  /** Model height minus terrain height (m): negative = sunk, positive = gap. */
  off: number;
  /** SUNK only: the same triangle rises above the terrain elsewhere, i.e. the terrain pokes through it. */
  poke?: boolean;
  /** FLOAT only: mean horizontal direction (x, z) from which the gap is seen. */
  open?: [number, number];
}

export interface Cluster {
  /** Hits (samples SURFACE_STEP / EDGE_STEP apart). */
  n: number;
  cx: number;
  cz: number;
  /** World x / z extent of the hits (m). */
  sizeX: number;
  sizeZ: number;
  worst: Hit;
  /** Hits on triangles the terrain pokes through (the rest are wholly buried). */
  poke: number;
}

/**
 * Hits grouped by 8-connected `cell`-metre grid cells, each group cut into `block`-metre squares so a long fringe
 * stays a list of places; the biggest (hits × worst offset) first.
 */
export function clusterHits(hits: readonly Hit[], cell: number, block: number): Cluster[] {
  const cells = new Map<string, Hit[]>();
  const key = (i: number, j: number): string => `${i},${j}`;
  for (const h of hits) {
    const k = key(Math.floor(h.x / cell), Math.floor(h.z / cell));
    const list = cells.get(k);
    if (list) list.push(h);
    else cells.set(k, [h]);
  }
  const seen = new Set<string>();
  const out: Cluster[] = [];
  for (const start of cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [start];
    const members: Hit[] = [];
    while (queue.length > 0) {
      const k = queue.pop() as string;
      members.push(...(cells.get(k) ?? []));
      const [i, j] = k.split(',').map(Number) as [number, number];
      for (let di = -1; di <= 1; di++)
        for (let dj = -1; dj <= 1; dj++) {
          const nk = key(i + di, j + dj);
          if (!seen.has(nk) && cells.has(nk)) {
            seen.add(nk);
            queue.push(nk);
          }
        }
    }
    const blocks = new Map<string, Hit[]>();
    for (const h of members) {
      const k = key(Math.floor(h.x / block), Math.floor(h.z / block));
      const list = blocks.get(k);
      if (list) list.push(h);
      else blocks.set(k, [h]);
    }
    for (const part of blocks.values()) out.push(summarise(part));
  }
  return out.sort((a, b) => b.n * Math.abs(b.worst.off) - a.n * Math.abs(a.worst.off));
}

function summarise(members: readonly Hit[]): Cluster {
  const xs = members.map((h) => h.x);
  const zs = members.map((h) => h.z);
  return {
    n: members.length,
    cx: xs.reduce((a, b) => a + b, 0) / members.length,
    cz: zs.reduce((a, b) => a + b, 0) / members.length,
    sizeX: Math.max(...xs) - Math.min(...xs),
    sizeZ: Math.max(...zs) - Math.min(...zs),
    worst: members.reduce((a, b) => (Math.abs(b.off) > Math.abs(a.off) ? b : a)),
    poke: members.filter((h) => h.poke).length,
  };
}

/** World x / y / z → the model's Blender X / Y / Z (X east, Y north, Z up from groundY), undoing the heading yaw. */
export function worldToBlender(
  place: { x: number; z: number; groundY: number; heading: number },
  x: number,
  y: number,
  z: number,
): [number, number, number] {
  const yaw = headingYaw(place.heading);
  const dx = x - place.x;
  const dz = z - place.z;
  // Inverse of three's rotation about +y by `yaw`.
  const lx = Math.cos(yaw) * dx - Math.sin(yaw) * dz;
  const lz = Math.sin(yaw) * dx + Math.cos(yaw) * dz;
  return [lx, -lz, y - place.groundY];
}

// ---------------------------------------------------------------- loading

const readBin = (path: string): ArrayBuffer => {
  const raw = readFileSync(path);
  const bytes = path.endsWith('z') ? gunzipSync(raw) : raw;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

export interface Mesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** World-space vertex normals (the packed NORMAL), when the node has them. */
  normals: Float32Array | null;
}

/** The named node's mesh with `place` × its world matrix applied (as LandmarkAsset does). */
function nodeMesh(node: GltfNode | undefined, place: Matrix4): Mesh | null {
  const prim = node?.getMesh()?.listPrimitives()[0];
  const pos = prim?.getAttribute('POSITION');
  const idx = prim?.getIndices();
  if (!node || !pos || !idx) return null;
  const m = new Matrix4().multiplyMatrices(place, new Matrix4().fromArray(node.getWorldMatrix()));
  const positions = new Float32Array(pos.getCount() * 3);
  const p = [0, 0, 0];
  const v = new Vector3();
  for (let i = 0; i < pos.getCount(); i++) {
    pos.getElement(i, p);
    v.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0).applyMatrix4(m);
    positions.set([v.x, v.y, v.z], i * 3);
  }
  const indices = new Uint32Array(idx.getCount());
  for (let i = 0; i < indices.length; i++) indices[i] = idx.getScalar(i);
  const nrm = prim?.getAttribute('NORMAL');
  let normals: Float32Array | null = null;
  if (nrm) {
    normals = new Float32Array(nrm.getCount() * 3);
    const toWorld = new Matrix4().copy(m).invert().transpose();
    for (let i = 0; i < nrm.getCount(); i++) {
      nrm.getElement(i, p);
      v.set(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0).transformDirection(toWorld);
      normals.set([v.x, v.y, v.z], i * 3);
    }
  }
  return { positions, indices, normals };
}

export async function loadGlbz(id: string, place: Matrix4): Promise<{ model: Mesh; collider: Mesh | null } | null> {
  const path = `public/models/${id}.glbz`;
  if (!existsSync(path)) return null;
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.readBinary(new Uint8Array(readBin(path)));
  const nodes = doc.getRoot().listNodes();
  const model = nodeMesh(
    nodes.find((n) => n.getName() === 'model'),
    place,
  );
  if (!model) throw new Error(`${path}: no model mesh`);
  return {
    model,
    collider: nodeMesh(
      nodes.find((n) => n.getName() === 'collider'),
      place,
    ),
  };
}

export function terrainSampler(
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): (x: number, z: number) => number {
  const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${PATHS.out}/manifest.json`, 'utf8')));
  const s = manifest.chunkSize;
  const tiles = new Map<string, TerrainTile>();
  for (const c of manifest.chunks)
    if ((c.cx + 1) * s >= minX && c.cx * s <= maxX && (c.cz + 1) * s >= minZ && c.cz * s <= maxZ)
      tiles.set(chunkKey(c.cx, c.cz), decodeTerrainTile(readBin(`${PATHS.out}/${c.terrain}`)));
  return (x, z) => {
    const cx = Math.floor(x / s);
    const cz = Math.floor(z / s);
    const tile = tiles.get(chunkKey(cx, cz));
    if (!tile) throw new Error(`no baked terrain at ${x.toFixed(0)}, ${z.toFixed(0)}`);
    return tileHeight(tile, cx * s, cz * s, x, z);
  };
}

const ModelJsonSchema = z.object({
  tris: z.number(),
  lod_tris: z.number().optional(),
  collider_tris: z.number(),
  groundY: z.number().optional(),
  origin: z.string().optional(),
});

const BlendAuditSchema = z.object({
  collections: z.record(z.string(), z.boolean()),
  objects: z.record(z.string(), z.number()),
  tris: z.object({ Export: z.number(), ExportLOD: z.number(), Collider: z.number() }),
  materials: z.number(),
  issues: z.array(z.object({ object: z.string().optional(), material: z.string().optional(), issue: z.string() })),
  helpers: z.array(z.string()),
  near: z.array(z.object({ object: z.string(), material: z.string(), dist: z.number() }).nullable()),
});

/** `points`: Blender XYZ whose nearest Export face (object, material) comes back in `near`. */
function auditBlend(
  id: string,
  points: ReadonlyArray<readonly [number, number, number]>,
): z.infer<typeof BlendAuditSchema> {
  const out = execFileSync(
    BLENDER,
    ['-b', `${ROOT}/models/${id}.blend`, '--factory-startup', '-P', 'tools/landmarks/audit_blend.py'],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, AUDIT_POINTS: JSON.stringify(points) },
    },
  );
  const line = out.split('\n').find((l) => l.startsWith('AUDIT_BLEND '));
  if (!line) throw new Error(`${id}.blend: audit_blend.py printed no result:\n${out.slice(-2000)}`);
  return BlendAuditSchema.parse(JSON.parse(line.slice('AUDIT_BLEND '.length)));
}

// ---------------------------------------------------------------- checks

const triangleCount = (m: Mesh | null | undefined): number => (m ? m.indices.length / 3 : 0);

function bvhOf(m: Mesh): MeshBVH {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setIndex(new BufferAttribute(m.indices, 1));
  return new MeshBVH(g);
}

function corner(m: Mesh, t: number, k: number): Vector3 {
  const i = (m.indices[t * 3 + k] ?? 0) * 3;
  return new Vector3(m.positions[i], m.positions[i + 1], m.positions[i + 2]);
}

/** Up-facing surfaces in the ground band that lie under the terrain where nothing of the model covers it. */
function sunkHits(m: Mesh, bvh: MeshBVH, height: (x: number, z: number) => number): Hit[] {
  const hits: Hit[] = [];
  const ray = new Ray(new Vector3(), new Vector3(0, 1, 0));
  const ab = new Vector3();
  const ac = new Vector3();
  const nrm = new Vector3();
  const seen = new Set<string>();
  for (let t = 0; t < m.indices.length / 3; t++) {
    const a = corner(m, t, 0);
    const b = corner(m, t, 1);
    const c = corner(m, t, 2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    nrm.crossVectors(ab, ac);
    if (nrm.lengthSq() < 1e-12 || nrm.normalize().y < UP) continue;
    const n = Math.max(1, Math.ceil(Math.max(ab.length(), ac.length(), b.distanceTo(c)) / SURFACE_STEP));
    const mine: Hit[] = [];
    let exposed = false;
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const x = a.x + (ab.x * i + ac.x * j) / n;
        const y = a.y + (ab.y * i + ac.y * j) / n;
        const z = a.z + (ab.z * i + ac.z * j) / n;
        const h = height(x, z);
        const off = y - h;
        if (off >= -TOLERANCE) exposed = true;
        if (off >= -TOLERANCE || off < -GROUND_BAND) continue;
        const k = `${Math.round(x / SURFACE_STEP)},${Math.round(z / SURFACE_STEP)}`;
        if (seen.has(k)) continue;
        ray.origin.set(x, h + 0.01, z);
        const cover = bvh.raycastFirst(ray, DoubleSide, 0, GROUND_BAND);
        if (cover && Math.abs(cover.face?.normal.y ?? 0) >= UP) continue;
        seen.add(k);
        mine.push({ x, y, z, off });
      }
    for (const h of mine) hits.push({ ...h, poke: exposed });
  }
  return hits;
}

const DIRECTIONS = Array.from(
  { length: 16 },
  (_, k) => new Vector3(Math.sin((k * Math.PI) / 8), 0, Math.cos((k * Math.PI) / 8)),
);

/** Lowest edges of the model standing above the terrain with nothing of the model under them, seen from outside. */
function floatHits(m: Mesh, bvh: MeshBVH, height: (x: number, z: number) => number): Hit[] {
  const hits: Hit[] = [];
  const edges = new Set<string>();
  const key = (v: Vector3): string => `${Math.round(v.x * 100)},${Math.round(v.y * 100)},${Math.round(v.z * 100)}`;
  const box = new Box3();
  const ray = new Ray();
  const along = new Vector3();
  const seen = new Set<string>();
  const hitsWithin = (origin: Vector3, dir: Vector3, far: number): boolean => {
    ray.origin.copy(origin);
    ray.direction.copy(dir);
    return bvh.raycastFirst(ray, DoubleSide, 0, far) !== null;
  };
  // Seen from outside: a level ray from the gap clears both the model and the terrain for OUTWARD_REACH metres.
  // ... and reaches open sky (nothing of the model overhead) within SKY_REACH metres, so a ray that runs down a
  // void under a stand or a floor does not count.
  const up = new Vector3(0, 1, 0);
  const at = new Vector3();
  const escapes = (origin: Vector3, dir: Vector3): boolean => {
    if (hitsWithin(origin, dir, OUTWARD_REACH)) return false;
    let sky = false;
    for (let d = 1; d <= OUTWARD_REACH; d += 1) {
      at.set(origin.x + dir.x * d, origin.y, origin.z + dir.z * d);
      if (height(at.x, at.z) > origin.y) return false;
      if (!sky && d <= SKY_REACH && !hitsWithin(at, up, 500)) sky = true;
    }
    return sky;
  };
  for (let t = 0; t < m.indices.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const a = corner(m, t, e);
      const b = corner(m, t, (e + 1) % 3);
      const ka = key(a);
      const kb = key(b);
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (edges.has(ek)) continue;
      edges.add(ek);
      along.subVectors(b, a);
      const n = Math.max(1, Math.ceil(along.length() / EDGE_STEP));
      along.y = 0;
      const flat = along.lengthSq() > 1e-6;
      along.normalize();
      for (let s = 0; s <= n; s++) {
        const p = new Vector3().lerpVectors(a, b, s / n);
        const h = height(p.x, p.z);
        const off = p.y - h;
        if (off <= TOLERANCE || off > GROUND_BAND) continue;
        const k = `${Math.round(p.x / EDGE_STEP)},${Math.round(p.z / EDGE_STEP)}`;
        if (seen.has(k)) continue;
        box.min.set(p.x - 0.05, h, p.z - 0.05);
        box.max.set(p.x + 0.05, p.y - 0.02, p.z + 0.05);
        const below = bvh.shapecast({
          intersectsBounds: (bounds) => bounds.intersectsBox(box),
          intersectsTriangle: (tri) => tri.intersectsBox(box),
        });
        if (below) continue;
        // A band, sill or bracket sticking out of a wall that itself reaches the ground just behind it.
        box.min.set(p.x - ATTACHED, h - 0.05, p.z - ATTACHED);
        box.max.set(p.x + ATTACHED, h + 0.1, p.z + ATTACHED);
        const attached = bvh.shapecast({
          intersectsBounds: (bounds) => bounds.intersectsBox(box),
          intersectsTriangle: (tri) => tri.intersectsBox(box),
        });
        if (attached) continue;
        const mid = new Vector3(p.x, (p.y + h) / 2, p.z);
        const open = DIRECTIONS.filter((d) => escapes(mid, d));
        if (open.length < MIN_OPEN_DIRECTIONS) continue;
        // A door / arch head: model on both sides along the edge at the same height.
        if (off > 1 && flat && hitsWithin(mid, along, 3) && hitsWithin(mid, along.clone().negate(), 3)) continue;
        seen.add(k);
        const ox = open.reduce((a, d) => a + d.x, 0);
        const oz = open.reduce((a, d) => a + d.z, 0);
        const ol = Math.hypot(ox, oz) || 1;
        hits.push({ x: p.x, y: p.y, z: p.z, off, open: [ox / ol, oz / ol] });
      }
    }
  return hits;
}

// ---------------------------------------------------------------- report

type Place = { x: number; z: number; groundY: number; heading: number };
type XYZ = [number, number, number];

interface Row {
  kind: 'SUNK' | 'FLOAT';
  world: [number, number];
  blender: [number, number];
  /** World x / z extent (m). */
  size: [number, number];
  n: number;
  /** Worst model-minus-terrain offset (m). */
  worst: number;
  /** SUNK: share of the hits where the terrain pokes through a surface that is above it elsewhere. */
  poke: number;
  worstWorld: XYZ;
  worstBlender: XYZ;
  /** Nearest Export face to the worst point in the .blend. */
  at: { object: string; material: string } | null;
  /** FLOAT: world x / z direction the worst gap is seen from (look back along it). */
  open: [number, number] | null;
}

interface Report {
  id: string;
  place: Place;
  summary: { sunkM2: number; sunkWorst: number; floatM: number; floatWorst: number };
  rows: Row[];
  completeness: Record<string, unknown>;
  problems: string[];
  helpers: string[];
}

const r2 = (v: number): number => Math.round(v * 100) / 100;

function row(kind: Row['kind'], place: Place, c: Cluster): Row {
  const [bx, by] = worldToBlender(place, c.cx, 0, c.cz);
  const [wx, wy, wz] = worldToBlender(place, c.worst.x, c.worst.y, c.worst.z);
  return {
    kind,
    world: [r2(c.cx), r2(c.cz)],
    blender: [r2(bx), r2(by)],
    size: [r2(c.sizeX), r2(c.sizeZ)],
    n: c.n,
    worst: r2(c.worst.off),
    poke: r2(c.poke / c.n),
    worstWorld: [r2(c.worst.x), r2(c.worst.y), r2(c.worst.z)],
    worstBlender: [r2(wx), r2(wy), r2(wz)],
    at: null,
    open: c.worst.open ? [r2(c.worst.open[0]), r2(c.worst.open[1])] : null,
  };
}

async function auditOne(o: LandmarkOverride, ground: GroundSheet | null): Promise<Report> {
  const asset = o.asset;
  if (!asset) throw new Error(`${o.id} has no hand-made asset`);
  const rect = orientedFrame(o.footprint);
  const [x, zc] = asset.origin ?? [rect.cx, rect.cz];
  const place: Place = { x, z: zc, groundY: o.groundY, heading: asset.heading };
  const matrix = new Matrix4().makeRotationY(headingYaw(asset.heading)).setPosition(x, o.groundY, zc);
  const id = o.id;
  const full = await loadGlbz(id, matrix);
  if (!full) throw new Error(`public/models/${id}.glbz is missing`);
  const lod = await loadGlbz(`${id}_lod`, matrix);

  const p = full.model.positions;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i] ?? 0);
    maxX = Math.max(maxX, p[i] ?? 0);
    minZ = Math.min(minZ, p[i + 2] ?? 0);
    maxZ = Math.max(maxZ, p[i + 2] ?? 0);
  }
  const pad = OUTWARD_REACH + 10;
  const height = ground
    ? (x: number, z: number): number => nativeHeight(ground.native, x - ground.frame.cx, -(z - ground.frame.cz))
    : terrainSampler(minX - pad, minZ - pad, maxX + pad, maxZ + pad);
  const bvh = bvhOf(full.model);
  const sunk = clusterHits(sunkHits(full.model, bvh, height), CELL, BLOCK);
  const float = clusterHits(floatHits(full.model, bvh, height), CELL, BLOCK);
  const rows = [...sunk.map((c) => row('SUNK', place, c)), ...float.map((c) => row('FLOAT', place, c))];
  const total = (cs: Cluster[]): number => cs.reduce((a, c) => a + c.n, 0);
  const worstOf = (cs: Cluster[]): number => r2(Math.max(0, ...cs.map((c) => Math.abs(c.worst.off))));

  const problems: string[] = [];
  const jsonPath = `${ROOT}/models/${id}.json`;
  const json = existsSync(jsonPath) ? ModelJsonSchema.parse(JSON.parse(readFileSync(jsonPath, 'utf8'))) : null;
  const blend = existsSync(`${ROOT}/models/${id}.blend`)
    ? auditBlend(
        id,
        rows.map((r) => r.worstBlender),
      )
    : null;
  blend?.near.forEach((near, i) => {
    const r = rows[i];
    if (r && near) r.at = { object: near.object, material: near.material };
  });
  const packed = {
    tris: triangleCount(full.model),
    lod_tris: triangleCount(lod?.model),
    collider_tris: triangleCount(full.collider),
  };
  const fromBlend = blend
    ? { tris: blend.tris.Export, lod_tris: blend.tris.ExportLOD, collider_tris: blend.tris.Collider }
    : null;
  if (!json) problems.push(`no ${jsonPath}`);
  if (!blend) problems.push(`no ${id}.blend`);
  for (const k of ['tris', 'lod_tris', 'collider_tris'] as const) {
    if (json && (json[k] ?? 0) !== packed[k]) problems.push(`${k}: packed ${packed[k]}, models json ${json[k] ?? '-'}`);
    if (fromBlend && fromBlend[k] !== packed[k]) problems.push(`${k}: packed ${packed[k]}, .blend now ${fromBlend[k]}`);
  }
  if (json?.groundY !== undefined && Math.abs(json.groundY - o.groundY) > 0.005)
    problems.push(`groundY: override ${o.groundY}, models json ${json.groundY}`);
  const origin = json?.origin?.match(/world x (-?[\d.]+), z (-?[\d.]+)/);
  if (origin && Math.hypot(Number(origin[1]) - x, Number(origin[2]) - zc) > 0.05)
    problems.push(`origin: game ${r2(x)}, ${r2(zc)}, models json ${origin[1]}, ${origin[2]}`);
  for (const issue of blend?.issues ?? []) problems.push(`${issue.object ?? issue.material ?? ''}: ${issue.issue}`);
  return {
    id,
    place,
    summary: {
      sunkM2: r2(total(sunk) * SURFACE_STEP * SURFACE_STEP),
      sunkWorst: worstOf(sunk),
      floatM: r2(total(float) * EDGE_STEP),
      floatWorst: worstOf(float),
    },
    rows,
    completeness: { packed, json, blend: fromBlend, objects: blend?.objects, materials: blend?.materials },
    problems,
    helpers: blend?.helpers ?? [],
  };
}

function print(rep: Report, top: number): void {
  const pk = rep.completeness.packed as Record<string, number>;
  const count = (kind: Row['kind']): number => rep.rows.filter((r) => r.kind === kind).length;
  const s = rep.summary;
  console.log(
    `\n${rep.id}: SUNK ${count('SUNK')} clusters, ${s.sunkM2} m², worst ${s.sunkWorst} m · ` +
      `FLOAT ${count('FLOAT')} clusters, ${s.floatM} m of edge, worst ${s.floatWorst} m · ` +
      `packed tris ${pk.tris} / LOD ${pk.lod_tris} / collider ${pk.collider_tris} · ${rep.problems.length} completeness problems`,
  );
  for (const kind of ['SUNK', 'FLOAT'] as const)
    for (const r of rep.rows.filter((q) => q.kind === kind).slice(0, top))
      console.log(
        `  ${r.kind.padEnd(5)} world ${r.world.join(', ').padEnd(18)} blender ${r.blender.join(', ').padEnd(16)} ` +
          `size ${r.size.join('x').padEnd(12)} n ${String(r.n).padStart(5)} worst ${r.worst.toFixed(2).padStart(6)} m${r.kind === 'SUNK' ? ` poke ${r.poke}` : ''} ` +
          `at blender ${r.worstBlender.join(', ')} ${r.at ? `${r.at.object}/${r.at.material}` : ''}`,
      );
  for (const pr of rep.problems) console.log(`  PROBLEM ${pr}`);
  if (rep.helpers.length > 0) console.log(`  (helpers not exported, as intended: ${rep.helpers.join('; ')})`);
}

/** The parts of a `landmark:site -- <id> --ground` sheet the audit reads. */
interface GroundSheet {
  frame: { cx: number; cz: number };
  native: GroundGrid;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  // `--ground`: audit against <id>.ground.json (its native grid) instead of the baked tiles, to check the sheet.
  const onSheet = args.indexOf('--ground');
  if (onSheet >= 0) args.splice(onSheet, 1);
  const hand = LANDMARK_OVERRIDES.filter((o) => o.asset);
  const picked = args.includes('--all') ? hand : hand.filter((o) => args.includes(o.id));
  const unknown = args.filter((a) => a !== '--all' && !hand.some((o) => o.id === a));
  if (unknown.length > 0 || picked.length === 0)
    throw new Error(`usage: npm run landmark:audit -- <id>… | --all (unknown: ${unknown.join(', ') || 'none given'})`);
  mkdirSync(`${ROOT}/audit`, { recursive: true });
  for (const o of picked) {
    const sheet =
      onSheet >= 0 ? (JSON.parse(readFileSync(`${ROOT}/sites/${o.id}.ground.json`, 'utf8')) as GroundSheet) : null;
    const rep = await auditOne(o, sheet);
    print(rep, TOP);
    writeFileSync(`${ROOT}/audit/${rep.id}${sheet ? '.ground' : ''}.json`, JSON.stringify(rep, null, 1));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
