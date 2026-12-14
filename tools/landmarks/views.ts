/**
 * Landmark arrival views checked from data (no browser): the baked city's building triangles, the hand models' heights
 * and the on-foot orbit camera. Used by `views-probe.ts` (searches walks for a spot) and tests/unit/landmarkViews.test.ts.
 */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { NodeIO, type Primitive } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { ORBIT_TUNING } from '../../src/content/camera.ts';
import { LANDMARK_OVERRIDES } from '../../src/content/landmarkModels.ts';
import type { MapPlace } from '../../src/content/map.ts';
import { insideFootprint } from '../../src/engine/geo/polygon.ts';
import { makeProjection } from '../../src/engine/geo/projection.ts';
import { tileHeightAt } from '../../src/engine/render/TerrainMesh.ts';
import { decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';
import { headingYaw, orientedFrame } from '../../src/game/world/LandmarkFootprint.ts';

const CITY = 'public/city';
export const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${CITY}/manifest.json`, 'utf8')));
export const proj = makeProjection(manifest.origin);
const S = manifest.chunkSize;
const DEG = Math.PI / 180;
/** Top and base keep this far (deg) inside the frame's edges. */
export const FRAME_MARGIN_DEG = 3;
/** Steepest arrival look-up (deg): beyond it the orbit camera sinks to the pavement behind the player. */
export const ARRIVAL_PITCH_MAX = 15;
/** Ray fractions short of the target point: the last metres are the landmark's own walls. */
const RAY_END = 0.97;

const tiles = new Map<string, TerrainTile | null>();
export function terrain(x: number, z: number): number {
  const cx = Math.floor(x / S);
  const cz = Math.floor(z / S);
  const k = `${cx}_${cz}`;
  if (!tiles.has(k)) {
    const f = `${CITY}/terrain/${k}.binz`;
    const b = existsSync(f) ? gunzipSync(readFileSync(f)) : null;
    tiles.set(
      k,
      b ? decodeTerrainTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : null,
    );
  }
  const t = tiles.get(k);
  if (!t) throw new Error(`no terrain tile ${k}`);
  return tileHeightAt(t, cx * S, cz * S, x, z);
}

let io: NodeIO | null = null;
async function readGlbz(file: string): Promise<{ prim: Primitive; mat: number[]; name: string }[]> {
  if (!io) {
    await MeshoptDecoder.ready;
    io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  }
  const doc = await io.readBinary(new Uint8Array(gunzipSync(readFileSync(file))));
  return doc
    .getRoot()
    .listNodes()
    .flatMap((node) =>
      (node.getMesh()?.listPrimitives() ?? []).map((prim) => ({
        prim,
        mat: [...node.getWorldMatrix()],
        name: prim.getMaterial()?.getName() ?? '',
      })),
    );
}

/** Every primitive's triangles as world-space vertex triplets (9 floats per triangle). */
function triangles(prim: Primitive, mat: number[], keep: (x: number, y: number, z: number) => boolean): number[] {
  const pos = prim.getAttribute('POSITION');
  const idx = prim.getIndices();
  if (!pos) return [];
  const p = [0, 0, 0];
  const out: number[] = [];
  const n = idx ? idx.getCount() : pos.getCount();
  const m = (i: number): number => mat[i] ?? 0;
  for (let t = 0; t + 2 < n; t += 3) {
    const v: number[] = [];
    for (let k = 0; k < 3; k++) {
      pos.getElement(idx ? idx.getScalar(t + k) : t + k, p);
      const [x = 0, y = 0, z = 0] = p;
      v.push(
        m(0) * x + m(4) * y + m(8) * z + m(12),
        m(1) * x + m(5) * y + m(9) * z + m(13),
        m(2) * x + m(6) * y + m(10) * z + m(14),
      );
    }
    if (keep(((v[0] ?? 0) + (v[3] ?? 0) + (v[6] ?? 0)) / 3, 0, ((v[2] ?? 0) + (v[5] ?? 0) + (v[8] ?? 0)) / 3))
      out.push(...v);
  }
  return out;
}

/** Outlines whose baked building triangles the game drops for a hand model. */
const DROPPED = LANDMARK_OVERRIDES.flatMap((o) => [
  { polygon: o.footprint, margin: o.margin },
  ...o.areas.map((a) => ({ polygon: a.outline, margin: a.margin })),
]);

const CELL = 8;
interface ChunkTris {
  tris: Float32Array;
  cells: Map<string, number[]>;
}
const chunkTris = new Map<string, ChunkTris | null>();
async function chunk(cx: number, cz: number): Promise<ChunkTris | null> {
  const k = `${cx}_${cz}`;
  if (!chunkTris.has(k)) {
    const entry = manifest.chunks.find((c) => c.cx === cx && c.cz === cz);
    let tris: number[] = [];
    if (entry?.mesh)
      for (const { prim, mat, name } of await readGlbz(`${CITY}/${entry.mesh}`))
        if (name === 'buildings')
          tris = tris.concat(
            triangles(prim, mat, (x, _y, z) => !DROPPED.some((d) => insideFootprint(x, z, d.polygon, d.margin))),
          );
    const cells = new Map<string, number[]>();
    for (let t = 0; t < tris.length / 9; t++) {
      const xs = [tris[t * 9] ?? 0, tris[t * 9 + 3] ?? 0, tris[t * 9 + 6] ?? 0];
      const zs = [tris[t * 9 + 2] ?? 0, tris[t * 9 + 5] ?? 0, tris[t * 9 + 8] ?? 0];
      for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++)
        for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) {
          const c = `${i}_${j}`;
          const list = cells.get(c);
          if (list) list.push(t);
          else cells.set(c, [t]);
        }
    }
    chunkTris.set(k, tris.length ? { tris: new Float32Array(tris), cells } : null);
  }
  return chunkTris.get(k) ?? null;
}

/** Möller–Trumbore: segment parameter in (0, 1) where a→b crosses the triangle, or Infinity. */
function hitT(tr: Float32Array, t: number, a: readonly number[], d: readonly number[]): number {
  const o = t * 9;
  const v = (i: number): number => tr[o + i] ?? 0;
  const e1 = [v(3) - v(0), v(4) - v(1), v(5) - v(2)];
  const e2 = [v(6) - v(0), v(7) - v(1), v(8) - v(2)];
  const [dx = 0, dy = 0, dz = 0] = d;
  const [e1x = 0, e1y = 0, e1z = 0] = e1;
  const [e2x = 0, e2y = 0, e2z = 0] = e2;
  const px = dy * e2z - dz * e2y;
  const py = dz * e2x - dx * e2z;
  const pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-9) return Infinity;
  const sx = (a[0] ?? 0) - v(0);
  const sy = (a[1] ?? 0) - v(1);
  const sz = (a[2] ?? 0) - v(2);
  const u = (sx * px + sy * py + sz * pz) / det;
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const w = (dx * qx + dy * qy + dz * qz) / det;
  if (w < 0 || u + w > 1) return Infinity;
  const s = (e2x * qx + e2y * qy + e2z * qz) / det;
  return s > 0 && s < 1 ? s : Infinity;
}

/** A baked building wall or roof crosses the segment a→b (the first and last `RAY_END` share excepted). */
export async function blocked(a: readonly number[], b: readonly number[]): Promise<boolean> {
  const d = [(b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0), (b[2] ?? 0) - (a[2] ?? 0)];
  const len = Math.hypot(d[0] ?? 0, d[2] ?? 0);
  const seen = new Set<string>();
  for (let s = 0; s <= len; s += CELL / 2) {
    const x = (a[0] ?? 0) + ((d[0] ?? 0) * s) / len;
    const z = (a[2] ?? 0) + ((d[2] ?? 0) * s) / len;
    const cell = `${Math.floor(x / CELL)}_${Math.floor(z / CELL)}`;
    if (seen.has(cell)) continue;
    seen.add(cell);
    const ch = await chunk(Math.floor(x / S), Math.floor(z / S));
    for (const t of ch?.cells.get(cell) ?? []) if (ch && hitT(ch.tris, t, a, d) < RAY_END) return true;
  }
  return false;
}

/** What the arrival view should show: the main model's footprint centre, base and highest point. */
export interface ViewTarget {
  id: string;
  cx: number;
  cz: number;
  baseY: number;
  topY: number;
  /** Half the footprint's long side (m): side rays aim this far off-centre. */
  half: number;
}

export async function viewTarget(place: MapPlace): Promise<ViewTarget> {
  const id = place.landmark?.models[0];
  const o = LANDMARK_OVERRIDES.find((e) => e.id === id);
  if (!o) throw new Error(`${place.id}: no model ${String(id)}`);
  const rect = orientedFrame(o.footprint);
  const [ox, oz] = o.asset?.origin ?? [rect.cx, rect.cz];
  const yaw = headingYaw(o.asset?.heading ?? 0);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let top = -Infinity;
  let anyTop = -Infinity;
  if (o.asset)
    for (const { prim, mat } of await readGlbz(`public${o.asset.url}`)) {
      const v = triangles(prim, mat, () => true);
      for (let i = 0; i + 2 < v.length; i += 3) {
        const [lx = 0, y = 0, lz = 0] = [v[i], v[i + 1], v[i + 2]];
        // three.js makeRotationY about the model origin, then placed on its ground.
        const x = ox + lx * c + lz * s;
        const z = oz - lx * s + lz * c;
        anyTop = Math.max(anyTop, y);
        if (insideFootprint(x, z, o.footprint, o.margin + 3)) top = Math.max(top, y);
      }
    }
  const baseY = terrain(rect.cx, rect.cz);
  const localTop = Number.isFinite(top) ? top : Number.isFinite(anyTop) ? anyTop : (o.blockHeight ?? 20);
  return { id: o.id, cx: rect.cx, cz: rect.cz, baseY, topY: o.groundY + localTop, half: rect.halfLong };
}

export interface ViewCheck {
  /** Rays from the camera to the landmark's points that a baked building cuts. */
  blockedRays: number;
  rays: number;
  /** Angles (deg) of the top and base above the view centre line; in frame within ±(fov/2 − margin). */
  topDeg: number;
  baseDeg: number;
  /** Look pitch (deg) that centres top and base. */
  bestPitch: number;
  /** Compass heading (deg) from the player to the target's centre. */
  heading: number;
  distance: number;
}

/** The on-foot camera after arriving at (x, z) facing `heading` with look pitch `pitch` (deg): world [x, y, z]. */
export function cameraAt(x: number, z: number, heading: number, pitch: number): number[] {
  const f = ORBIT_TUNING.free;
  const h = heading * DEG;
  const p = pitch * DEG;
  const dx = Math.sin(h);
  const dz = -Math.cos(h);
  const px = x + Math.cos(h) * f.shoulder;
  const pz = z + Math.sin(h) * f.shoulder;
  const py = terrain(x, z) + f.height;
  return [px - dx * Math.cos(p) * f.distance, py - Math.sin(p) * f.distance, pz - dz * Math.cos(p) * f.distance];
}

export async function checkView(
  t: ViewTarget,
  x: number,
  z: number,
  heading: number,
  pitch: number,
): Promise<ViewCheck> {
  const cam = cameraAt(x, z, heading, pitch);
  const [cx = 0, cy = 0, cz = 0] = cam;
  const horiz = Math.hypot(t.cx - cx, t.cz - cz);
  const topA = Math.atan2(t.topY - cy, horiz) / DEG;
  const baseA = Math.atan2(t.baseY - cy, horiz) / DEG;
  // Side points across the line of sight, at 60 % of the height.
  const ux = -(t.cz - cz) / horiz;
  const uz = (t.cx - cx) / horiz;
  const side = Math.min(t.half * 0.6, horiz * 0.15);
  const H = t.topY - t.baseY;
  const points = [
    [t.cx, t.baseY + H * 0.97, t.cz],
    [t.cx, t.baseY + H * 0.6, t.cz],
    [t.cx, t.baseY + H * 0.3, t.cz],
    // Low over the street: a house or wall right in front of the camera hides the landmark's foot.
    [t.cx, t.baseY + Math.max(3, H * 0.1), t.cz],
    [t.cx + ux * side, t.baseY + H * 0.6, t.cz + uz * side],
    [t.cx - ux * side, t.baseY + H * 0.6, t.cz - uz * side],
  ];
  let blockedRays = 0;
  for (const pt of points) if (await blocked(cam, pt)) blockedRays++;
  return {
    blockedRays,
    rays: points.length,
    topDeg: topA - pitch,
    baseDeg: baseA - pitch,
    bestPitch: (topA + baseA) / 2,
    heading: headingTo(x, z, t.cx, t.cz),
    distance: Math.hypot(t.cx - x, t.cz - z),
  };
}

export function headingTo(x: number, z: number, tx: number, tz: number): number {
  return (((Math.atan2(tx - x, -(tz - z)) / DEG) % 360) + 360) % 360;
}

/** Top and base both inside the vertical field of view (with the margin). */
export function inFrame(c: Pick<ViewCheck, 'topDeg' | 'baseDeg'>): boolean {
  const half = ORBIT_TUNING.free.fov / 2 - FRAME_MARGIN_DEG;
  return c.topDeg <= half && c.baseDeg >= -half;
}
