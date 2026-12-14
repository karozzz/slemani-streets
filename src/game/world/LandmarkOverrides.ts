import {
  Box3,
  BufferAttribute,
  DoubleSide,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  Ray,
  Sphere,
  Vector3,
  type BufferGeometry,
  type MeshStandardNodeMaterial,
  type Node,
  type Object3D,
} from 'three/webgpu';
import { MeshBVH } from 'three-mesh-bvh';
import { colliderTops, type ColliderTops } from './walkSolids';
import type { PropClearing } from '../../engine/streaming/mergeProps';
import { FACADE_STYLE_SCALE } from '../../content/facades';
import {
  GRAND_MILLENNIUM,
  LANDMARK_OVERRIDES,
  SARAY,
  LANDMARK_TIERS,
  nearUrl,
  type LandmarkAssetSpec,
  type LandmarkOverride,
  type LandmarkTier,
} from '../../content/landmarkModels';
import type { PedestrianArea } from '../../engine/nav/pedestrianNav';
import { LANDMARK_GROUND, type TerrainShade } from '../../engine/render/TerrainMesh';
import { hexToLinear, type Rgb } from './terrainTint';
import type { Physics } from '../../engine/physics/Physics';
import {
  createGrandMillenniumLandmark,
  type LandmarkCollider,
  type LandmarkModel,
} from '../factories/createGrandMillenniumLandmark';
import { createBlockLandmark } from '../factories/createBlockLandmark';
import { createSarayLandmark } from '../factories/createSarayLandmark';
import {
  cellKeys,
  dropMaskedTriangles,
  insideFootprint,
  lodNear,
  landmarkVertexMask,
  orientedFrame,
  type FootprintFilter,
  type XZ,
} from './LandmarkFootprint';
import { BIG_CASTER_LAYER } from '../../engine/render/shadowLayers';
import { STREAMING } from '../../content/streaming';
import { loadLandmarkAsset, loadLandmarkLod } from './LandmarkAsset';
import { createLandmarkMaterial, setNightWash } from './LandmarkMaterial';
import { WATER, type WaterTier } from '../../content/water';
import {
  WATER_TIME,
  createJetGeometry,
  createJetMaterial,
  createWaterMaterial,
  findJets,
  splitWater,
  type Jet,
} from './Water';
import { applySurface, landmarkLayer, surfaceNodes, type SurfaceLevel, type SurfaceTextures } from './SurfaceDetail';

/** A `groundColor` area: its outline, margin, linear colour and the outline's bounds grown by the margin. */
export interface GroundTint {
  readonly outline: readonly XZ[];
  readonly margin: number;
  readonly color: Rgb;
  readonly bounds: Box3;
}

/** {@link LandmarkOverrides.tintGround} over a list of tints (pure; unit-tested). */
export function tintGround(
  tints: readonly GroundTint[],
  x: number,
  z: number,
  patch: number,
  out: TerrainShade,
): boolean {
  for (const t of tints) {
    const b = t.bounds;
    if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue;
    if (!insideFootprint(x, z, t.outline, t.margin)) continue;
    const k = 0.9 + 0.2 * patch;
    out.r = t.color[0] * k;
    out.g = t.color[1] * k;
    out.b = t.color[2] * k;
    out.veg = out.paved = out.farm = out.water = 0;
    out.weeds = LANDMARK_GROUND;
    return true;
  }
  return false;
}

/** Baked materials whose meshes may contain a landmark (chunk buildings + props, LOD tiles). */
const BAKED_MATERIALS = new Set(['buildings', 'buildings_lod']);
const isBaked = (o: Mesh): boolean => !Array.isArray(o.material) && BAKED_MATERIALS.has(o.material.name);
/** Baked street meshes (by mesh name) that pedestrian areas drop: their models pave the lanes themselves. */
const STREET_MESHES = new Set(['roads', 'junctions', 'junction_marks', 'sidewalks']);
const isStreet = (o: Mesh): boolean => STREET_MESHES.has(o.name);

