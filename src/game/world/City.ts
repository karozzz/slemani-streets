import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  type Material,
  type MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu';
import { WATER } from '../../content/water';
import { attribute, float, mix, select, step } from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { STREAMING } from '../../content/streaming';
import { encodeFacade, FacadeStyleId } from '../../content/facades';
import { SURFACE_TEXTURES } from '../../content/surfaceTextures';
import { GRASS_FIELD, TERRAIN_LOOK } from '../../content/terrain';
import { makeProjection, type Projection } from '../../engine/geo/projection';
import type { TierId } from '../../engine/render/QualityTiers';
import {
  buildTerrainGeometry,
  shadeTerrain,
  type TerrainShader,
  tileClassAt,
  tileHeightAt,
  type TerrainShade,
} from '../../engine/render/TerrainMesh';
import { ChunkManager } from '../../engine/streaming/ChunkManager';
import { decoderPoolSize } from '../../engine/streaming/ChunkDecoder';
import { LodManager } from '../../engine/streaming/LodManager';
import { fetchBinary } from '../../engine/streaming/fetchBinary';
import { clearWalks } from '../../engine/nav/clearWalks';
import { trimWalks } from '../../engine/nav/trimWalks';
import { dodgeProps } from '../../engine/nav/dodgeProps';
import type { NavData } from '../../engine/nav/NavData';
import type { TriIndex } from '../../engine/nav/triIndex';
import { inBars, PROP_CLEARANCE_M, roofIndex, splitProps } from './walkSolids';
import { pedestrianNav } from '../../engine/nav/pedestrianNav';
import { NavWorld } from '../../engine/nav/NavWorld';
import { decodeTerrainTile, type TerrainTile } from '../../engine/streaming/ChunkFormat';
import { decodeMap, MapClass, type CityMap } from '../../engine/streaming/MapFormat';
import { WorldManifestSchema, type WorldManifest } from '../../engine/streaming/Manifest';
import type { Physics } from '../../engine/physics/Physics';
import { PROP_COLLIDERS } from '../../content/propColliders';
import { poleColliders, type PoleKind } from '../systems/DressingColliders';
import type { ColliderBox } from './dressingPlacement';
import { createFacadeMaterial, setFacadeDetail } from './FacadeMaterial';
import { GrassField, TuftKind, TuftSample, type TuftGround } from './GrassField';
import { dilate, rasterizeTriangles } from './grassScatter';
import { LandmarkOverrides } from './LandmarkOverrides';
import { treeGeometry, treeMesh } from './treeModels';
import { LANDMARK_TIERS } from '../../content/landmarkModels';
import { TREE_CONTEXT, TREE_LOD, TREE_SPECIES } from '../../content/trees';
import type { PropTree } from '../../engine/streaming/treeSpecies';
import { applySurface, surfaceNodes, type SurfaceTextures } from './SurfaceDetail';
import { groundField } from './GroundField';
import { createJunctionMarkMaterial } from './JunctionMaterial';
import { MosqueFinials } from './MosqueFinials';
import { applySidewalkDetail, createRoadMaterial, createSidewalkMaterial } from './RoadMaterial';
import { applyTerrainDetail, createTerrainMaterial } from './TerrainMaterial';
import { accumulateShade, countClasses, linearLook, shadeGround, valueNoise2, type GroundSample } from './terrainTint';
import { assetUrl } from '../../engine/streaming/assetUrl';
import { BLENDER_PART_URL } from '../../content/blenderParts';

const LOOK = linearLook(TERRAIN_LOOK);
/** Chunk meshes that keep grass tufts off (roads, sidewalks, building footprints). */
const KEEP_OUT = new Set(['roads', 'sidewalks', 'buildings']);
/** Waits this long after boot before fetching the city map for the far terrain (the minimap fetches it first). */
const FAR_COVER_DELAY_MS = 3000;
/** Far-terrain recolour: main-thread milliseconds per slice, and grid rows shaded per step within a slice. */
const FAR_COVER_SLICE_MS = 4;
const FAR_COVER_ROWS = 8;

/** Numeric chunk key (no string building in per-tuft lookups). */
function cellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

interface LiveTile {
  readonly key: string;
  readonly tile: TerrainTile;
  readonly x0: number;
  readonly z0: number;
  mask: Uint8Array | null;
}

/** Copy of a (possibly int16-quantised) geometry with float attributes, so transforms can be baked in. */
/** Facade attribute of every prop vertex (plain prop style), as the baked units carry it. */
const PROP_FACADE = encodeFacade(-400, FacadeStyleId.plainProp, 0);

