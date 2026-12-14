import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { LANDMARK_OVERRIDES, type LandmarkOverride } from '../../src/content/landmarkModels.ts';
import { CharacterBody } from '../../src/engine/physics/CharacterBody.ts';
import { Physics } from '../../src/engine/physics/Physics.ts';
import { chunkKey, decodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';
import { headingYaw, orientedFrame } from '../../src/game/world/LandmarkFootprint.ts';
import { PATHS } from '../city/00-config.ts';
import { clusterHits, loadGlbz, worldToBlender, type Cluster, type Hit, type Mesh } from './audit.ts';
import { tileHeight } from './site.ts';

/**
 * Walk test of the hand-modelled landmarks as a player meets them (owner: "no spaces, nobody falling into the
 * ground, people can walk around it"). Runs the game's own CharacterBody (Rapier capsule, autostep, snap) on the
 * baked terrain heightfields + the landmark's packed collider, starting on a ring outside the model and spreading
 * by flood fill to everywhere a walker reaches (ramps, stairs, roofs included).
 *
 *     WALK="<id> [<id> …] | --all" npx vitest run tests/unit/walkcheck.run.test.ts
 *
 * (through vitest because Rapier's WASM import only resolves through Vite; the spec is skipped without WALK).
 *
 * Every frame of every walk is compared with what the player SEES (the drawn full model + drawn terrain):
 *   SINK    the legs are inside a drawn floor: a level drawn surface 0.2–1.0 m above the feet (falls into the floor)
 *   FLOAT   grounded, but nothing drawn within 0.3 m under the capsule's footprint (stands on an invisible ledge)
 *   THROUGH the body crosses a drawn wall (no collider there: walks into the building)
 *   WALL    blocked by a landmark collider with nothing drawn in front (an invisible wall)
 *   PIT     fell > 1.5 m and landed with a drawn floor overhead within 2.5 m (dropped into a gap under the model)
 * Hits are clustered like the ground audit (5 m cells, 20 m blocks). Baked city buildings and kerbs next to the
 * landmark are not loaded, so only the landmark and the terrain are under test.
 * Writes ~/Documents/ErbilLandmarks/audit/<id>.walk.json (WALK_LOW=1: the `_low` variants, <id>.walk.low.json).
 */

const ROOT = `${homedir()}/Documents/ErbilLandmarks`;
const DT = 1 / 60;
const RUN = 4.2; // combat.ts runSpeed
const WALK_SECONDS = 5;
const HEADINGS = 6;
const RING_OUT = 8;
/** Flood-fill cell (m), grown for wide parks so a landmark stays under ~MAX_CELLS walk starts. */
const MIN_CELL = 3;
const MAX_CELLS = 2500;
const SINK_MIN = 0.2;
const SINK_MAX = 1.0;
const FLOAT_MAX = 0.3;
const LEVEL = 0.5;
/** Frames (1/60 s) a walker must stand with nothing drawn under it before it counts as FLOAT. */
const FLOAT_FRAMES = 10;
/** Centre + 16 points at the capsule radius + skin (0.3 + 0.02 m, CharacterBody's default shape). */
const FOOT: readonly (readonly [number, number])[] = [
  [0, 0],
  ...Array.from(
    { length: 16 },
    (_, k) => [0.32 * Math.cos((k * Math.PI) / 8), 0.32 * Math.sin((k * Math.PI) / 8)] as const,
  ),
];
const TOP = 8;
const LOW = process.env.WALK_LOW === '1';

type Kind = 'SINK' | 'FLOAT' | 'THROUGH' | 'WALL' | 'PIT';
const KINDS: readonly Kind[] = ['SINK', 'FLOAT', 'THROUGH', 'WALL', 'PIT'];

const readBin = (path: string): ArrayBuffer => {
  const raw = readFileSync(path);
  const bytes = path.endsWith('z') ? gunzipSync(raw) : raw;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

function bvhOf(m: Mesh): MeshBVH {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setIndex(new BufferAttribute(m.indices, 1));
  return new MeshBVH(g);
}

function bounds(m: Mesh): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const p = m.positions;
  for (let i = 0; i < p.length; i += 3) {
    minX = Math.min(minX, p[i] ?? 0);
    maxX = Math.max(maxX, p[i] ?? 0);
    minZ = Math.min(minZ, p[i + 2] ?? 0);
    maxZ = Math.max(maxZ, p[i + 2] ?? 0);
  }
  return { minX, maxX, minZ, maxZ };
}

/** Loads every baked terrain tile overlapping the box into `physics`; returns the drawn-terrain height sampler. */
export function loadTerrain(
  physics: Physics,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): (x: number, z: number) => number {
  const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${PATHS.out}/manifest.json`, 'utf8')));
  const s = manifest.chunkSize;
  const tiles = new Map<string, TerrainTile>();
  for (const c of manifest.chunks) {
    if ((c.cx + 1) * s < minX || c.cx * s > maxX || (c.cz + 1) * s < minZ || c.cz * s > maxZ) continue;
    const tile = decodeTerrainTile(readBin(`${PATHS.out}/${c.terrain}`));
    tiles.set(chunkKey(c.cx, c.cz), tile);
    physics.addTerrain(chunkKey(c.cx, c.cz), tile, c.cx * s, c.cz * s);
  }
  return (x, z) => {
    const cx = Math.floor(x / s);
    const cz = Math.floor(z / s);
    const tile = tiles.get(chunkKey(cx, cz));
    if (!tile) throw new Error(`no baked terrain at ${x.toFixed(0)}, ${z.toFixed(0)}`);
    return tileHeight(tile, cx * s, cz * s, x, z);
  };
}

interface Report {
  id: string;
  starts: number;
  steps: number;
  reachedCells: number;
  counts: Record<Kind, number>;
  clusters: Record<Kind, (Cluster & { blender: [number, number, number]; on: string; drawn: string })[]>;
}

interface Placed {
  o: LandmarkOverride;
  place: { x: number; z: number; groundY: number; heading: number };
  model: Mesh;
  collider: Mesh | null;
  box: ReturnType<typeof bounds>;
  bvh: MeshBVH;
  colliderBvh: MeshBVH | null;
}

const placedCache = new Map<string, Placed>();

/** A landmark's packed full model + collider where the game puts it (as LandmarkAsset does). */
export async function placed(o: LandmarkOverride): Promise<Placed> {
  const hit = placedCache.get(o.id);
  if (hit) return hit;
  const asset = o.asset;
  if (!asset) throw new Error(`${o.id} has no hand-made asset`);
  const rect = orientedFrame(o.footprint);
  const [px, pz] = asset.origin ?? [rect.cx, rect.cz];
  const matrix = new Matrix4().makeRotationY(headingYaw(asset.heading)).setPosition(px, o.groundY, pz);
  // WALK_LOW=1: the lighter variant Medium / Low draw up close (with its own collider), where a landmark has one.
  const file = LOW && existsSync(`public/models/${o.id}_low.glbz`) ? `${o.id}_low` : o.id;
  const glb = await loadGlbz(file, matrix);
  if (!glb) throw new Error(`public/models/${file}.glbz is missing`);
  const p: Placed = {
    o,
    place: { x: px, z: pz, groundY: o.groundY, heading: asset.heading },
    model: glb.model,
    collider: o.collider ? glb.collider : null,
    box: bounds(glb.model),
    bvh: bvhOf(glb.model),
    colliderBvh: o.collider && glb.collider ? bvhOf(glb.collider) : null,
  };
  placedCache.set(o.id, p);
  return p;
}

async function walkOne(o: LandmarkOverride, all: readonly LandmarkOverride[]): Promise<Report> {
  const self = await placed(o);
  const { place } = self;
  const b = self.box;
  const physics = await Physics.create();
  const ground = loadTerrain(physics, b.minX - 40, b.minZ - 40, b.maxX + 40, b.maxZ + 40);
  // Every landmark reaching into the walk area is in the game at the same time (the Citadel mound + its town).
  const near: Placed[] = [];
  for (const other of all) {
    const p = other.id === o.id ? self : await placed(other);
    const q = p.box;
    const pad = RING_OUT + 2;
    if (q.maxX < b.minX - pad || q.minX > b.maxX + pad || q.maxZ < b.minZ - pad || q.minZ > b.maxZ + pad) continue;
    near.push(p);
    if (p.collider) physics.addStaticMesh(`landmark_${p.o.id}`, p.collider.positions, p.collider.indices);
  }

  const ray = new Ray(new Vector3(), new Vector3());
  /** Nearest drawn-model hit (any nearby landmark) along (origin, dir) within `far`: distance and |normal.y|. */
  const cast = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number) => {
    ray.origin.set(ox, oy, oz);
    ray.direction.set(dx, dy, dz).normalize();
    let best: { d: number; ny: number; id: string } | null = null;
    for (const p of near) {
      const h = p.bvh.raycastFirst(ray, DoubleSide, 0, best ? best.d : far);
      if (h && (!best || h.distance < best.d))
        best = { d: h.distance, ny: Math.abs(h.face?.normal.y ?? 0), id: p.o.id };
    }
    return best;
  };

  /** What the feet stand on: the landmark whose collider is right under them, else the terrain. */
  const supportOf = (x: number, y: number, z: number): string => {
    ray.origin.set(x, y + 0.15, z);
    ray.direction.set(0, -1, 0);
    let best = { d: Math.abs(y + 0.15 - ground(x, z)), on: 'terrain' };
    for (const p of near) {
      const h = p.colliderBvh?.raycastFirst(ray, DoubleSide, 0, best.d);
      if (h && h.distance < best.d) best = { d: h.distance, on: p.o.id };
    }
    return best.d < 0.6 ? best.on : 'air';
  };
  /** A landmark collider (not the terrain) within reach in front of the body: what stops a blocked walker. */
  const blockedByCollider = (x: number, y: number, z: number, dx: number, dz: number): boolean =>
    [0.15, 0.6, 1.0, 1.6].some((hy) => {
      ray.origin.set(x, y + hy, z);
      ray.direction.set(dx, 0, dz).normalize();
      return near.some((p) => p.colliderBvh?.raycastFirst(ray, DoubleSide, 0, 0.7) != null);
    });
  /** Open sky above (no landmark collider overhead): a street start, never one inside a closed house box. */
  const openSky = (x: number, y: number, z: number): boolean => {
    ray.origin.set(x, y + 0.2, z);
    ray.direction.set(0, 1, 0);
    return !near.some((p) => p.colliderBvh?.raycastFirst(ray, DoubleSide, 0, 500) != null);
  };
  const hits: Record<Kind, Hit[]> = { SINK: [], FLOAT: [], THROUGH: [], WALL: [], PIT: [] };
  const support = new WeakMap<Hit, string>();
  const seenHit = new Set<string>();
  const drawnBy = new WeakMap<Hit, string>();
  const add = (k: Kind, x: number, y: number, z: number, off: number, drawn = ''): void => {
    const key = `${k}${Math.round(x * 2)},${Math.round(y)},${Math.round(z * 2)}`;
    if (seenHit.has(key)) return;
    seenHit.add(key);
    const h = { x, y, z, off };
    support.set(h, supportOf(x, y, z));
    drawnBy.set(h, drawn);
    hits[k].push(h);
  };

  const w = b.maxX - b.minX + 2 * RING_OUT;
  const d = b.maxZ - b.minZ + 2 * RING_OUT;
  const cell = Math.max(MIN_CELL, Math.sqrt((w * d) / MAX_CELLS));
  const cellKey = (x: number, y: number, z: number): string =>
    `${Math.floor(x / cell)},${Math.floor(y / 2.5)},${Math.floor(z / cell)}`;
  const visited = new Set<string>();
  const queue: [number, number, number][] = [];
  const push = (x: number, y: number, z: number): void => {
    if (x < b.minX - RING_OUT || x > b.maxX + RING_OUT || z < b.minZ - RING_OUT || z > b.maxZ + RING_OUT) return;
    const k = cellKey(x, y, z);
    if (visited.has(k)) return;
    visited.add(k);
    queue.push([x, y, z]);
  };
  // Ring of starts outside the model on the drawn terrain: where a player arrives from the street.
  const perim = (x0: number, z0: number, x1: number, z1: number): void => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / cell));
    for (let i = 0; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      const z = z0 + ((z1 - z0) * i) / n;
      if (openSky(x, ground(x, z), z)) push(x, ground(x, z), z);
    }
  };
  const [ax, az, bx, bz] = [b.minX - RING_OUT + 1, b.minZ - RING_OUT + 1, b.maxX + RING_OUT - 1, b.maxZ + RING_OUT - 1];
  perim(ax, az, bx, az);
  perim(bx, az, bx, bz);
  perim(bx, bz, ax, bz);
  perim(ax, bz, ax, az);

  const body = new CharacterBody(physics, ax, ground(ax, az) + 0.05, az);
  physics.step(DT);
  let steps = 0;
  let starts = 0;
  while (queue.length > 0) {
    const [sx, sy, sz] = queue.shift() as [number, number, number];
    for (let hIdx = 0; hIdx < HEADINGS; hIdx++) {
      const yaw = ((hIdx + 0.5 * (starts % 2)) / HEADINGS) * Math.PI * 2;
      const dx = Math.sin(yaw);
      const dz = Math.cos(yaw);
      body.teleport(sx, sy + 0.05, sz);
      physics.step(DT);
      if (!body.canStand(1.75)) break;
      starts++;
      let fallFrom: number | null = null;
      let floatFrames = 0;
      let blockedFrames = 0;
      let px0 = sx;
      let pz0 = sz;
      for (let f = 0; f < WALK_SECONDS / DT; f++) {
        body.move(DT, dx * RUN, dz * RUN, false, 0);
        physics.step(DT);
        steps++;
        const { x, y, z } = body.feet;
        if (
          x < b.minX - RING_OUT - 2 ||
          x > b.maxX + RING_OUT + 2 ||
          z < b.minZ - RING_OUT - 2 ||
          z > b.maxZ + RING_OUT + 2
        )
          break;
        const t = ground(x, z);
        const moved = Math.hypot(x - px0, z - pz0);
        // Legs inside a drawn floor.
        const above = cast(x, y + SINK_MAX, z, 0, -1, 0, SINK_MAX - SINK_MIN);
        if (above && above.ny > LEVEL) add('SINK', x, y, z, -(SINK_MAX - above.d), above.id);
        if (body.grounded) {
          if (fallFrom !== null && fallFrom - y > 1.5) {
            const roof = cast(x, y + 0.3, z, 0, 1, 0, 2.2);
            if (roof) add('PIT', x, y, z, -(fallFrom - y));
          }
          fallFrom = null;
          // anything drawn under the capsule's footprint (radius 0.3): a body resting on an edge stands on it
          const under = FOOT.some(([fx, fz]) => cast(x + fx, y + FLOAT_MAX, z + fz, 0, -1, 0, 2 * FLOAT_MAX) !== null);
          const onGround = FOOT.some(([fx, fz]) => Math.abs(y - ground(x + fx, z + fz)) <= FLOAT_MAX);
          // a body still touching the ledge it just walked off counts for a frame or two: only a standing that lasts
          floatFrames = !under && !onGround ? floatFrames + 1 : 0;
          if (floatFrames === FLOAT_FRAMES) {
            const deep = cast(x, y, z, 0, -1, 0, 50);
            add('FLOAT', x, y, z, Math.min(y - t, deep ? deep.d : Infinity), deep?.id);
          }
          if (Math.abs(y - sy) < 2.4 || y > t + 1) push(x, y, z);
        } else if (fallFrom === null) fallFrom = y;
        // Body crossing a drawn wall between frames (knee and chest height).
        if (moved > 1e-3)
          for (const hy of [0.5, 1.3]) {
            const thru = cast(px0, y + hy, pz0, x - px0, 0, z - pz0, moved);
            if (thru && thru.ny < LEVEL) {
              add('THROUGH', x, y + hy, z, 0, thru.id);
              break;
            }
          }
        // Blocked with nothing drawn in front and no steep drawn ground: an invisible wall.
        if (moved < RUN * DT * 0.2) {
          blockedFrames++;
          if (blockedFrames === 12) {
            const front = [0.15, 0.6, 1.0, 1.6].some((hy) => cast(x, y + hy, z, dx, 0, dz, 0.7) !== null);
            if (!front && blockedByCollider(x, y, z, dx, dz)) add('WALL', x, y, z, 0);
          }
          if (blockedFrames > 30) break;
        } else blockedFrames = 0;
        px0 = x;
        pz0 = z;
      }
    }
  }
  body.dispose();
  const blenderOf = (c: Cluster): [number, number, number] =>
    worldToBlender(place, c.worst.x, c.worst.y, c.worst.z).map((v) => Math.round(v * 10) / 10) as [
      number,
      number,
      number,
    ];
  const clusters = Object.fromEntries(
    KINDS.map((k) => [
      k,
      clusterHits(hits[k], 5, 20).map((c) => ({
        ...c,
        blender: blenderOf(c),
        on: support.get(c.worst) ?? '?',
        drawn: drawnBy.get(c.worst) ?? '',
      })),
    ]),
  ) as Report['clusters'];
  return {
    id: o.id,
    starts,
    steps,
    reachedCells: visited.size,
    counts: Object.fromEntries(KINDS.map((k) => [k, hits[k].length])) as Record<Kind, number>,
    clusters,
  };
}

export async function main(args: readonly string[]): Promise<void> {
  const hand = LANDMARK_OVERRIDES.filter((o) => o.asset);
  const picked = args.includes('--all') ? hand : hand.filter((o) => args.includes(o.id));
  const unknown = args.filter((a) => a !== '--all' && !hand.some((o) => o.id === a));
  if (unknown.length > 0 || picked.length === 0)
    throw new Error(
      `usage: WALK="<id>… | --all" npx vitest run tests/unit/walkcheck.run.test.ts (unknown: ${unknown.join(', ') || 'none'})`,
    );
  mkdirSync(`${ROOT}/audit`, { recursive: true });
  for (const o of picked) {
    const t0 = Date.now();
    const r = await walkOne(o, hand);
    writeFileSync(`${ROOT}/audit/${o.id}.walk${LOW ? '.low' : ''}.json`, JSON.stringify(r, null, 1));
    const sum = KINDS.map((k) => `${k} ${r.clusters[k].length}`).join(' · ');
    console.log(
      `\n${o.id}: ${sum} · ${r.starts} walks, ${r.reachedCells} cells, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
    );
    for (const k of KINDS)
      for (const c of r.clusters[k].slice(0, TOP))
        console.log(
          `  ${k.padEnd(7)} world ${c.cx.toFixed(1)}, ${c.cz.toFixed(1)} y ${c.worst.y.toFixed(1)}  blender ${c.blender.join(', ')}  n ${c.n}  size ${c.sizeX.toFixed(1)}x${c.sizeZ.toFixed(1)}  worst ${c.worst.off.toFixed(2)} m  on ${c.on}`,
        );
  }
}