/** An outline that clears props, with its bounds grown by its margin. */
interface ClearArea {
  readonly outline: readonly XZ[];
  readonly margin: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const clearAreaCache = new WeakMap<LandmarkOverride, readonly ClearArea[]>();

function clearAreasOf(entry: LandmarkOverride): readonly ClearArea[] {
  let list = clearAreaCache.get(entry);
  if (!list) {
    const outlines = [
      ...(entry.clearProps ? [{ outline: entry.footprint, margin: entry.margin }] : []),
      ...entry.areas.filter((a) => a.clearProps),
    ];
    list = outlines.map(({ outline, margin }) => ({
      outline,
      margin,
      minX: Math.min(...outline.map((p) => p[0])) - margin,
      maxX: Math.max(...outline.map((p) => p[0])) + margin,
      minZ: Math.min(...outline.map((p) => p[1])) - margin,
      maxZ: Math.max(...outline.map((p) => p[1])) + margin,
    }));
    clearAreaCache.set(entry, list);
  }
  return list;
}

interface Live {
  readonly entry: LandmarkOverride;
  /** The footprint's filter, then one per extra area. */
  readonly filters: readonly FootprintFilter[];
  readonly lodFilters: readonly FootprintFilter[];
  /** Pedestrian areas, whose baked street triangles are dropped (any height). */
  readonly streets: readonly FootprintFilter[];
  readonly chunks: ReadonlySet<string>;
  readonly tiles: ReadonlySet<string>;
  /** The shown model's collider: the procedural one until a hand-made asset replaces it. */
  collider: LandmarkCollider;
  /** The collider's walker-blocking faces for the crowd's walk cutting; built on first use, dropped when the collider changes. */
  tops: ColliderTops | null;
  /** False while a hand-made asset is still loading (the mesh stays hidden so the procedural model never flashes). */
  settled: boolean;
  readonly bounds: Box3;
  /** Loaded chunks of this landmark (the collider lives while any is loaded). */
  readonly loaded: Set<string>;
  /** LOD tiles of this landmark currently in the scene. */
  readonly tilesLive: Set<string>;
  readonly mesh: Mesh;
  /** The asset's distance LOD (ADR-041), drawn instead of `mesh` beyond its `lodDistance`; null until loaded. */
  far: Mesh | null;
  /** The camera is within the asset's `lodDistance` (with hysteresis), so `mesh` is drawn rather than `far`. */
  near: boolean;
  readonly centre: Vector3;
  hiddenTriangles: number;
  /** World bounds of the full model (empty until a hand-made asset has loaded). */
  readonly extent: Box3;
  /** Hand-made full model not requested yet: with a distance LOD it loads only once the camera comes near. */
  deferred: { readonly asset: LandmarkAssetSpec; readonly x: number; readonly z: number } | null;
  /** World x/z the hand-made model is placed at. */
  readonly origin: readonly [number, number];
  /** URL of the full model last requested (`url` or the tier's `lowUrl`), null before. */
  fullUrl: string | null;
  /** When the full model finished loading while the camera looked at the landmark; it swaps in later (null = nothing waiting). */
  swapSince: number | null;
  /** The distance LOD not requested yet (see `update`: while `holdFull` only landmarks with a loaded chunk or tile ask). */
  lodPending: (LandmarkAssetSpec & { readonly lodUrl: string }) | null;
  /** The full model's water surface (ADR-052), drawn with it; null without water. */
  water: Mesh | null;
  /** Fountain jets of the full model, and their spray (null while the tier draws none). */
  jets: readonly Jet[];
  spray: Mesh | null;
}

/** Heights above a walker's feet between which a collider face blocks the walk (m). */
const WALKER_KNEE = 0.35;
const WALKER_HEAD = 1.8;

/** Margin over `lodDistance` at which a deferred full model starts downloading, so it is in before it is drawn. */
const FULL_MODEL_PRELOAD = 1.5;

/** The camera is close enough to a landmark (centre distance, m) to fetch its full model. */
export function loadFullModel(distance: number, lodDistance: number): boolean {
  return distance < lodDistance * FULL_MODEL_PRELOAD;
}

/** A loaded full model replaces the LOD once the camera is not looking at it, or after `maxWaitMs` of being looked at. */
export function swapDue(inView: boolean, waitedMs: number, maxWaitMs: number): boolean {
  return !inView || waitedMs >= maxWaitMs;
}

function buildModel(entry: LandmarkOverride): LandmarkModel {
  const rect = orientedFrame(entry.footprint);
  switch (entry.model) {
    case 'grand_millennium':
      return createGrandMillenniumLandmark(GRAND_MILLENNIUM, rect, entry.groundY);
    case 'saray':
      return createSarayLandmark(SARAY, entry.footprint, entry.holes, rect, entry.groundY);
    case 'block':
      return createBlockLandmark(entry.footprint, entry.holes, rect, entry.groundY, entry.blockHeight ?? 10);
  }
}

/**
 * Runtime landmark models (ADR-028): drops a landmark's baked triangles from each chunk / LOD tile as it loads
 * (once, on the CPU, by rewriting the index buffer) and shows a detailed model instead, with a static collider for
 * its lower walls while its chunk is loaded. Models are procedural, or a hand-made asset with the procedural one as
 * its fallback (ADR-037); they are built once and cost nothing per frame beyond their draw call.
 */
export class LandmarkOverrides {
  readonly root = new Group();
  private readonly live: Live[] = [];
  private readonly v = new Vector3();
  private readonly box = new Box3();
  private readonly ray = new Ray();
  private readonly sphere = new Sphere();
  private readonly inverse = new Matrix4();
  /** Ray-cast tree per drawn landmark geometry (full model or LOD), built the first time a camera ray comes near it. */
  private readonly bvhs = new WeakMap<BufferGeometry, MeshBVH>();
  private readonly tints: GroundTint[];
  /** The shared vertex-colour material, and the textured ones (ADR-044) for models that carry `_class`. */
  private readonly material = createLandmarkMaterial();
  private surfaces: Record<SurfaceLevel, MeshStandardNodeMaterial> | null = null;
  private surfaceLevel: SurfaceLevel | null = null;
  private tier: LandmarkTier = LANDMARK_TIERS.high;
  private waterTier: WaterTier = WATER.tiers.high;
  private readonly waterMaterial = createWaterMaterial();
  private readonly jetMaterial = createJetMaterial();