/** One Blender prop unit as a library geometry: position, normal, colour and the plain-prop `_facade`. */
async function loadBlenderProp(loader: GLTFLoader, name: string): Promise<BufferGeometry> {
  const url = assetUrl(BLENDER_PART_URL.prop(name));
  const gltf = await loader.parseAsync(await fetchBinary(url), '');
  const model = gltf.scene.getObjectByName('model');
  if (!(model instanceof Mesh)) throw new Error(`${url}: no model mesh`);
  gltf.scene.updateMatrixWorld(true);
  const g = dequantize(model.geometry).applyMatrix4(model.matrixWorld);
  g.deleteAttribute('_surface');
  const n = g.getAttribute('position').count;
  const facade = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) facade.set(PROP_FACADE, i * 4);
  g.setAttribute('_facade', new BufferAttribute(facade, 4));
  return g;
}

function dequantize(src: BufferGeometry): BufferGeometry {
  const g = src.clone();
  for (const name of Object.keys(g.attributes)) {
    const attr = g.getAttribute(name);
    const out = new Float32Array(attr.count * attr.itemSize);
    for (let i = 0; i < attr.count; i++) {
      for (let c = 0; c < attr.itemSize; c++) out[i * attr.itemSize + c] = attr.getComponent(i, c);
    }
    g.setAttribute(name, new BufferAttribute(out, attr.itemSize));
  }
  return g;
}

/** Optional chunk lifecycle hooks (building colliders, props). */
export interface CityHooks {
  /** `poles`: colliders for the chunk's lamp posts and tree trunks. */
  readonly onChunkReady?: (key: string, group: Group, poles: readonly ColliderBox[]) => void;
  readonly onChunkRemoved?: (key: string) => void;
}

/** The far mesh is pushed under the streamed ground up to this far outside the playable bounds (m). */
const FAR_SINK_REACH_M = 400;
/** Metres between the points tested along a crowd walk against building footprints and landmark solids. */
const WALK_CUT_STEP = 2;
const BAR_CUT_STEP = 0.4;
/** Metres past a chunk's edge that a prop still counts for its walks (clearance plus a thick wall). */
const PROP_REACH_M = 2;

function nearChunk(b: ColliderBox, cx: number, cz: number, size: number): boolean {
  const r = Math.max(b.halfLen, b.halfWid) + PROP_REACH_M;
  return b.x > cx * size - r && b.x < (cx + 1) * size + r && b.z > cz * size - r && b.z < (cz + 1) * size + r;
}

/**
 * Far-mesh vertex height near the playable slice, so near chunks always win the depth test. Inside the bounds it sinks
 * from the lowest neighbouring sample, not its own: one 125 m cell's straight line down a steep tell (the Citadel
 * mound) runs over 10 m above the street at its foot, and drew the hill's sand over the ring road. The sink fades out
 * over `FAR_SINK_REACH_M` past the bounds, where the far mesh is the only ground.
 */
export function farSinkHeight(h: number, lowestNeighbour: number, distanceOutside: number): number {
  const t = Math.min(1, distanceOutside / FAR_SINK_REACH_M);
  const base = lowestNeighbour + (h - lowestNeighbour) * t;
  return t >= 1 ? h : base - 8 * (1 - t) - 2;
}

export class City {
  readonly root = new Group();
  readonly chunks: ChunkManager;
  readonly lod: LodManager;
  readonly nav = new NavWorld();
  readonly projection: Projection;
  readonly landmarks: LandmarkOverrides;
  readonly finials: MosqueFinials;
  /** Shared road asphalt and junction paint materials (the runtime junction overlay draws with them). */
  readonly roadMaterial: MeshStandardNodeMaterial;
  private readonly sidewalkMaterial: MeshStandardNodeMaterial;
  readonly junctionMarkMaterial: MeshStandardNodeMaterial;
  private readonly materials: Material[] = [];
  private readonly farTile: TerrainTile;
  private readonly farMesh: Mesh;
  private readonly terrainMaterial: MeshStandardNodeMaterial;
  private terrainHigh = true;
  /** Buildings and streamed props (trees included; the median trees of the street dressing share it for the sway). */
  readonly buildingMaterial: MeshStandardNodeMaterial;
  private readonly grass: GrassField;
  /** Streamed terrain tiles by numeric chunk key (heights, classes, lazily built grass keep-out masks). */
  private readonly tiles = new Map<number, LiveTile>();
  private readonly chunkKeys = new Set<number>();
  /** Each loaded chunk's nav before the crowd cut (lane edges and walks as pedestrian areas left them) and its roofs. */
  private readonly walkBases = new Map<string, { nav: NavData; roofs: TriIndex; crowd: NavData; cut: NavData }>();
  /** Street-prop colliders per chunk: the baked lamps and trunks, then what the dressing planner adds. */
  private readonly propBoxes = new Map<string, { baked: readonly ColliderBox[]; planned: readonly ColliderBox[] }>();
  private readonly maskSize: number;
  /** Keep-out masks built this frame (capped at one so a teleport never stalls a frame). */
  private masksThisFrame = 0;
  /** The road material's own nodes, restored where the tier has no surface textures (ADR-044). */
  private readonly roadNodes: Pick<MeshStandardNodeMaterial, 'colorNode' | 'roughnessNode' | 'normalNode'>;
  private surfaceTextures: SurfaceTextures | null = null;
  private tierId: TierId = 'high';
  private readonly shadeTmp: TerrainShade = { r: 0, g: 0, b: 0, weeds: 1, veg: 0, paved: 0, farm: 0, water: 0 };

