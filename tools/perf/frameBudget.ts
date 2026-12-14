/**
 * Headless frame-budget audit (handoff §13): for a few real focus points and each quality tier, the estimated
 * triangles and draw calls per feature from the same content tunables and builders the game uses (chunk radius, tree
 * cell LOD, street dressing + roof/wall clutter + signs, light-prop instances, signal heads, crowd, traffic,
 * landmarks, LOD tiles), for the worst of eight camera headings. Prints numbers only.
 * Usage: npx tsx tools/perf/frameBudget.ts [public/city]
 *
 * ponytail: estimates, not renderer.info — junction, lamp and sky triangles are left out (a few k), the shadow pass
 * is approximated by caster chunks inside each shadow map's reach, realistic `?chars=real` crowds are not counted.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { LANDMARKS } from '../../src/content/landmarks';
import { LANDMARK_OVERRIDES, LANDMARK_TIERS, nearUrl } from '../../src/content/landmarkModels';
import { LIGHTING } from '../../src/content/lighting';
import { ANIMALS, CROWD_LOD, CROWD_TARGETS as TARGETS, OUTFITS } from '../../src/content/pedestrians';
import { PHOTO_SPOTS } from '../../src/content/photoSpots';
import { STREET_DRESSING } from '../../src/content/streetDressing';
import { STREET_SURFACES } from '../../src/content/streetSurfaces';
import { SIGNAL_HEADS, TRAFFIC_MIX } from '../../src/content/traffic';
import { TREE_CONTEXT, TREE_LOD, TREE_SPECIES } from '../../src/content/trees';
import { makeProjection } from '../../src/engine/geo/projection';
import { decodeNav } from '../../src/engine/nav/NavData';
import { NavWorld } from '../../src/engine/nav/NavWorld';
import { TIERS, type TierId } from '../../src/engine/render/QualityTiers';
import { wantsCoarse } from '../../src/engine/streaming/LodManager';
import { decodeProps, type PropRecord } from '../../src/engine/streaming/ChunkFormat';
import { assignTreeSpecies, treeCellIndex, treesNear, type PropTree } from '../../src/engine/streaming/treeSpecies';
import { landmarkZones } from '../../src/game/combat/noWeaponZones';
import { createAnimalGeometry } from '../../src/game/factories/createAnimalGeometry';
import { createPedestrianGeometry } from '../../src/game/factories/createPedestrianGeometry';
import { createPedestrianFarGeometry } from '../../src/game/factories/createPedestrianLowGeometry';
import { createStreetDressingGeometry } from '../../src/game/factories/createStreetDressingGeometry';
import { createTrafficVehicleGeometry } from '../../src/game/factories/createTrafficVehicleGeometry';

import {
  FootprintGrid,
  clutterShown,
  planChunkDressing,
  splitClutter,
  type DressingPlan,
  type NodeInfo,
} from '../../src/game/world/dressingPlacement';
import { signalHeadPlacements } from '../../src/game/world/SignalHeads';
import { LIGHT_KINDS, lightPropPlan } from '../../src/game/world/streetClutter';
import { treeMesh } from '../../src/game/world/treeModels';
import { signGeometry } from '../../src/game/world/worldSigns';
import { Mesh, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder as ThreeMeshopt } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { WATER } from '../../src/content/water';
import { findJets, splitWater } from '../../src/game/world/Water';

/** §13 budgets: on-screen draw calls and triangles per tier. */
export const BUDGET: Record<TierId, { draws: number; tris: number }> = {
  high: { draws: 400, tris: 2_000_000 },
  medium: { draws: 150, tris: 450_000 },
  low: { draws: 90, tris: 200_000 },
};

export const FEATURES = [
  'terrain+buildings',
  'baked props',
  'trees',
  'lod tiles',
  'landmarks',
  'water',
  'dressing',
  'clutter',
  'signs',
  'light props',
  'signals',
  'crowd',
  'traffic',
  'junctions+lamps+sky',
  'shadow pass',
] as const;
export type Feature = (typeof FEATURES)[number];
export interface Cost {
  tris: number;
  draws: number;
}
export interface Row {
  focus: string;
  tier: TierId;
  heading: number;
  features: Record<Feature, Cost>;
  total: Cost;
}