  constructor(
    private readonly physics: Physics,
    chunkSize: number,
    tileSize: number,
    overrides: readonly LandmarkOverride[] = LANDMARK_OVERRIDES,
  ) {
    this.root.name = 'landmarks';
    this.tints = overrides.flatMap((o) =>
      o.areas.flatMap((a) => {
        if (!a.groundColor) return [];
        const bounds = new Box3();
        for (const [x, z] of a.outline) bounds.expandByPoint(new Vector3(x, 0, z));
        bounds.expandByScalar(a.margin);
        return [{ outline: a.outline, margin: a.margin, color: hexToLinear(a.groundColor), bounds }];
      }),
    );
    for (const entry of overrides) {
      const model = buildModel(entry);
      const mesh = new Mesh(model.geometry, this.material);
      mesh.name = `landmark_${entry.id}`;
      setNightWash(mesh, entry.nightWash);
      mesh.castShadow = true;
      mesh.layers.enable(BIG_CASTER_LAYER);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      // Shown only while the city around it is (chunk or LOD tile), so it never stands alone on bare terrain.
      mesh.visible = false;
      this.root.add(mesh);
      const filter: FootprintFilter = {
        polygon: entry.footprint,
        margin: entry.margin,
        minY: entry.hideMinY,
        maxY: entry.hideMaxY,
        styles: entry.styles,
      };
      const rect = orientedFrame(entry.footprint);
      const [ox, oz] = entry.asset?.origin ?? [rect.cx, rect.cz];
      const c = Math.cos(rect.angle);
      const s = Math.sin(rect.angle);
      const corner = (u: number, v: number): XZ => [rect.cx + u * c - v * s, rect.cz + u * s + v * c];
      const lodFilter: FootprintFilter = {
        polygon: [
          corner(-rect.halfLong, -rect.halfShort),
          corner(rect.halfLong, -rect.halfShort),
          corner(rect.halfLong, rect.halfShort),
          corner(-rect.halfLong, rect.halfShort),
        ],
        margin: entry.lodMargin,
        minY: entry.hideMinY,
        maxY: entry.hideMaxY,
        styles: null,
      };
      const areaFilter = (outline: readonly XZ[], margin: number): FootprintFilter => ({
        polygon: outline,
        margin,
        minY: entry.hideMinY,
        maxY: entry.hideMaxY,
        styles: null,
      });
      const filters = [filter, ...entry.areas.map((a) => areaFilter(a.outline, a.margin))];
      const lodFilters = [lodFilter, ...entry.areas.map((a) => areaFilter(a.outline, entry.lodMargin))];
      const pedestrian = entry.areas.filter((a) => a.pedestrian);
      const streets = pedestrian.map((a) => ({ ...areaFilter(a.outline, a.margin), minY: -Infinity, maxY: Infinity }));
      for (const a of pedestrian) {
        for (const [[x1, z1], [x2, z2]] of a.carBarriers) {
          physics.addCarBarrier(x1, z1, x2, z2, entry.hideMinY, entry.hideMaxY);
        }
      }
      const bounds = new Box3();
      for (const f of filters) for (const [x, z] of f.polygon) bounds.expandByPoint(new Vector3(x, entry.hideMinY, z));
      bounds.expandByPoint(new Vector3(bounds.max.x, entry.hideMaxY, bounds.max.z));
      bounds.expandByScalar(Math.max(entry.margin, entry.lodMargin + rect.halfLong));
      const live: Live = {
        entry,
        filters,
        lodFilters,
        streets,
        chunks: new Set(filters.flatMap((f) => cellKeys(f.polygon, f.margin, chunkSize))),
        tiles: new Set(filters.flatMap((f) => cellKeys(f.polygon, f.margin, tileSize))),
        collider: model.collider,
        tops: null,
        settled: !entry.asset,
        bounds,
        loaded: new Set(),
        tilesLive: new Set(),
        mesh,
        far: null,
        near: true,
        // The footprint's centre, not the asset origin: a group-sheet model can stand far from its sheet's centre.
        centre: new Vector3(rect.cx, entry.groundY, rect.cz),
        hiddenTriangles: 0,
        extent: new Box3(),
        deferred: entry.asset?.lodUrl ? { asset: entry.asset, x: ox, z: oz } : null,
        origin: [ox, oz],
        fullUrl: null,
        swapSince: null,
        lodPending: entry.asset?.lodUrl ? { ...entry.asset, lodUrl: entry.asset.lodUrl } : null,
        water: null,
        jets: [],
        spray: null,
      };
      this.live.push(live);
      // Landmarks with a LOD fetch only that at start; the full model waits in `deferred` (see `update`).
      if (entry.asset && !live.deferred) this.adoptFull(live, entry.asset);
    }
    this.root.matrixAutoUpdate = false;
  }

