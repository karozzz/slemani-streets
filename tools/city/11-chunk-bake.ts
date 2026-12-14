import { mkdir, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { Document, Logger, NodeIO, type Primitive } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { encodeProps, encodeTerrainTile, type PropRecord } from '../../src/engine/streaming/ChunkFormat.ts';
import { encodeNav, type NavData } from '../../src/engine/nav/NavData.ts';
import type { ChunkEntry, WorldManifest } from '../../src/engine/streaming/Manifest.ts';
import { ATTRIBUTION, CHUNK_SIZE, FAR_RADIUS, BUILD_AREA, ORIGIN, OVERTURE_RELEASE, PATHS } from './00-config.ts';
import type { TerrainResult } from './05-terrain.ts';
import type { JunctionChunks, RoadChunks } from './06-roads.ts';
import { LOD_TILE_SIZE, TANK_PALETTE, type BuildingChunks, type TankInstance } from './07-buildings.ts';
import { encodeFacade, FacadeStyleId } from '../../src/content/facades.ts';
import { MeshBuilder } from './lib/mesh.ts';
import { box, cylinder, dome } from './lib/shapes.ts';
import type { PropChunks, PropInstance } from './10-props.ts';

/**
 * Step 11 — write terrain tiles, meshopt-compressed chunk GLBs, props, nav, LOD tiles and the manifest to public/city.
 * Binary files are gzipped (`.binz` / `.glbz`); the runtime inflates them with DecompressionStream.
 */
async function writeGz(path: string, bytes: Uint8Array): Promise<number> {
  const gz = gzipSync(bytes, { level: 9 });
  await writeFile(path, gz);
  return gz.byteLength;
}

function addPrimitive(doc: Document, m: MeshBuilder, name: string): Primitive {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(m.positions)).setBuffer(buffer);
  const nrm = doc.createAccessor().setType('VEC3').setArray(new Float32Array(m.normals)).setBuffer(buffer);
  const rgba = new Float32Array((m.colors.length / 3) * 4);
  for (let i = 0, j = 0; i < m.colors.length; i += 3, j += 4) {
    rgba[j] = m.colors[i] ?? 0;
    rgba[j + 1] = m.colors[i + 1] ?? 0;
    rgba[j + 2] = m.colors[i + 2] ?? 0;
    rgba[j + 3] = m.alphas[j / 4] ?? 1;
  }
  const col = doc.createAccessor().setType('VEC4').setArray(rgba).setBuffer(buffer);
  const idx = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(m.vertexCount > 65535 ? new Uint32Array(m.indices) : new Uint16Array(m.indices))
    .setBuffer(buffer);
  const material = doc.createMaterial(name).setRoughnessFactor(0.9).setMetallicFactor(0);
  const prim = doc.createPrimitive();
  if (m.extraSize === 5) {
    // LOD tiles: _FACADE (vec4) + _CHUNK (local chunk index / 16).
    const facade = new Float32Array((m.extra.length / 5) * 4);
    const chunk = new Float32Array(m.extra.length / 5);
    for (let i = 0, j = 0; i < m.extra.length; i += 5, j++) {
      facade.set([m.extra[i] ?? 0, m.extra[i + 1] ?? 0, m.extra[i + 2] ?? 0, m.extra[i + 3] ?? 0], j * 4);
      chunk[j] = m.extra[i + 4] ?? 0;
    }
    prim.setAttribute('_FACADE', doc.createAccessor().setType('VEC4').setArray(facade).setBuffer(buffer));
    prim.setAttribute('_CHUNK', doc.createAccessor().setType('SCALAR').setArray(chunk).setBuffer(buffer));
  } else if (m.extraSize > 0) {
    const type = m.extraSize === 2 ? 'VEC2' : m.extraSize === 3 ? 'VEC3' : 'VEC4';
    prim.setAttribute(
      name === 'roads' || name === 'junctions' ? '_ROAD' : '_FACADE',
      doc.createAccessor().setType(type).setArray(new Float32Array(m.extra)).setBuffer(buffer),
    );
  }
  return prim
    .setAttribute('POSITION', pos)
    .setAttribute('NORMAL', nrm)
    .setAttribute('COLOR_0', col)
    .setIndices(idx)
    .setMaterial(material);
}

export const COARSE_LOD_DIR = 'lod2';