/** Something drawn: a circle (world x/z, radius) the frustum test sees, or always drawn (r = Infinity). */
interface Item {
  f: Feature;
  x: number;
  z: number;
  r: number;
  tris: number;
  draws: number;
  caster?: boolean;
}

/** Camera 62° vertical FOV (Game.ts) at 16:9: horizontal half-angle ≈ 47°. */
const HALF_H = Math.atan(Math.tan((62 / 2) * (Math.PI / 180)) * (16 / 9));
const inView = (it: Item, fx: number, fz: number, heading: number): boolean => {
  if (!Number.isFinite(it.r)) return true;
  const d = Math.hypot(it.x - fx, it.z - fz);
  if (d <= it.r) return true;
  const a = Math.atan2(it.x - fx, -(it.z - fz));
  const diff = Math.abs(((a - heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  return diff <= HALF_H + Math.asin(Math.min(1, it.r / d));
};

const glbBytes = (dir: string, f: string): Uint8Array => {
  const b = readFileSync(join(dir, f));
  return f.endsWith('z') ? gunzipSync(b) : b;
};
interface GlbJson {
  nodes?: Array<{ name?: string; mesh?: number }>;
  meshes?: Array<{ primitives: Array<{ indices?: number; material?: number }> }>;
  materials?: Array<{ name?: string }>;
  accessors: Array<{ count: number }>;
}
const glbJson = (bytes: Uint8Array): GlbJson => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))) as GlbJson;
};
/** Primitives (one draw each) with their triangles and material name, from the GLB JSON only. */
const primitives = (j: GlbJson): Array<{ tris: number; material: string }> =>
  (j.meshes ?? []).flatMap((m) =>
    m.primitives.map((p) => ({
      tris: (j.accessors[p.indices ?? -1]?.count ?? 0) / 3,
      material: j.materials?.[p.material ?? -1]?.name ?? '',
    })),
  );
const tri = (g: BufferGeometry | null): number =>
  g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0;

interface Entry {
  cx: number;
  cz: number;
  mesh: string | null;
  props: string | null;
  nav: string | null;
  triangles: number;
}