  /** Footprints and areas whose baked prop instances the chunk decoder leaves out (`clearProps`). */
  get propClearings(): PropClearing[] {
    return this.live.flatMap((l) => [
      ...(l.entry.clearProps ? [{ polygon: l.entry.footprint, margin: l.entry.margin }] : []),
      ...l.entry.areas.filter((a) => a.clearProps).map((a) => ({ polygon: a.outline, margin: a.margin })),
    ]);
  }

  /** Set by the city: called with the loaded chunk keys of a landmark whose hand-made collider just replaced the procedural one. */
  colliderChanged: ((chunks: ReadonlySet<string>) => void) | null = null;

  /**
   * The walker-blocking solids of the landmark colliders that reach the rectangle (null when none do): `(x, y, z)` is
   * inside one when a collider face between knee and head height above `y` covers it (bench and wall tops, low
   * ceilings). Floors, ramps and stairs under the feet are not.
   */
  solidsIn(x0: number, z0: number, x1: number, z1: number): ((x: number, y: number, z: number) => boolean) | null {
    const near: ColliderTops[] = [];
    for (const l of this.live) {
      if (!l.entry.collider || l.loaded.size === 0) continue;
      const t = (l.tops ??= colliderTops(l.collider.vertices, l.collider.indices));
      if (t.maxX >= x0 && t.minX <= x1 && t.maxZ >= z0 && t.minZ <= z1) near.push(t);
    }
    if (near.length === 0) return null;
    return (x, y, z) =>
      near.some(
        (t) =>
          x >= t.minX &&
          x <= t.maxX &&
          z >= t.minZ &&
          z <= t.maxZ &&
          t.index.covers(x, z, y + WALKER_KNEE, y + WALKER_HEAD),
      );
  }

  /** Areas whose baked crowd walks are cut out when a chunk's nav loads (`clearCrowd`). */
  get crowdClearings(): PropClearing[] {
    return this.live.flatMap((l) =>
      l.entry.areas.filter((a) => a.clearCrowd).map((a) => ({ polygon: a.outline, margin: a.margin })),
    );
  }