const TANK_SIDES = 8;

/** Unit water tank (radius 1, height 1, lid) in one colour; instances scale it. */
function unitTank(color: readonly [number, number, number]): MeshBuilder {
  const m = new MeshBuilder(4);
  const prop = encodeFacade(-400, FacadeStyleId.plainProp, 0);
  const lower: number[] = [];
  const upper: number[] = [];
  const lidRing: number[] = [];
  const up: [number, number, number] = [0, 1, 0];
  for (let i = 0; i < TANK_SIDES; i++) {
    const a = (i / TANK_SIDES) * Math.PI * 2;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    lower.push(m.vertex(nx, 0, nz, [nx, 0, nz], color, prop));
    upper.push(m.vertex(nx, 1, nz, [nx, 0, nz], color, prop));
    lidRing.push(m.vertex(nx, 1, nz, up, color, prop));
  }
  const lid = m.vertex(0, 1.1, 0, up, color, prop);
  for (let i = 0; i < TANK_SIDES; i++) {
    const j = (i + 1) % TANK_SIDES;
    const a = ((i + 0.5) / TANK_SIDES) * Math.PI * 2;
    const facing: [number, number, number] = [Math.cos(a), 0, Math.sin(a)];
    m.tri(lower[i] as number, lower[j] as number, upper[j] as number, facing);
    m.tri(lower[i] as number, upper[j] as number, upper[i] as number, facing);
    m.tri(lid, lidRing[i] as number, lidRing[j] as number, up);
  }
  // Typical 1,000–1,500 l rooftop tank: r 0.65 m, h 1.3 m (instances scale uniformly around this).
  for (let k = 0; k < m.positions.length; k += 3) {
    m.positions[k] = (m.positions[k] ?? 0) * 0.65;
    m.positions[k + 1] = (m.positions[k + 1] ?? 0) * 1.3;
    m.positions[k + 2] = (m.positions[k + 2] ?? 0) * 0.65;
  }
  return m;
}

const PROP_FACADE = encodeFacade(-400, FacadeStyleId.plainProp, 0);

/** Street lamp: galvanised pole, arm reaching over the road (−Z), lamp head. */
function unitLamp(): MeshBuilder {
  const m = new MeshBuilder(4);
  const steel: [number, number, number] = [0.62, 0.64, 0.66];
  cylinder(m, 0, 0, 0, 0.14, 0.09, 8.2, 8, steel, PROP_FACADE);
  box(m, 0, 7.9, -0.8, 0.1, 0.1, 1.7, 0, steel, PROP_FACADE);
  box(m, 0, 7.75, -1.55, 0.32, 0.16, 0.6, 0, [0.95, 0.92, 0.8], PROP_FACADE, true);
  cylinder(m, 0, 0, 0, 0.25, 0.25, 0.5, 8, [0.5, 0.5, 0.5], PROP_FACADE);
  return m;
}

const CROWNS: ReadonlyArray<readonly [number, number, number]> = [
  [0.27, 0.42, 0.18],
  [0.34, 0.47, 0.2],
  [0.22, 0.36, 0.17],
];

/** Low-poly broadleaf tree (mulberry/plane-like): trunk + two-lobed crown. */
function unitTree(variant: number): MeshBuilder {
  const m = new MeshBuilder(4);
  const crown = CROWNS[variant % CROWNS.length] ?? CROWNS[0] ?? [0.3, 0.45, 0.2];
  cylinder(m, 0, 0, 0, 0.22, 0.16, 2.8, 6, [0.36, 0.27, 0.19], PROP_FACADE, false);
  const sphere = (t: number): [number, number] => [Math.sin(t * Math.PI), (1 - Math.cos(t * Math.PI)) / 2];
  dome(m, 0, 2.2, 0, 2.4, 3.6, 5, 9, crown, PROP_FACADE, sphere);
  dome(m, 0.9, 3.4, 0.4, 1.5, 2.2, 4, 7, [crown[0] * 1.12, crown[1] * 1.1, crown[2] * 1.05], PROP_FACADE, sphere);
  return m;
}

/** Prop type ids (index) → unit mesh names in props.glb. */
export const PROP_TYPES = ['tank_0', 'tank_1', 'tank_2', 'tank_3', 'lamp', 'tree_0', 'tree_1', 'tree_2'] as const;
const TANK_TYPE = 0;
const LAMP_TYPE = 4;
const TREE_TYPE = 5;