  /**
   * Crowd walks with every stretch cut that a landmark clearing, a baked building's footprint or a landmark collider
   * solid covers: walkers never face a wall. Lane edges stay.
   */
  private cutCrowd(key: string, nav: NavData): NavData {
    const cleared = clearWalks(nav, this.landmarks.crowdClearings);
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    // A walk along a chunk edge can lie against a building of the next chunk: use the roofs already loaded around it.
    const roofs: TriIndex[] = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const r = this.walkBases.get(`${cx + dx}_${cz + dz}`)?.roofs;
        if (r) roofs.push(r);
      }
    const size = this.manifest.chunkSize;
    const solid = this.landmarks.solidsIn(cx * size, cz * size, (cx + 1) * size, (cz + 1) * size);
    return trimWalks(
      cleared,
      (x, y, z) => roofs.some((r) => r.covers(x, z)) || (solid?.(x, y, z) ?? false),
      WALK_CUT_STEP,
    );
  }

  /** Props within `PROP_REACH_M` of the chunk (own and neighbours'): a fence on a chunk border also blocks the next chunk's walks. */
  private propsNear(key: string): ColliderBox[] {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    const size = this.manifest.chunkSize;
    const out: ColliderBox[] = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const props = this.propBoxes.get(`${cx + dx}_${cz + dz}`);
        if (!props) continue;
        for (const list of [props.baked, props.planned])
          for (const b of list) if (nearChunk(b, cx, cz, size)) out.push(b);
      }
    return out;
  }

  /** Walks bent round the chunk's posts (lamps, trunks, bollards) and cut out of its fences, railings and walls. */
  private withProps(key: string, crowd: NavData): NavData {
    const { posts, bars } = splitProps(this.propsNear(key));
    const bent = dodgeProps(crowd, posts, PROP_CLEARANCE_M);
    // A fence is 0.1 m thick: sampling every 2 m would step over most crossings.
    return bars.length === 0 ? bent : trimWalks(bent, (x, y, z) => inBars(bars, x, y, z), BAR_CUT_STEP);
  }

  /** Re-cuts the walks of `key` and the loaded neighbours that `boxes` (props just registered for `key`) reach. */
  private refreshProps(key: string, boxes: readonly ColliderBox[]): void {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    const size = this.manifest.chunkSize;
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const other = `${cx + dx}_${cz + dz}`;
        const base = this.walkBases.get(other);
        if (!base || (other !== key && !boxes.some((b) => nearChunk(b, cx + dx, cz + dz, size)))) continue;
        const cut = this.withProps(other, base.crowd);
        if (cut === base.cut) continue;
        base.cut = cut;
        this.nav.replaceWalks(other, cut);
      }
  }

  /** The street dressing's planned colliders for a chunk arrived (after its nav): cut the walks round them. */
  setPlannedProps(key: string, boxes: readonly ColliderBox[]): void {
    const props = this.propBoxes.get(key);
    if (!props) return;
    props.planned = boxes;
    this.refreshProps(key, boxes);
  }

  /** A chunk's roofs also bound the walks of its loaded neighbours that came in before it. */
  private cutNeighbours(key: string, roofs: TriIndex): void {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const other = `${cx + dx}_${cz + dz}`;
        const n = this.walkBases.get(other);
        if (!n || other === key) continue;
        const crowd = trimWalks(n.crowd, (x, _y, z) => roofs.covers(x, z), WALK_CUT_STEP);
        if (crowd === n.crowd) continue;
        n.crowd = crowd;
        n.cut = this.withProps(other, crowd);
        this.nav.replaceWalks(other, n.cut);
      }
  }

  private constructor(
    readonly manifest: WorldManifest,
    private readonly baseUrl: string,
    private readonly physics: Physics,
    far: ArrayBuffer,
    hooks: CityHooks,
    propGeometries: ReadonlyArray<BufferGeometry | null>,
  ) {
    this.root.name = 'city';
    this.projection = makeProjection(manifest.origin);
    this.landmarks = new LandmarkOverrides(physics, manifest.chunkSize, manifest.lod.tileSize);
    const pedestrianAreas = this.landmarks.pedestrianAreas;
    this.root.add(this.landmarks.root);
    // A hand-made collider arrives after its chunks' nav: cut those chunks' walks again against it.
    this.landmarks.colliderChanged = (chunks) => {
      for (const key of chunks) {
        const base = this.walkBases.get(key);
        if (!base) continue;
        base.crowd = this.cutCrowd(key, base.nav);
        base.cut = this.withProps(key, base.crowd);
        this.nav.replaceWalks(key, base.cut);
      }
    };
    this.finials = new MosqueFinials();
    this.root.add(this.finials.root);
    for (const c of manifest.chunks) this.chunkKeys.add(cellKey(c.cx, c.cz));
    this.maskSize = Math.ceil(manifest.chunkSize / GRASS_FIELD.maskCell);
    const farTile = decodeTerrainTile(far);
    this.farTile = farTile;
    this.terrainMaterial = createTerrainMaterial(TERRAIN_LOOK, true);
    this.materials.push(this.terrainMaterial);
    const buildings = createFacadeMaterial();
    this.buildingMaterial = buildings;
    this.materials.push(buildings);
    const roads = createRoadMaterial();
    const sidewalks = createSidewalkMaterial();
    this.sidewalkMaterial = sidewalks;
    const junctionMarks = createJunctionMarkMaterial();
    this.roadMaterial = roads;
    this.roadNodes = { colorNode: roads.colorNode, roughnessNode: roads.roughnessNode, normalNode: roads.normalNode };
    this.junctionMarkMaterial = junctionMarks;
    this.materials.push(roads, sidewalks, junctionMarks);
    const types = manifest.propTypes;
    // Species trees are appended after the manifest's types (City.load); roof tanks stand on solid buildings.
    const kindOf = (t: number): PoleKind =>
      types[t] === 'lamp' ? 'lamp' : t >= types.length || types[t]?.startsWith('tree_') ? 'tree' : null;
    this.chunks = new ChunkManager({
      baseUrl,
      manifest,
      root: this.root,
      shade: this.shadeVertex,
      terrainMaterial: this.terrainMaterial,
      materials: { buildings, roads, sidewalks, junctions: roads, junction_marks: junctionMarks },
      propLibrary: { geometries: propGeometries, material: buildings },
      propClearings: this.landmarks.propClearings,
      treeFarFrom: TREE_LOD.farFrom.high,
      treeCells: TREE_LOD.cells,
      retry: STREAMING.retry,
      fetchTimeoutMs: STREAMING.fetchTimeoutMs,
      fallbackAfter: STREAMING.fallbackAfter,
      maxConcurrent: STREAMING.maxConcurrent,
      decoderWorkers: decoderPoolSize(navigator.hardwareConcurrency || 4, STREAMING.decodeWorkers),
      attachPerFrame: STREAMING.attachPerFrame,
      prefetch: STREAMING.prefetch,
      fallbackTile: (cx, cz) => this.greyboxTile(cx, cz),
      onTerrainLoaded: (key, tile, x0, z0) => {
        physics.addTerrain(key, tile, x0, z0);
        const s = manifest.chunkSize;
        const cell = cellKey(Math.round(x0 / s), Math.round(z0 / s));
        // A tile that is still registered is being replaced without an unload in between: its tufts are stale.
        if (this.tiles.has(cell)) this.grass.invalidate(x0, z0, s);
        this.tiles.set(cell, { key, tile, x0, z0, mask: null });
      },
      onTerrainUnloaded: (key) => {
        physics.removeTerrain(key);
        const [cx, cz] = key.split('_').map(Number);
        const s = manifest.chunkSize;
        // Also covers a greybox fallback replaced by its real chunk (the chunk manager unloads the old one first):
        // tufts scattered on the old ground are dropped and re-scattered from whatever is loaded next.
        this.grass.invalidate((cx ?? 0) * s, (cz ?? 0) * s, s);
        this.tiles.delete(cellKey(cx ?? 0, cz ?? 0));
      },
      onChunkReady: (key, group, nav, poles) => {
        const bakedProps = poleColliders(poles, kindOf, PROP_COLLIDERS);
        this.landmarks.chunkReady(key, group);
        this.finials.chunkReady(key, group);
        if (nav) {
          const base = pedestrianNav(nav, pedestrianAreas, manifest.chunkSize);
          const roofs = roofIndex(group);
          const entry = { nav: base, roofs, crowd: base, cut: base };
          this.walkBases.set(key, entry);
          this.propBoxes.set(key, { baked: bakedProps, planned: [] });
          entry.crowd = this.cutCrowd(key, base);
          entry.cut = this.withProps(key, entry.crowd);
          this.nav.add(key, entry.cut);
          this.cutNeighbours(key, roofs);
          this.refreshProps(key, bakedProps);
        }
        hooks.onChunkReady?.(key, group, bakedProps);
      },
      onChunkRemoved: (key) => {
        this.landmarks.chunkRemoved(key);
        this.finials.chunkRemoved(key);
        this.nav.remove(key);
        this.walkBases.delete(key);
        this.propBoxes.delete(key);
        hooks.onChunkRemoved?.(key);
      },
    });
    const lodMaterial = createFacadeMaterial({ lod: true });
    this.materials.push(lodMaterial);
    this.lod = new LodManager({
      baseUrl,
      tileSize: manifest.lod.tileSize,
      chunkSize: manifest.chunkSize,
      tiles: manifest.lod.tiles,
      ...(manifest.lod.coarse ? { coarse: manifest.lod.coarse } : {}),
      root: this.root,
      material: lodMaterial,
      isChunkLoaded: (key) => this.chunks.isLoaded(key) && !this.chunks.isFallback(key),
      retry: STREAMING.retry,
      fetchTimeoutMs: STREAMING.fetchTimeoutMs,
      onTileLoaded: (key, object) => this.landmarks.tileLoaded(key, object),
    });

    const r = manifest.far.radius;
    const b = manifest.bounds;
    const cell = manifest.far.cell;
    const sink = (x: number, z: number, h: number): number => {
      const dx = Math.max(b.minX - x, 0, x - b.maxX);
      const dz = Math.max(b.minZ - z, 0, z - b.maxZ);
      const d = Math.hypot(dx, dz);
      if (d >= FAR_SINK_REACH_M) return h;
      let lowest = h;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) lowest = Math.min(lowest, this.coarseHeight(x + i * cell, z + j * cell));
      }
      return farSinkHeight(h, lowest, d);
    };
    this.farMesh = new Mesh(buildTerrainGeometry(farTile, -r, -r, this.shadeVertex, sink), this.terrainMaterial);
    this.farMesh.name = 'far_terrain';
    this.farMesh.matrixAutoUpdate = false;
    this.farMesh.updateMatrix();
    this.root.add(this.farMesh);

    this.grass = new GrassField(GRASS_FIELD, TERRAIN_LOOK, GRASS_FIELD.tiers.high, this.tuftGround);
    this.root.add(this.grass.mesh);
    this.farCoverPending = true;
  }

  /** Coarse inputs for the ground look at (x, z): slope and curvature over one far-terrain cell. */
  private sample(x: number, z: number, h: number, cls: number, inCity: boolean): GroundSample {
    const d = this.manifest.far.cell;
    const c = this.coarseHeight(x, z);
    const e = this.coarseHeight(x + d, z);
    const w = this.coarseHeight(x - d, z);
    const n = this.coarseHeight(x, z - d);
    const s = this.coarseHeight(x, z + d);
    return {
      cls,
      h,
      slope: Math.hypot(e - w, s - n) / (2 * d),
      curvature: (e + w + n + s - 4 * c) / (d * d),
      patch: valueNoise2(x / TERRAIN_LOOK.rules.patchSize, z / TERRAIN_LOOK.rules.patchSize),
      inCity,
    };
  }

  private inBounds(x: number, z: number): boolean {
    const b = this.manifest.bounds;
    return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
  }

  /** Terrain vertex shader callback (chunks and far terrain). */
  private readonly shadeVertex = (x: number, z: number, h: number, cls: number, out: TerrainShade): void => {
    const s = this.sample(x, z, h, cls, this.inBounds(x, z));
    if (!this.landmarks.tintGround(x, z, s.patch, out)) shadeGround(LOOK, s, out);
  };

  /** Recolours the far terrain over the city from the map's 8 m land-cover raster (parks and fields stay green). */
  private async loadFarCover(): Promise<void> {
    let map: CityMap;
    try {
      map = decodeMap(
        await fetchBinary(`${this.baseUrl}/${this.manifest.map ?? 'map.binz'}`, STREAMING.fetchTimeoutMs),
      );
    } catch (err) {
      console.warn('far terrain cover unavailable', err);
      return;
    }
    const counts = new Uint32Array(16);
    const acc: TerrainShade = { r: 0, g: 0, b: 0, weeds: 0, veg: 0, paved: 0, farm: 0, water: 0 };
    const half = this.manifest.far.cell / 2 / map.cell;
    const maxX = map.minX + map.width * map.cell;
    const maxZ = map.minZ + map.height * map.cell;
    const r = this.manifest.far.radius;
    const shade: TerrainShader = (x, z, h, _cls, out) => {
      const c = (x - map.minX) / map.cell;
      const row = (z - map.minZ) / map.cell;
      const total = countClasses(
        map.raster,
        map.width,
        map.height,
        Math.floor(c - half),
        Math.floor(row - half),
        Math.ceil(c + half),
        Math.ceil(row + half),
        counts,
      );
      acc.r = acc.g = acc.b = acc.weeds = acc.veg = acc.paved = acc.farm = acc.water = 0;
      if (total === 0) {
        this.shadeVertex(x, z, h, 0, out);
        return;
      }
      const at = this.sample(x, z, h, 0, true);
      for (let k = 0; k < 16; k++) {
        const n = counts[k] ?? 0;
        if (n === 0) continue;
        const cls = k >= MapClass.building ? 0 : k;
        shadeGround(LOOK, { ...at, cls, inCity: k !== MapClass.outside }, this.shadeTmp);
        accumulateShade(acc, this.shadeTmp, n / total);
      }
      Object.assign(out, acc);
      this.landmarks.tintGround(x, z, at.patch, out);
    };
    const inMap = (x: number, z: number): boolean => x >= map.minX && z >= map.minZ && x < maxX && z < maxZ;
    // A few rows per slice, yielding between slices: the whole far grid in one go was a ~100 ms long task.
    const n = this.farTile.n;
    for (let j = 0; j < n;) {
      const t0 = performance.now();
      while (j < n && performance.now() - t0 < FAR_COVER_SLICE_MS) {
        const to = Math.min(n, j + FAR_COVER_ROWS);
        shadeTerrain(this.farMesh.geometry, this.farTile, -r, -r, shade, inMap, { from: j, to });
        j = to;
      }
      if (j < n) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  /** Grass tuft ground lookup: height, colour and kind at (x, z), or why there is none. */
  private readonly tuftGround = (x: number, z: number, rand: number, out: TuftGround): TuftSample => {
    const s = this.manifest.chunkSize;
    const key = cellKey(Math.floor(x / s), Math.floor(z / s));
    const live = this.tiles.get(key);
    if (!live) return this.chunkKeys.has(key) ? TuftSample.pending : TuftSample.none;
    const cls = tileClassAt(live.tile, live.x0, live.z0, x, z);
    let kind: TuftKind;
    if (cls === 1 || cls === 4) kind = TuftKind.veg;
    else if (cls === 6) kind = TuftKind.field;
    else if (cls === 0 || cls === 5) kind = TuftKind.weed;
    else return TuftSample.none;
    if (!live.mask) {
      if (this.masksThisFrame > 0) return TuftSample.pending;
      this.masksThisFrame++;
      live.mask = this.keepOutMask(live);
    }
    const m = GRASS_FIELD.maskCell;
    const mi = Math.min(this.maskSize - 1, Math.floor((x - live.x0) / m));
    const mj = Math.min(this.maskSize - 1, Math.floor((z - live.z0) / m));
    if (live.mask[mj * this.maskSize + mi]) return TuftSample.none;
    if (this.landmarks.isCleared(x, z)) return TuftSample.none;
    const h = tileHeightAt(live.tile, live.x0, live.z0, x, z);
    if (Number.isNaN(h)) return TuftSample.none;
    const shade = this.shadeTmp;
    shadeGround(LOOK, this.sample(x, z, h, cls, true), shade);
    if (kind === TuftKind.weed) {
      // Mountainside grass counts as vegetation; urban earth only gets the occasional weed tuft.
      if (shade.veg > 0.5) kind = TuftKind.veg;
      else if (rand >= GRASS_FIELD.weedChance) return TuftSample.none;
    }
    out.h = h;
    out.r = shade.r;
    out.g = shade.g;
    out.b = shade.b;
    out.kind = kind;
    return TuftSample.place;
  };

  /** Rasterises the chunk's roads, sidewalks and building footprints (grown by one cell) into a keep-out mask. */
  private keepOutMask(live: LiveTile): Uint8Array {
    const size = this.maskSize;
    const mask = new Uint8Array(size * size);
    const group = this.chunks.group(live.key);
    group?.traverse((o) => {
      if (!(o instanceof Mesh) || !KEEP_OUT.has(o.name)) return;
      const geometry = o.geometry as BufferGeometry;
      const pos = geometry.getAttribute('position');
      if (!pos) return;
      const index = geometry.getIndex();
      const e = o.matrixWorld.elements;
      const xz = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i);
        const py = pos.getY(i);
        const pz = pos.getZ(i);
        xz[i * 2] = (e[0] ?? 1) * px + (e[4] ?? 0) * py + (e[8] ?? 0) * pz + (e[12] ?? 0);
        xz[i * 2 + 1] = (e[2] ?? 0) * px + (e[6] ?? 0) * py + (e[10] ?? 1) * pz + (e[14] ?? 0);
      }
      const idx = index ? index.array : Uint32Array.from({ length: pos.count }, (_, i) => i);
      rasterizeTriangles(xz, idx, live.x0, live.z0, size, GRASS_FIELD.maskCell, mask);
    });
    return dilate(mask, size);
  }

  /** PBR texture arrays for the landmarks, roads, facades and bare ground (ADR-044), once loaded. */
  useSurfaceTextures(textures: SurfaceTextures): void {
    this.surfaceTextures = textures;
    this.landmarks.useSurfaces(textures);
    this.applySurfaceLevel();
  }

  private applySurfaceLevel(): void {
    const level = SURFACE_TEXTURES.tiers[this.tierId];
    this.landmarks.setSurfaceLevel(level);
    const roads = this.roadMaterial;
    Object.assign(roads, this.roadNodes);
    if (level && this.surfaceTextures) {
      // Park footpaths (negative width code) keep their procedural pavers; the asphalt is projected from above.
      const paving = attribute('_road', 'vec4').z.lessThanEqual(0);
      const layer = select(paving, float(-1), float(SURFACE_TEXTURES.roadLayer));
      const base = { color: roads.colorNode as Node<'vec3'>, roughness: roads.roughnessNode as Node<'float'> };
      applySurface(roads, base, surfaceNodes(this.surfaceTextures, layer, level, base.roughness, { onlyAxis: 1 }));
      // The footpaths keep their paver joints' bump (applySurface set the geometry normal there). A mix, not a
      // select: the bump takes screen derivatives, undefined inside the branch a select compiles to.
      roads.normalNode = mix(
        roads.normalNode as Node<'vec3'>,
        this.roadNodes.normalNode as Node<'vec3'>,
        step(attribute('_road', 'vec4').z, 0),
      );
    }
    roads.needsUpdate = true;
    const surface = level && this.surfaceTextures ? { textures: this.surfaceTextures, level } : null;
    applyTerrainDetail(this.terrainMaterial, TERRAIN_LOOK, this.terrainHigh, surface);
    applySidewalkDetail(this.sidewalkMaterial, surface);
    setFacadeDetail(this.buildingMaterial, this.terrainHigh, surface);
  }

  /** Terrain shader detail and grass density for a quality tier. */
  setTier(id: TierId): void {
    const high = id !== 'low';
    const highChanged = high !== this.terrainHigh;
    if (highChanged) this.terrainHigh = high;
    if (id !== this.tierId || highChanged) {
      this.tierId = id;
      this.applySurfaceLevel();
    }
    this.grass.setTier(GRASS_FIELD.tiers[id]);
    this.chunks.treeShadowFrom = TREE_LOD.shadowFrom[id];
    this.chunks.treeFarFrom = TREE_LOD.farFrom[id];
    this.landmarks.setTier(LANDMARK_TIERS[id]);
    this.landmarks.setWaterTier(WATER.tiers[id]);
  }

  static async load(baseUrl: string, physics: Physics | Promise<Physics>, hooks: CityHooks = {}): Promise<City> {
    // Decode meshopt buffers in workers so streaming chunks never stalls the main thread.
    const startDecoderWorkers = MeshoptDecoder.useWorkers.bind(MeshoptDecoder);
    startDecoderWorkers(Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2))));
    const res = await fetch(`${baseUrl}/manifest.json`);
    if (!res.ok) throw new Error(`manifest: HTTP ${res.status}`);
    const manifest = WorldManifestSchema.parse(await res.json());
    const [far, libData] = await Promise.all([
      fetchBinary(`${baseUrl}/${manifest.far.file}`),
      fetchBinary(`${baseUrl}/${manifest.propLibrary}`),
    ]);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const lib = await loader.parseAsync(libData, '');
    const byName = new Map<string, BufferGeometry>();
    lib.scene.traverse((o) => {
      if (o instanceof Mesh) {
        // Bake the node transform (meshopt dequantisation) into the shared geometry.
        o.updateMatrixWorld(true);
        byName.set(o.name, dequantize(o.geometry).applyMatrix4(o.matrixWorld));
      }
    });
    // Blender-built units (tools/landmarks/build_props.py → /models/prop_<name>.glbz) replace the baked ones; a
    // unit that can't be loaded keeps the baked mesh.
    const blender = await Promise.all(
      manifest.propTypes.map((n) =>
        loadBlenderProp(loader, n).catch((err: unknown) => {
          console.error(`prop ${n}: keeping the baked unit`, err);
          return null;
        }),
      ),
    );
    const propGeometries = manifest.propTypes.map((n, i) => {
      const g = blender[i] ?? byName.get(n) ?? null;
      // Baked trees carry no species; the chunk decoder re-types them from the nearest road (content/trees.ts).
      if (g && n.startsWith('tree_')) {
        const generic: PropTree = { kind: 'generic', ...TREE_CONTEXT.reach };
        g.userData['tree'] = generic;
      }
      return g;
    });
    for (const species of TREE_SPECIES) {
      const g = treeGeometry(treeMesh(species));
      propGeometries.push(treeGeometry(treeMesh(species, true)));
      const tree: PropTree = {
        kind: 'species',
        far: propGeometries.length - 1,
        boulevard: TREE_CONTEXT.boulevard[species] ?? 0,
        street: TREE_CONTEXT.street[species] ?? 0,
        park: TREE_CONTEXT.park[species] ?? 0,
      };
      g.userData['tree'] = tree;
      propGeometries.push(g);
    }
    // The files above download while the physics wasm is still compiling; only the constructor needs it.
    return new City(manifest, baseUrl, await physics, far, hooks, propGeometries);
  }

  /** Terrain height from the streamed chunk tile at (x, z), or null while that chunk is not loaded. */
  terrainHeight(x: number, z: number): number | null {
    const s = this.manifest.chunkSize;
    const live = this.tiles.get(cellKey(Math.floor(x / s), Math.floor(z / s)));
    if (!live) return null;
    const h = tileHeightAt(live.tile, live.x0, live.z0, x, z);
    return Number.isNaN(h) ? null : h;
  }

  /** The ground class at (x, z) is park, garden or field (the classes grass tufts grow on); false while unloaded. */
  isGrass(x: number, z: number): boolean {
    const s = this.manifest.chunkSize;
    const live = this.tiles.get(cellKey(Math.floor(x / s), Math.floor(z / s)));
    if (!live) return false;
    const cls = tileClassAt(live.tile, live.x0, live.z0, x, z);
    return cls === 1 || cls === 4 || cls === 6;
  }

  /** Footstep ground at (x, z): park / garden / field is grass, bare ground and sand are earth; other while unloaded. */
  stepGround(x: number, z: number): 'grass' | 'earth' | 'other' {
    const s = this.manifest.chunkSize;
    const live = this.tiles.get(cellKey(Math.floor(x / s), Math.floor(z / s)));
    if (!live) return 'other';
    const cls = tileClassAt(live.tile, live.x0, live.z0, x, z);
    return cls === 1 || cls === 4 || cls === 6 ? 'grass' : cls === 0 || cls === 5 ? 'earth' : 'other';
  }

  /** Coarse ground height from the far terrain (125 m grid) — used before near chunks are loaded. */
  coarseHeight(x: number, z: number): number {
    const { n, cell, heights } = this.farTile;
    const r = this.manifest.far.radius;
    const fx = Math.max(0, Math.min(n - 1.001, (x + r) / cell));
    const fz = Math.max(0, Math.min(n - 1.001, (z + r) / cell));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const h = (a: number, b: number): number => heights[b * n + a] ?? 0;
    return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
  }

  /**
   * Coarse stand-in terrain for a chunk whose files keep failing: the far heightfield resampled over the chunk square.
   * Same layout as a baked tile (row-major, first vertex at the chunk origin, `(n - 1) * cell` = chunk size).
   */
  private greyboxTile(cx: number, cz: number): TerrainTile {
    const n = STREAMING.fallbackVertices;
    const size = this.manifest.chunkSize;
    const cell = size / (n - 1);
    const heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) heights[j * n + i] = this.coarseHeight(cx * size + i * cell, cz * size + j * cell);
    }
    return { n, cell, heights, ground: new Uint8Array(n * n) };
  }

  /** The 870 KB map is only needed for the far terrain's colour: it waits with the LOD tiles for the spawn ring. */
  private farCoverPending = false;

  /** While true, no LOD tile is requested: the blocks around the spawn get the connection first. */
  lodHold = false;

  /** Streams full-detail chunks within `chunkRadius` and LOD tiles within `lodRadius` of (x, z). */
  update(
    x: number,
    z: number,
    chunkRadius: number,
    lodRadius: number,
    view?: { readonly x: number; readonly z: number },
    lodCoarseFrom?: number,
  ): void {
    this.chunks.update(x, z, chunkRadius, view);
    if (!this.lodHold) {
      this.lod.update(x, z, lodRadius, lodCoarseFrom);
      if (this.farCoverPending) {
        this.farCoverPending = false;
        setTimeout(() => void this.loadFarCover(), FAR_COVER_DELAY_MS);
      }
    }
    this.masksThisFrame = 0;
    this.grass.update(x, z);
    if (this.surfaceTextures && SURFACE_TEXTURES.tiers[this.tierId]) {
      groundField.update(x, z, (gx, gz) => this.physics.staticGroundHeight(gx, gz));
    }
  }

  setWireframe(on: boolean): void {
    for (const m of this.materials) (m as Material & { wireframe: boolean }).wireframe = on;
  }
}