  /** Car-free areas (`pedestrian`) applied to each chunk's nav data as it loads. */
  get pedestrianAreas(): PedestrianArea[] {
    return this.live.flatMap((l) =>
      l.entry.areas
        .filter((a) => a.pedestrian)
        .map((a) => ({ polygon: a.outline, margin: a.margin, links: a.walkLinks, laneWalks: a.laneWalks })),
    );
  }

  /**
   * Gives a terrain vertex inside a `groundColor` area that colour as bare ground (no vegetation, paving, field or
   * weed look), marked as landmark ground for the earth texture; returns whether it did. `patch` (0..1 noise) varies it a little so the ground is not one flat tone.
   */
  tintGround(x: number, z: number, patch: number, out: TerrainShade): boolean {
    return tintGround(this.tints, x, z, patch, out);
  }

  /** Outlines (`noDressing` areas) the street dressing's walls keep out of, like baked roofs. */
  get dressingKeepOuts(): XZ[][] {
    return this.live.flatMap((l) => l.entry.areas.filter((a) => a.noDressing).map((a) => a.outline));
  }

  /** Inside a cleared footprint or area, where grass tufts would poke through the model's floors too. */
  isCleared(x: number, z: number): boolean {
    for (const l of this.live) {
      const b = l.bounds;
      if (x < b.min.x || x > b.max.x || z < b.min.z || z > b.max.z) continue;
      for (const c of clearAreasOf(l.entry)) {
        // The landmark's bounds are wide (its LOD margin); the grass sampler asks hundreds of thousands of times per drive.
        if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
        if (insideFootprint(x, z, c.outline, c.margin)) return true;
      }
    }
    return false;
  }

  /**
   * While true no deferred full model is requested, and a distance LOD only for a landmark with a loaded chunk or
   * tile: at start the spawn blocks get the connection first (3 MB of full models and 1 MB of LODs otherwise share it
   * with them). The full models come after play starts and swap in out of view (ADR-053).
   */
  holdFull = false;

  /** The footprint itself, not `bounds` (that carries the hide margins and would take in half the city). */
  private inFrustum(l: Live, frustum: Frustum): boolean {
    const box = this.footprintBox;
    box.makeEmpty();
    for (const [x, z] of l.entry.footprint) {
      box.expandByPoint(this.v.set(x, l.entry.hideMinY, z));
      box.expandByPoint(this.v.set(x, l.entry.hideMaxY, z));
    }
    return frustum.intersectsBox(box);
  }

  /** A full model has loaded but waits for the camera to look away (probes and tests). */
  get swapPending(): boolean {
    return this.live.some((l) => l.swapSince !== null);
  }

  private readonly footprintBox = new Box3();

  /** The camera's frustum from the last `update`; null until one was given (then swaps never wait). */
  private view: Frustum | null = null;

  /**
   * Picks each landmark's full model or its distance LOD for the camera at `eye`; call once per frame. With `frustum`
   * a loaded full model swaps in only while the camera looks away from it (or after `landmarkSwapWaitMs`), so it
   * never pops in view.
   */
  update(eye: Vector3, frustum?: Frustum): void {
    this.view = frustum ?? null;
    if (this.waterTier.animated) WATER_TIME.value = performance.now() / 1000;
    for (const l of this.live) {
      if (l.swapSince !== null && frustum) {
        if (swapDue(this.inFrustum(l, frustum), performance.now() - l.swapSince, STREAMING.landmarkSwapWaitMs)) {
          l.swapSince = null;
          l.settled = true;
          this.refresh(l);
        }
      }
      if (l.lodPending && (!this.holdFull || l.loaded.size > 0 || l.tilesLive.size > 0)) {
        void this.adoptLod(l, l.lodPending, l.origin[0], l.origin[1]);
        l.lodPending = null;
      }
      const distance = eye.distanceTo(l.centre);
      const d = l.deferred;
      // Procedural landmarks are cheap, so they always cast; hand-made ones follow the tier.
      l.mesh.castShadow = this.tier.fullShadow || !l.entry.asset;
      if (l.far) l.far.castShadow = distance <= this.tier.lodShadowRadius;
      if (d && !this.holdFull && loadFullModel(distance, d.asset.lodDistance * this.tier.lodScale)) {
        l.deferred = null;
        this.adoptFull(l, d.asset);
      } else if (!d && l.fullUrl && l.entry.asset && this.fullUrl(l.entry.asset) !== l.fullUrl) {
        // The tier changed since the full model loaded: swap between the full and low variants.
        this.adoptFull(l, l.entry.asset);
      }
      if (!l.far) continue;
      const near = lodNear(
        l.near,
        distance,
        (l.entry.asset?.lodDistance ?? Infinity) * this.tier.lodScale,
        l.extent.isEmpty() ? Infinity : l.extent.distanceToPoint(eye),
      );
      if (near === l.near) continue;
      l.near = near;
      this.refresh(l);
    }
  }