export async function frameBudget(dir = 'public/city'): Promise<Row[]> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    chunkSize: number;
    chunks: Entry[];
    propLibrary: string;
    propTypes: string[];
    origin: { lat: number; lon: number };
    lod: { tileSize: number; tiles: string[]; coarse?: { dir: string; tiles: string[] } };
  };
  const coarseTiles = new Set(manifest.lod.coarse?.tiles);
  const size = manifest.chunkSize;
  const proj = makeProjection(manifest.origin);
  const byKey = new Map(manifest.chunks.map((c) => [`${c.cx}_${c.cz}`, c]));

  // Prop library: same layout as City.load (baked types, then each species' far mesh followed by its near mesh).
  const libTris = new Map<string, number>();
  const lj = glbJson(glbBytes(dir, manifest.propLibrary));
  for (const n of lj.nodes ?? []) {
    if (n.name === undefined || n.mesh === undefined) continue;
    const prims = lj.meshes?.[n.mesh]?.primitives ?? [];
    libTris.set(
      n.name,
      prims.reduce((s, p) => s + (lj.accessors[p.indices ?? -1]?.count ?? 0) / 3, 0),
    );
  }
  const library: Array<{ tree?: PropTree; tris: number }> = manifest.propTypes.map((n) => ({
    tris: libTris.get(n) ?? 0,
    ...(n.startsWith('tree_') ? { tree: { kind: 'generic', ...TREE_CONTEXT.reach } as const } : {}),
  }));
  for (const sp of TREE_SPECIES) {
    library.push({ tris: treeMesh(sp, true).index.length / 3 });
    const far = library.length - 1;
    const w = { boulevard: TREE_CONTEXT.boulevard[sp] ?? 0, street: TREE_CONTEXT.street[sp] ?? 0 };
    library.push({
      tris: treeMesh(sp).index.length / 3,
      tree: { kind: 'species', ...w, park: TREE_CONTEXT.park[sp] ?? 0, far },
    });
  }
  const propTris = (r: PropRecord, far: boolean): number => {
    const e = library[r.type];
    const t = e?.tree;
    return far && t?.kind === 'species' && t.far !== undefined ? (library[t.far]?.tris ?? 0) : (e?.tris ?? 0);
  };

  const navCache = new Map<string, ReturnType<typeof decodeNav> | null>();
  const navOf = (key: string) => {
    if (!navCache.has(key)) {
      const nav = byKey.get(key)?.nav;
      const b = nav ? glbBytes(dir, nav) : null;
      navCache.set(key, b ? decodeNav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : null);
    }
    return navCache.get(key) ?? null;
  };

  interface ChunkInfo {
    meshPrims: Array<{ tris: number; material: string }>;
    terrainTris: number;
    props: number;
    trees: PropRecord[];
  }
  const chunkCache = new Map<string, ChunkInfo>();
  const chunkInfo = (c: Entry): ChunkInfo => {
    const key = `${c.cx}_${c.cz}`;
    let hit = chunkCache.get(key);
    if (hit) return hit;
    const meshPrims = c.mesh && c.mesh !== 'null' ? primitives(glbJson(glbBytes(dir, c.mesh))) : [];
    const pb = c.props && c.props !== 'null' ? glbBytes(dir, c.props) : null;
    const baked = pb ? decodeProps(pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength) as ArrayBuffer) : [];
    const navs = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const n = navOf(`${c.cx + dx}_${c.cz + dz}`);
        if (n) navs.push(n);
      }
    const bakedTrees = baked.filter((r) => library[r.type]?.tree);
    const bakedTotal = baked.reduce((s, r) => s + propTris(r, false), 0);
    hit = {
      meshPrims,
      terrainTris: c.triangles - bakedTotal - meshPrims.reduce((s, p) => s + p.tris, 0),
      props: baked.filter((r) => !library[r.type]?.tree).reduce((s, r) => s + propTris(r, false), 0),
      trees: [...assignTreeSpecies(bakedTrees, navs, library, c.cx * size, c.cz * size)],
    };
    chunkCache.set(key, hit);
    return hit;
  };

  // Street dressing plan per chunk, planned as StreetDressing.planJob does (footprints, walls, roofs from the chunk's
  // `buildings` primitives; nav of the 3×3 neighbourhood).
  const zones = landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon));
  const planCache = new Map<string, DressingPlan>();
  const planOf = async (c: Entry): Promise<DressingPlan> => {
    const key = `${c.cx}_${c.cz}`;
    const hit = planCache.get(key);
    if (hit) return hit;
    const ox = c.cx * size;
    const oz = c.cz * size;
    const grid = new FootprintGrid(ox - 8, oz - 8, size + 16, STREET_DRESSING.footprintCell);
    const roofs: number[] = [];
    const wallPos: number[] = [];
    const wallNrm: number[] = [];
    let any = false;
    if (c.mesh && c.mesh !== 'null') {
      const doc = await io.readBinary(glbBytes(dir, c.mesh));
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
          const p: number[] = [];
          const ny: number[] = [];
          const nx: number[] = [];
          const nz: number[] = [];
          const v = [0, 0, 0];
          for (let i = 0; i < pos.getCount(); i++) {
            pos.getElement(i, v);
            const [a = 0, b = 0, cc = 0] = v;
            p.push(m[0] * a + m[4] * b + m[8] * cc + m[12], m[1] * a + m[5] * b + m[9] * cc + m[13]);
            p.push(m[2] * a + m[6] * b + m[10] * cc + m[14]);
            nrm.getElement(i, v);
            const [u = 0, w = 0, s = 0] = v;
            nx.push(m[0] * u + m[4] * w + m[8] * s);
            ny.push(m[1] * u + m[5] * w + m[9] * s);
            nz.push(m[2] * u + m[6] * w + m[10] * s);
          }
          const ix = idx.getArray() ?? [];
          for (let i = 0; i + 2 < ix.length; i += 3) {
            const tri3 = [ix[i] ?? 0, ix[i + 1] ?? 0, ix[i + 2] ?? 0];
            const a = tri3[0] ?? 0;
            const nyA = ny[a] ?? 0;
            if (nyA >= 0.5) {
              const [b = 0, cc = 0] = tri3.slice(1);
              grid.addTriangle(
                p[a * 3] ?? 0,
                p[a * 3 + 2] ?? 0,
                p[b * 3] ?? 0,
                p[b * 3 + 2] ?? 0,
                p[cc * 3] ?? 0,
                p[cc * 3 + 2] ?? 0,
              );
              any = true;
              for (const k of tri3) roofs.push(p[k * 3] ?? 0, p[k * 3 + 1] ?? 0, p[k * 3 + 2] ?? 0);
            } else if (Math.abs(nyA) <= 0.05) {
              const l = Math.hypot(nx[a] ?? 0, nz[a] ?? 0) || 1;
              for (const k of tri3) wallPos.push(p[k * 3] ?? 0, p[k * 3 + 1] ?? 0, p[k * 3 + 2] ?? 0);
              wallNrm.push((nx[a] ?? 0) / l, (nz[a] ?? 0) / l);
            }
          }
        }
      }
    }
    const nav = new NavWorld();
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const k = `${c.cx + dx}_${c.cz + dz}`;
        const n = navOf(k);
        if (n) nav.add(k, n);
      }
    const edges = nav.edgeList();
    const plan = planChunkDressing({
      key,
      originX: ox,
      originZ: oz,
      chunkSize: size,
      edges: edges.filter((e) => e.chunk === key),
      nearbyEdges: edges,
      nearbyWalks: nav.walkList(),
      nodeInfo: (node: number, ownId: number): NodeInfo => {
        const ids = nav.edgesAt(node);
        let other = 0;
        for (const id of ids) {
          const e = nav.edges.get(id);
          if (e && e.id !== ownId) other = Math.max(other, e.width);
        }
        return { degree: ids.length, otherMaxWidth: other };
      },
      footprints: any ? grid : null,
      config: STREET_DRESSING,
      avoid: zones,
      walls: { positions: Float32Array.from(wallPos), normals: Float32Array.from(wallNrm) },
      roofs: Float32Array.from(roofs),
    });
    planCache.set(key, plan);
    return plan;
  };
  const geomCache = new Map<string, { base: Cost; clutter: Cost; signs: Cost; lights: Map<string, number> }>();
  const dressingCost = async (c: Entry) => {
    const key = `${c.cx}_${c.cz}`;
    const hit = geomCache.get(key);
    if (hit) return hit;
    const plan = await planOf(c);
    const ox = c.cx * size;
    const oz = c.cz * size;
    const { base, clutter } = splitClutter(plan);
    const g = createStreetDressingGeometry(base, ox, oz, STREET_DRESSING.barTileMetres);
    const parts = [g.solid, g.bars, g.trees, plan.posters.length ? 1 : null];
    const baseCost = {
      tris: tri(g.solid) + tri(g.bars) + tri(g.trees) + plan.posters.length * 2,
      draws: parts.filter((p) => p !== null).length,
    };
    const cg = createStreetDressingGeometry(clutter, ox, oz, 1).solid;
    const sg = signGeometry(plan.signs, ox, oz);
    const lights = new Map<string, number>();
    for (const l of plan.lights) lights.set(l.kind, (lights.get(l.kind) ?? 0) + 1);
    const out = {
      base: baseCost,
      clutter: { tris: tri(cg), draws: cg ? 1 : 0 },
      signs: { tris: tri(sg), draws: sg ? 1 : 0 },
      lights,
    };
    geomCache.set(key, out);
    return out;
  };

  // Per-instance triangles of the global instanced features.
  const lightTris = new Map(
    LIGHT_KINDS.map((k) => [k, tri(createStreetDressingGeometry(lightPropPlan(k), 0, 0, 1).solid)] as const),
  );
  const pedNear = OUTFITS.reduce((s, o) => s + tri(createPedestrianGeometry(o.id)), 0) / OUTFITS.length;
  const pedFar = OUTFITS.reduce((s, o) => s + tri(createPedestrianFarGeometry(o.id)), 0) / OUTFITS.length;
  const animalTris = ANIMALS.reduce((s, a) => s + tri(createAnimalGeometry(a.id)), 0) / ANIMALS.length;
  const carTris =
    TRAFFIC_MIX.reduce((s, m) => s + tri(createTrafficVehicleGeometry(m.model, { taxi: m.taxi })), 0) /
    TRAFFIC_MIX.length;
  const SIGNAL_TRIS = 24 + 12 + 36; // housing box + 6-sided pole + three lamp boxes

  // Triangles per local chunk of each LOD tile (the `_CHUNK` attribute of each triangle's first vertex).
  const tileCache = new Map<string, { perChunk: Float64Array; draws: number }>();
  const tileChunks = async (t: string, chunks: number, coarse: boolean) => {
    const file = `${coarse ? (manifest.lod.coarse?.dir ?? 'lod') : 'lod'}/${t}.glbz`;
    let hit = tileCache.get(file);
    if (hit) return hit;
    const doc = await io.readBinary(glbBytes(dir, file));
    const perChunk = new Float64Array(chunks);
    let draws = 0;
    const v = [0];
    for (const mesh of doc.getRoot().listMeshes())
      for (const prim of mesh.listPrimitives()) {
        draws++;
        const ix = prim.getIndices()?.getArray() ?? [];
        const ch = prim.getAttribute('_CHUNK');
        for (let i = 0; i + 2 < ix.length; i += 3) {
          ch?.getElement(ix[i] ?? 0, v);
          const c = ch ? Math.min(chunks - 1, Math.max(0, Math.round((v[0] ?? 0) * 16))) : 0;
          perChunk[c] = (perChunk[c] ?? 0) + 1;
        }
      }
    hit = { perChunk, draws };
    tileCache.set(file, hit);
    return hit;
  };

  const landmarkTris = new Map<string, number>();
  const modelTris = (url: string): number => {
    let t = landmarkTris.get(url);
    if (t === undefined) {
      // the collider mesh rides in the same file but is never drawn
      const j = glbJson(glbBytes(join(dir, '..'), url.slice(1)));
      const hidden = new Set((j.nodes ?? []).filter((n) => n.name === 'collider').map((n) => n.mesh));
      t = primitives({ ...j, meshes: (j.meshes ?? []).filter((_, i) => !hidden.has(i)) }).reduce(
        (s, p) => s + p.tris,
        0,
      );
      landmarkTris.set(url, t);
    }
    return t;
  };

  // Water surface (triangles incl. foam strips) and jet count per full model, found the way the game finds them.
  const fountainCache = new Map<string, { waterTris: number; jets: number }>();
  const fountains = async (url: string): Promise<{ waterTris: number; jets: number }> => {
    let hit = fountainCache.get(url);
    if (!hit) {
      await ThreeMeshopt.ready;
      const bytes = glbBytes(join(dir, '..'), url.slice(1));
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const gltf = await new GLTFLoader().setMeshoptDecoder(ThreeMeshopt).parseAsync(ab, '');
      gltf.scene.updateMatrixWorld(true);
      const model = gltf.scene.getObjectByName('model');
      const g = model instanceof Mesh ? (model.geometry as BufferGeometry) : null;
      const water = g && model ? splitWater(g, model.matrixWorld) : null;
      hit = {
        waterTris: water ? water.getAttribute('position').count / 3 : 0,
        jets: g && model ? findJets(g, model.matrixWorld).length : 0,
      };
      fountainCache.set(url, hit);
    }
    return hit;
  };

  // Focus points: Sara Square (dense centre), the Great Mosque by the bazaar, Azadi Park, and the chunk with the most
  // arterial lane edges within 3 km of Sara Square (a main road).
  const spot = (id: string) => {
    const s = PHOTO_SPOTS.find((p) => p.id === id);
    if (!s) throw new Error(`photo spot ${id} missing`);
    return proj.toLocal(s.lat, s.lon);
  };
  const centre = spot('sara_square');
  let road = { x: centre.x, z: centre.z, n: -1 };
  for (const c of manifest.chunks) {
    const x = (c.cx + 0.5) * size;
    const z = (c.cz + 0.5) * size;
    if (Math.hypot(x - centre.x, z - centre.z) > 3000) continue;
    const n = navOf(`${c.cx}_${c.cz}`)?.edges.filter((e) => e.cls <= 1).length ?? 0;
    if (n > road.n) road = { x, z, n };
  }
  const foci: Array<[string, { x: number; z: number }]> = [
    ['Sara Square', centre],
    ['Great Mosque', spot('great_mosque')],
    ['main road', road],
    ['Azadi Park', spot('azadi_park')],
  ];

  const rows: Row[] = [];
  for (const [label, { x: fx, z: fz }] of foci) {
    for (const tier of Object.values(TIERS)) {
      const items: Item[] = [];
      const loaded = manifest.chunks.filter(
        (c) => Math.hypot((c.cx + 0.5) * size - fx, (c.cz + 0.5) * size - fz) <= tier.chunkRadius,
      );
      const loadedKeys = new Set(loaded.map((c) => `${c.cx}_${c.cz}`));
      const r = size * Math.SQRT1_2;
      const cells = TREE_LOD.cells;
      const cell = size / cells;
      const tc = STREET_DRESSING.clutter.tiers[tier.id];
      const buildRadius = Math.min(STREET_DRESSING.buildRadius, tier.chunkRadius * STREET_DRESSING.tierRadiusShare);
      const lights = new Map<string, number>();
      const nav = new NavWorld();
      const juncR = Math.min(
        STREET_SURFACES.junctions.build.radius,
        tier.chunkRadius * STREET_SURFACES.junctions.build.tierRadiusShare,
      );
      for (const c of loaded) {
        const key = `${c.cx}_${c.cz}`;
        const x = (c.cx + 0.5) * size;
        const z = (c.cz + 0.5) * size;
        const info = chunkInfo(c);
        const buildings = info.meshPrims.filter((p) => p.material === 'buildings');
        items.push({ f: 'terrain+buildings', x, z, r, tris: info.terrainTris, draws: 1 });
        for (const p of info.meshPrims)
          items.push({ f: 'terrain+buildings', x, z, r, tris: p.tris, draws: 1, caster: buildings.includes(p) });
        if (info.props > 0) items.push({ f: 'baked props', x, z, r, tris: info.props, draws: 1, caster: true });
        // Tree cells, each its near or far mesh (ChunkManager.switchTreeLod).
        const byCell = new Map<number, PropRecord[]>();
        for (const t of info.trees) {
          const k = treeCellIndex(t.x, t.z, cell, cells);
          byCell.set(k, [...(byCell.get(k) ?? []), t]);
        }
        for (const [k, rs] of byCell) {
          const i = k % cells;
          const j = Math.floor(k / cells);
          const near = treesNear(c.cx * cells + i, c.cz * cells + j, cell, fx, fz, TREE_LOD.farFrom[tier.id]);
          const shadow = treesNear(c.cx * cells + i, c.cz * cells + j, cell, fx, fz, TREE_LOD.shadowFrom[tier.id]);
          items.push({
            f: 'trees',
            x: (c.cx * cells + i + 0.5) * cell,
            z: (c.cz * cells + j + 0.5) * cell,
            r: cell * Math.SQRT1_2,
            tris: rs.reduce((s, t) => s + propTris(t, !near), 0),
            draws: 1,
            caster: shadow,
          });
        }
        const n = navOf(key);
        if (n) nav.add(key, n);
        if (n && n.edges.length > 0 && Math.hypot(x - fx, z - fz) <= juncR)
          items.push({ f: 'junctions+lamps+sky', x, z, r, tris: 0, draws: 2 });
        if (Math.hypot(x - fx, z - fz) > buildRadius) continue;
        const d = await dressingCost(c);
        items.push({ f: 'dressing', x, z, r, ...d.base });
        items.push({ f: 'signs', x, z, r, ...d.signs });
        if (clutterShown(key, fx, fz, size, tc.clutterRadius)) items.push({ f: 'clutter', x, z, r, ...d.clutter });
        if (tc.lightProps) for (const [k, v] of d.lights) lights.set(k, (lights.get(k) ?? 0) + v);
      }
      // LOD tiles inside lodRadius, hidden only when all their chunks are loaded (LodManager mask).
      const ts = manifest.lod.tileSize;
      const per = ts / size;
      for (const t of manifest.lod.tiles) {
        const [tx = 0, tz = 0] = t.split('_').map(Number);
        const x = (tx + 0.5) * ts;
        const z = (tz + 0.5) * ts;
        const d = Math.hypot(x - fx, z - fz);
        if (d > tier.lodRadius) continue;
        let all = true;
        for (let j = 0; j < per && all; j++)
          for (let i = 0; i < per && all; i++) all = loadedKeys.has(`${tx * per + i}_${tz * per + j}`);
        if (all) continue;
        // LodManager trims the index to the chunks that are not loaded.
        // Coarse variant past lodCoarseFrom (LodManager.wantsCoarse on a fresh load).
        const coarse = coarseTiles.has(t) && wantsCoarse(null, d, tier.lodCoarseFrom);
        const { perChunk, draws } = await tileChunks(t, per * per, coarse);
        let tris = 0;
        for (let j = 0; j < per; j++)
          for (let i = 0; i < per; i++)
            if (!loadedKeys.has(`${tx * per + i}_${tz * per + j}`)) tris += perChunk[j * per + i] ?? 0;
        items.push({ f: 'lod tiles', x, z, r: ts * Math.SQRT1_2, tris, draws });
      }
      for (const l of LANDMARK_OVERRIDES) {
        if (!l.asset) continue;
        const pts = l.footprint;
        const x = l.asset.origin?.[0] ?? pts.reduce((s, p) => s + p[0], 0) / pts.length;
        const z = l.asset.origin?.[1] ?? pts.reduce((s, p) => s + p[1], 0) / pts.length;
        const d = Math.hypot(x - fx, z - fz);
        if (d > tier.lodRadius) continue;
        const lt = LANDMARK_TIERS[tier.id];
        const full = d <= l.asset.lodDistance * lt.lodScale || !l.asset.lodUrl;
        const caster = full ? lt.fullShadow : d <= lt.lodShadowRadius;
        const near = nearUrl(lt, l.asset);
        const url = full ? near : (l.asset.lodUrl ?? l.asset.url);
        items.push({ f: 'landmarks', x, z, r: 150, tris: modelTris(url), draws: 1, caster });
        if (!full) continue;
        const w = await fountains(near);
        const wt = WATER.tiers[tier.id];
        const quads = w.jets * (wt.particlesPerJet + wt.mistPerJet);
        if (w.waterTris > 0) items.push({ f: 'water', x, z, r: 150, tris: w.waterTris, draws: 1 });
        if (quads > 0) items.push({ f: 'water', x, z, r: 150, tris: quads * 2, draws: 1 });
      }
      const cap = STREET_DRESSING.clutter.instanceCapacity;
      for (const [k, v] of lights) {
        const tris = (lightTris.get(k as (typeof LIGHT_KINDS)[number]) ?? 0) * Math.min(cap, v);
        items.push({ f: 'light props', x: fx, z: fz, r: Infinity, tris, draws: 1 });
      }
      const heads = Math.min(SIGNAL_HEADS.capacity, signalHeadPlacements(nav).length);
      if (heads > 0) items.push({ f: 'signals', x: fx, z: fz, r: Infinity, tris: heads * SIGNAL_TRIS, draws: 2 });
      // Crowd: tier targets spread over the despawn disc (140 m); full detail inside CROWD_LOD.near.
      const t = TARGETS[tier.id];
      const nearPeds = Math.round(t.peds * Math.min(1, (CROWD_LOD[tier.id].near / 140) ** 2));
      const nearDraws = nearPeds > 0 ? OUTFITS.length : 0;
      items.push({
        f: 'crowd',
        x: fx,
        z: fz,
        r: Infinity,
        tris: nearPeds * pedNear + (t.peds - nearPeds) * pedFar + t.animals * animalTris,
        draws: OUTFITS.length + nearDraws + ANIMALS.length + 1,
      });
      if (CROWD_LOD[tier.id].castShadowNear && nearPeds > 0)
        items.push({ f: 'crowd', x: fx, z: fz, r: 0, tris: nearPeds * pedNear, draws: nearDraws, caster: true });
      items.push({
        f: 'traffic',
        x: fx,
        z: fz,
        r: Infinity,
        tris: t.cars * carTris + (tier.id === 'low' ? 0 : t.cars * 2),
        draws: TRAFFIC_MIX.length + (tier.id === 'low' ? 0 : 1),
      });
      items.push({ f: 'junctions+lamps+sky', x: fx, z: fz, r: Infinity, tris: 0, draws: 5 });

      // Shadow maps: casters inside each map's reach around the focus (Medium one ±halfExtent map, High cascades).
      const reaches =
        tier.shadowMapSize === 0
          ? []
          : LIGHTING.shadow.cascades[tier.id].length > 0
            ? LIGHTING.shadow.cascades[tier.id]
            : [LIGHTING.shadow.halfExtent];
      let best: Row | null = null;
      for (let h = 0; h < 8; h++) {
        const heading = (h * Math.PI) / 4;
        const features = Object.fromEntries(FEATURES.map((f) => [f, { tris: 0, draws: 0 }])) as Record<Feature, Cost>;
        for (const it of items) {
          if (it.r === 0) continue;
          if (!inView(it, fx, fz, heading)) continue;
          features[it.f].tris += it.tris;
          features[it.f].draws += it.draws;
        }
        for (const reach of reaches)
          for (const it of items) {
            if (!it.caster) continue;
            if (it.r > 0 && Math.hypot(it.x - fx, it.z - fz) - it.r > reach) continue;
            features['shadow pass'].tris += it.tris;
            features['shadow pass'].draws += it.draws;
          }
        const total = FEATURES.reduce(
          (s, f) => ({ tris: s.tris + features[f].tris, draws: s.draws + features[f].draws }),
          { tris: 0, draws: 0 },
        );
        const row: Row = { focus: label, tier: tier.id, heading: h * 45, features, total };
        const score = (c: Cost) => c.draws / BUDGET[tier.id].draws + c.tris / BUDGET[tier.id].tris;
        if (!best || score(total) > score(best.total)) best = row;
      }
      if (best) rows.push(best);
    }
  }
  return rows;
}

const k = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1000)}k`);

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = await frameBudget(process.argv[2]);
  console.log(
    `budgets: ${Object.entries(BUDGET)
      .map(([t, b]) => `${t} ${b.draws} draws / ${k(b.tris)}`)
      .join(', ')}`,
  );
  console.log(
    `${'focus'.padEnd(12)}${'tier'.padEnd(7)}hdg  ${FEATURES.map((f) => f.slice(0, 9).padStart(10)).join('')}   total`,
  );
  for (const r of rows) {
    const b = BUDGET[r.tier];
    const over = `${r.total.draws > b.draws ? ' DRAWS' : ''}${r.total.tris > b.tris ? ' TRIS' : ''}`;
    console.log(
      `${r.focus.padEnd(12)}${r.tier.padEnd(7)}${String(r.heading).padStart(3)}  ${FEATURES.map((f) => `${r.features[f].draws}/${k(r.features[f].tris)}`.padStart(10)).join('')}   ${r.total.draws}/${k(r.total.tris)}${over}`,
    );
  }
}