function chunkPropRecords(
  x0: number,
  z0: number,
  tanks: readonly TankInstance[],
  lamps: readonly PropInstance[],
  trees: readonly PropInstance[],
): PropRecord[] {
  const out: PropRecord[] = [];
  for (const t of tanks)
    out.push({ type: TANK_TYPE + t.color, yaw: 0, scale: t.radius / 0.65, x: t.x - x0, y: t.y, z: t.z - z0 });
  for (const l of lamps) out.push({ type: LAMP_TYPE, yaw: l.yaw, scale: 1, x: l.x - x0, y: l.y, z: l.z - z0 });
  for (const t of trees)
    out.push({ type: TREE_TYPE + (t.variant % 3), yaw: t.yaw, scale: t.scale, x: t.x - x0, y: t.y, z: t.z - z0 });
  return out;
}

/** Writes props.glb: one named mesh per prop type, built once and instanced at runtime. */
async function writePropLibrary(io: NodeIO): Promise<{ bytes: number; triangles: number[] }> {
  const doc = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  doc.createBuffer();
  const scene = doc.createScene('props');
  const units: MeshBuilder[] = [
    ...TANK_PALETTE.map((c) => unitTank(c)),
    unitLamp(),
    unitTree(0),
    unitTree(1),
    unitTree(2),
  ];
  const triangles: number[] = [];
  units.forEach((u, i) => {
    const name = PROP_TYPES[i] ?? `prop_${i}`;
    const mesh = doc.createMesh(name).addPrimitive(addPrimitive(doc, u, 'buildings'));
    scene.addChild(doc.createNode(name).setMesh(mesh));
    triangles.push(u.triangleCount);
  });
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeGeneric: 16 }));
  const bytes = await writeGz(`${PATHS.out}/props.glbz`, await io.writeBinary(doc));
  return { bytes, triangles };
}

export function meshWriter(io: NodeIO): MeshWriter {
  return async (file, prims) => {
    const live = prims.filter((p): p is [MeshBuilder, string] => p[0] !== undefined && p[0].triangleCount > 0);
    if (live.length === 0) return null;
    const doc = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
    doc.createBuffer();
    const mesh = doc.createMesh('mesh');
    let triangles = 0;
    for (const [m, name] of live) {
      mesh.addPrimitive(addPrimitive(doc, m, name));
      triangles += m.triangleCount;
    }
    doc.createScene('scene').addChild(doc.createNode('mesh').setMesh(mesh));
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeGeneric: 16 }));
    const bytes = await writeGz(`${PATHS.out}/${file}`, await io.writeBinary(doc));
    return { bytes, triangles };
  };
}

export type MeshWriter = (
  file: string,
  prims: ReadonlyArray<[MeshBuilder | undefined, string]>,
) => Promise<{ bytes: number; triangles: number } | null>;

export async function createIo(): Promise<NodeIO> {
  await MeshoptEncoder.ready;
  return new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
}

/** Writes one GLB per LOD tile into `dir`; returns the keys written and their gzipped bytes. */
export async function writeLodTiles(
  writeMesh: MeshWriter,
  lods: ReadonlyMap<string, MeshBuilder>,
  dir: string,
): Promise<{ tiles: string[]; bytes: number }> {
  const tiles: string[] = [];
  let bytes = 0;
  for (const [key, m] of lods) {
    const written = await writeMesh(`${dir}/${key}.glbz`, [[m, 'buildings_lod']]);
    if (written) {
      tiles.push(key);
      bytes += written.bytes;
    }
  }
  return { tiles, bytes };
}