  /**
   * Distance (m) along a ray to the nearest drawn landmark surface within `max`, or null. The cameras use it with the
   * physics ray: a landmark's collider is a simplified shell, so piers, arcades and upper walls outside it would
   * otherwise let the camera sit inside the drawn model and look through it.
   */
  castRay(from: Vector3, dir: Vector3, max: number): number | null {
    let best: number | null = null;
    for (const l of this.live) {
      // The LOD stands in while the full model downloads, so the camera must not clip into it either.
      const mesh = l.mesh.visible ? l.mesh : l.far?.visible ? l.far : null;
      if (!mesh) continue;
      const geometry = mesh.geometry;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      if (!geometry.boundingSphere) continue;
      this.sphere.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
      this.ray.origin.copy(from);
      this.ray.direction.copy(dir);
      if (this.ray.distanceSqToPoint(this.sphere.center) > this.sphere.radius ** 2) continue;
      if (from.distanceTo(this.sphere.center) > this.sphere.radius + max) continue;
      let bvh = this.bvhs.get(geometry);
      if (!bvh) this.bvhs.set(geometry, (bvh = new MeshBVH(geometry, { indirect: true })));
      this.inverse.copy(mesh.matrixWorld).invert();
      this.ray.applyMatrix4(this.inverse);
      const hit = bvh.raycastFirst(this.ray, DoubleSide);
      if (!hit) continue;
      const d = this.v.copy(hit.point).applyMatrix4(mesh.matrixWorld).distanceTo(from);
      if (d <= max && (best === null || d < best)) best = d;
    }
    return best;
  }

  /** Baked triangles dropped so far, per landmark (probes and the debug panel). */
  get stats(): Record<string, number> {
    return Object.fromEntries(this.live.map((l) => [l.entry.id, l.hiddenTriangles]));
  }

  /** Call when a chunk's meshes are in the scene, before building colliders from them. */
  chunkReady(key: string, group: Object3D): void {
    for (const l of this.live) {
      if (!l.chunks.has(key)) continue;
      for (const f of l.filters) this.hideIn(group, l, f, isBaked);
      for (const f of l.streets) this.hideIn(group, l, f, isStreet);
      if (l.entry.collider && l.loaded.size === 0) {
        this.physics.addStaticMesh(`landmark_${l.entry.id}`, l.collider.vertices, l.collider.indices);
      }
      l.loaded.add(key);
      this.refresh(l);
    }
  }

  chunkRemoved(key: string): void {
    for (const l of this.live) {
      if (!l.loaded.delete(key)) continue;
      this.refresh(l);
      if (l.loaded.size === 0) this.physics.removeStaticMesh(`landmark_${l.entry.id}`);
    }
  }

  /** Call when a LOD tile is loaded (before it is drawn). */
  tileLoaded(key: string, object: Object3D): void {
    for (const l of this.live) {
      if (!l.tiles.has(key)) continue;
      for (const f of l.lodFilters) this.hideIn(object, l, f, isBaked);
      l.tilesLive.add(key);
      this.refresh(l);
      // LodManager removes a tile from the scene when it leaves the LOD radius.
      object.addEventListener('removed', () => {
        l.tilesLive.delete(key);
        this.refresh(l);
      });
    }
  }

  /** Textures the models that carry texture classes, once the arrays have loaded (ADR-044). */
  useSurfaces(textures: SurfaceTextures): void {
    const make = (level: SurfaceLevel): MeshStandardNodeMaterial => {
      const m = createLandmarkMaterial();
      m.name = `landmarks_${level}`;
      const base = { color: m.colorNode as Node<'vec3'>, roughness: m.roughnessNode as Node<'float'> };
      applySurface(
        m,
        base,
        surfaceNodes(textures, landmarkLayer(), level, base.roughness, { relief: true, wallCaps: true }),
      );
      return m;
    };
    this.surfaces = { full: make('full'), lite: make('lite') };
    for (const l of this.live) this.applySurface(l.mesh);
  }

  /** LOD distance scale and shadow casting for a quality tier (takes effect on the next `update`). */
  setTier(tier: LandmarkTier): void {
    this.tier = tier;
  }

  /** Water motion and fountain spray for a quality tier. */
  setWaterTier(tier: WaterTier): void {
    if (tier === this.waterTier) return;
    this.waterTier = tier;
    for (const l of this.live) this.buildSpray(l);
  }

  /** Metres from (x, z) to the nearest fountain jet of a loaded full model (Infinity when none). */
  fountainDistance(x: number, z: number): number {
    let best = Infinity;
    for (const l of this.live) for (const j of l.jets) best = Math.min(best, Math.hypot(j.x - x, j.z - z));
    return best;
  }

  private buildSpray(l: Live): void {
    if (l.spray) {
      l.spray.geometry.dispose();
      this.root.remove(l.spray);
      l.spray = null;
    }
    const t = this.waterTier;
    if (l.jets.length === 0 || t.particlesPerJet === 0) return;
    const spray = new Mesh(createJetGeometry(l.jets, t.particlesPerJet, t.mistPerJet), this.jetMaterial);
    spray.name = `${l.mesh.name}_spray`;
    // The vertex shader places the sprites; the mesh shows only with the full model, near by.
    spray.frustumCulled = false;
    spray.renderOrder = 1;
    spray.matrixAutoUpdate = false;
    this.root.add(spray);
    l.spray = spray;
    this.refresh(l);
  }

  /** Lifts a full model's water into its own animated surface and finds its fountain jets. */
  private adoptWater(l: Live, geometry: BufferGeometry, matrix: Matrix4): void {
    if (l.water) {
      l.water.geometry.dispose();
      this.root.remove(l.water);
      l.water = null;
    }
    const surface = splitWater(geometry, matrix);
    if (surface) {
      const water = new Mesh(surface, this.waterMaterial);
      water.name = `${l.mesh.name}_water`;
      water.receiveShadow = true;
      water.matrixAutoUpdate = false;
      this.root.add(water);
      l.water = water;
    }
    l.jets = findJets(geometry, matrix);
    this.buildSpray(l);
    // A new surface starts visible; without jets `buildSpray` never refreshes, and a deferred swap must keep it hidden.
    this.refresh(l);
  }

  /** Texture detail for a quality tier: `null` = vertex colours only (Low). */
  setSurfaceLevel(level: SurfaceLevel | null): void {
    this.surfaceLevel = level;
    for (const l of this.live) this.applySurface(l.mesh);
  }

  private applySurface(mesh: Mesh): void {
    const surfaces = this.surfaces;
    const level = this.surfaceLevel;
    mesh.material = surfaces && level && mesh.geometry.hasAttribute('_class') ? surfaces[level] : this.material;
  }

  private refresh(l: Live): void {
    const shown = l.loaded.size > 0 || l.tilesLive.size > 0;
    l.mesh.visible = shown && l.settled && (l.near || !l.far);
    if (l.water) l.water.visible = l.mesh.visible;
    if (l.spray) l.spray.visible = l.mesh.visible;
    // The LOD also stands in near by while the full model is still downloading.
    if (l.far) l.far.visible = shown && (!l.near || !l.settled);
  }

  private fullUrl(asset: LandmarkAssetSpec): string {
    return nearUrl(this.tier, asset);
  }

  private adoptFull(l: Live, asset: LandmarkAssetSpec): void {
    const url = this.fullUrl(asset);
    l.fullUrl = url;
    void this.adopt(l, { ...asset, url }, l.origin[0], l.origin[1]);
  }