export async function bake(
  terrain: TerrainResult,
  roads: RoadChunks,
  buildings: BuildingChunks,
  props: PropChunks,
  nav: ReadonlyMap<string, NavData>,
  log: (m: string) => void,
  junctions?: JunctionChunks,
): Promise<WorldManifest> {
  await rm(PATHS.out, { recursive: true, force: true });
  for (const dir of ['terrain', 'chunks', 'props', 'nav', 'lod', COARSE_LOD_DIR])
    await mkdir(`${PATHS.out}/${dir}`, { recursive: true });
  const io = await createIo();

  const library = await writePropLibrary(io);
  const propTriangles = library.triangles;
  const entries: ChunkEntry[] = [];
  let totalBytes = library.bytes;
  const writeMesh = meshWriter(io);

  for (const { cx, cz } of terrain.chunks) {
    const key = `${cx}_${cz}`;
    const tile = terrain.tiles.get(key);
    if (!tile) continue;
    let bytes = await writeGz(`${PATHS.out}/terrain/${key}.binz`, encodeTerrainTile(tile));
    let triangles = (tile.n - 1) * (tile.n - 1) * 2;
    const meshFile = `chunks/${key}.glbz`;
    const written = await writeMesh(meshFile, [
      [buildings.meshes.get(key), 'buildings'],
      [roads.meshes.get(key), 'roads'],
      [roads.sidewalks.get(key), 'sidewalks'],
      [junctions?.surfaces.get(key), 'junctions'],
      [junctions?.marks.get(key), 'junction_marks'],
    ]);
    if (written) {
      bytes += written.bytes;
      triangles += written.triangles;
    }
    const records = chunkPropRecords(
      cx * CHUNK_SIZE,
      cz * CHUNK_SIZE,
      buildings.tanks.get(key) ?? [],
      props.lamps.get(key) ?? [],
      props.trees.get(key) ?? [],
    );
    let propsFile: string | null = null;
    if (records.length > 0) {
      propsFile = `props/${key}.binz`;
      bytes += await writeGz(`${PATHS.out}/${propsFile}`, encodeProps(records));
      triangles += records.reduce((t, r) => t + (propTriangles[r.type] ?? 0), 0);
    }
    const navData = nav.get(key);
    let navFile: string | null = null;
    if (navData && (navData.edges.length > 0 || navData.walks.length > 0)) {
      navFile = `nav/${key}.binz`;
      bytes += await writeGz(`${PATHS.out}/${navFile}`, encodeNav(navData));
    }
    totalBytes += bytes;
    entries.push({
      cx,
      cz,
      terrain: `terrain/${key}.binz`,
      mesh: written ? meshFile : null,
      props: propsFile,
      nav: navFile,
      buildings: buildings.counts.get(key) ?? 0,
      roads: roads.counts.get(key) ?? 0,
      triangles,
      bytes,
    });
  }

  const { tiles: lodTiles, bytes: lodBytes } = await writeLodTiles(writeMesh, buildings.lods, 'lod');
  const coarse = await writeLodTiles(writeMesh, buildings.coarse, COARSE_LOD_DIR);
  totalBytes += lodBytes + coarse.bytes;

  totalBytes += await writeGz(`${PATHS.out}/terrain/far.binz`, encodeTerrainTile(terrain.far));

  const manifest: WorldManifest = {
    version: 2,
    name: 'Sulaymaniyah (Slemani)',
    generatedAt: new Date().toISOString(),
    origin: { lat: ORIGIN.lat, lon: ORIGIN.lon, elevation: Math.round(terrain.ground.originElevation * 10) / 10 },
    bbox: BUILD_AREA,
    chunkSize: CHUNK_SIZE,
    terrainCell: terrain.tiles.values().next().value?.cell ?? 4,
    bounds: terrain.bounds,
    far: { file: 'terrain/far.binz', radius: FAR_RADIUS, cell: terrain.far.cell },
    chunks: entries,
    lod: { tileSize: LOD_TILE_SIZE, tiles: lodTiles, coarse: { dir: COARSE_LOD_DIR, tiles: coarse.tiles } },
    propLibrary: 'props.glbz',
    propTypes: [...PROP_TYPES],
    sources: [
      {
        name: 'Overture Maps (transportation, buildings, base, places)',
        version: OVERTURE_RELEASE,
        license: 'ODbL-1.0 / CDLA-Permissive-2.0',
      },
      { name: 'Copernicus DEM GLO-30', version: 'N35_E045', license: 'Copernicus DEM licence' },
    ],
    attribution: [...ATTRIBUTION],
  };
  await writeFile(`${PATHS.out}/manifest.json`, JSON.stringify(manifest));
  log(
    `11 bake: ${entries.length} chunks + ${lodTiles.length} LOD tiles (${(lodBytes / 1e6).toFixed(1)} MB), ${(totalBytes / 1e6).toFixed(2)} MB total (gzipped)`,
  );
  return manifest;
}