  /** Swaps in the hand-made model once it has loaded; on failure the procedural one stays. */
  private async adopt(l: Live, asset: LandmarkAssetSpec, x: number, z: number): Promise<void> {
    const key = `landmark_${l.entry.id}`;
    try {
      const loaded = await loadLandmarkAsset(asset, x, l.entry.groundY, z);
      // A later tier change asked for the other variant while this one downloaded.
      if (l.fullUrl !== asset.url) {
        loaded.geometry.dispose();
        return;
      }
      l.mesh.geometry.dispose();
      this.adoptWater(l, loaded.geometry, loaded.matrix);
      l.mesh.geometry = loaded.geometry;
      if (!loaded.geometry.boundingBox) loaded.geometry.computeBoundingBox();
      if (loaded.geometry.boundingBox) l.extent.copy(loaded.geometry.boundingBox).applyMatrix4(loaded.matrix);
      l.mesh.matrix.copy(loaded.matrix);
      l.mesh.matrixWorldNeedsUpdate = true;
      this.applySurface(l.mesh);
      l.collider = loaded.collider;
      l.tops = null;
      this.colliderChanged?.(l.loaded);
      if (this.physics.hasStaticMesh(key)) {
        this.physics.removeStaticMesh(key);
        this.physics.addStaticMesh(key, l.collider.vertices, l.collider.indices);
      }
    } catch (err) {
      console.warn(`${key}: hand-made model unavailable, showing the procedural one`, err);
    }
    if (!l.settled && this.view && !this.holdFull && this.inFrustum(l, this.view)) {
      l.swapSince = performance.now();
      return;
    }
    l.settled = true;
    this.refresh(l);
  }

  /** Adds the distance LOD once it has loaded; on failure the full model is drawn at every distance. */
  private async adoptLod(
    l: Live,
    asset: LandmarkAssetSpec & { readonly lodUrl: string },
    x: number,
    z: number,
  ): Promise<void> {
    try {
      const lod = await loadLandmarkLod(asset, x, l.entry.groundY, z);
      const far = new Mesh(lod.geometry, this.material);
      far.name = `${l.mesh.name}_lod`;
      setNightWash(far, l.entry.nightWash);
      far.castShadow = true;
      far.layers.enable(BIG_CASTER_LAYER);
      far.receiveShadow = true;
      far.matrixAutoUpdate = false;
      far.matrix.copy(lod.matrix);
      far.matrixWorldNeedsUpdate = true;
      far.visible = false;
      this.root.add(far);
      l.far = far;
      this.refresh(l);
    } catch (err) {
      console.warn(`landmark_${l.entry.id}: LOD unavailable, drawing the full model at every distance`, err);
    }
  }

  private hideIn(root: Object3D, l: Live, filter: FootprintFilter, meshes: (o: Mesh) => boolean): void {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!(o instanceof Mesh) || !meshes(o)) return;
      const g = o.geometry;
      const index = g.getIndex();
      if (!index) return;
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox && !this.box.copy(g.boundingBox).applyMatrix4(o.matrixWorld).intersectsBox(l.bounds)) return;
      const pos = g.getAttribute('position') as BufferAttribute;
      const facade = g.getAttribute('_facade') as BufferAttribute | undefined;
      const e = o.matrixWorld.elements;
      // Plain float positions are read straight from the array (getX/getY/getZ dominate otherwise).
      const raw =
        pos instanceof BufferAttribute && !pos.normalized && pos.array instanceof Float32Array ? pos.array : null;
      const stride = pos.itemSize;
      const world = new Float32Array(pos.count * 3);
      // Style ids are only read when the filter restricts by style.
      const styles = facade && filter.styles ? new Float32Array(pos.count) : null;
      // Raw element maths: this runs per vertex of every baked mesh a landmark touches, while chunks stream in.
      for (let i = 0; i < pos.count; i++) {
        const x = raw ? (raw[i * stride] as number) : pos.getX(i);
        const y = raw ? (raw[i * stride + 1] as number) : pos.getY(i);
        const z = raw ? (raw[i * stride + 2] as number) : pos.getZ(i);
        world[i * 3] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
        world[i * 3 + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
        world[i * 3 + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
        if (styles && facade) styles[i] = facade.getY(i) * FACADE_STYLE_SCALE;
      }
      const mask = landmarkVertexMask(world, styles, filter);
      const kept = dropMaskedTriangles(index.array, mask);
      if (!kept) return;
      l.hiddenTriangles += (index.count - kept.length) / 3;
      g.setIndex(new BufferAttribute(kept, 1));
    });
  }
}
