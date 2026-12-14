import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  TextureLoader,
  type MeshStandardNodeMaterial,
  Vector3,
  type BufferAttribute,
  type Texture,
} from 'three/webgpu';
import { PROP_COLLIDERS } from '../../content/propColliders';
import { STREET_DRESSING, type StreetDressingConfig } from '../../content/streetDressing';
import { createBarMaterial } from './barMaterial';
import { disposeObject } from '../../engine/render/disposeObject';
import type { LaneEdge, NavWorld, WalkPath } from '../../engine/nav/NavWorld';
import { LIGHT_PROP_GROUPS, type Physics } from '../../engine/physics/Physics';
import type { PropClearing } from '../../engine/streaming/mergeProps';
import { DressingGeometryBuilder } from '../factories/createStreetDressingGeometry';
import { DressingColliders } from '../systems/DressingColliders';
import { insideFootprint } from '../../engine/geo/polygon';
import { LightPropInstances } from './LightPropInstances';
import { signAtlas } from './SignAtlas';
import { signGeometry } from './worldSigns';
import { LightPropDebris, type CarFootprint } from './LightPropDebris';
import type { QualityTier } from '../../engine/render/QualityTiers';
import posterUrl from '../../assets/karoz/poster.webp';
import type { NoWeaponZone } from '../combat/noWeaponZones';
import {
  FootprintGrid,
  clutterShown,
  planChunkSteps,
  splitClutter,
  type ColliderBox,
  type DressingPlan,
  type NodeInfo,
  type PlacedProp,
  type Poster,
  type ForcedSign,
} from './dressingPlacement';

interface Job {
  readonly key: string;
  readonly group: Group;
  readonly due: number;
  readonly poles: readonly ColliderBox[];
  steps: Generator<void, DressingPlan> | null;
  plan: DressingPlan | null;
  builder: DressingGeometryBuilder | null;
  /** The roof and wall clutter's own builder, after the main one (null on tiers that show none). */
  clutter: DressingGeometryBuilder | null;
}

interface Built {
  readonly meshes: Mesh[];
  /** Roof and wall clutter: shown only within the tier's clutter radius (meshed late after a tier step-up). */
  clutter: Mesh | null;
  readonly prisms: number;
  readonly props: readonly PlacedProp[];
  readonly plan: DressingPlan;
}

export interface DressingStats {
  readonly chunks: number;
  /** Chunks still waiting to be planned or meshed. */
  readonly pending: number;
  readonly prisms: number;
  readonly colliders: number;
  /** Light props (bins, carts, chairs, pots) holding an instance slot. */
  readonly lightProps: number;
  readonly lastBuildMs: number;
  /** Slowest single plan step and mesh step so far (ms) — each is one frame's worth of work. */
  readonly maxPlanMs: number;
  readonly maxMeshMs: number;
  /** Slowest collider-streaming step so far (ms). */
  readonly maxColliderMs: number;
}

/**
 * Runtime street dressing (docs/street-dressing.md): per chunk, medians with metal fences, pedestrian railings,
 * bollards and residential compound walls are planned from the nav data and baked into at most two meshes (one
 * vertex-coloured, one with anti-aliased iron bars). Building is spread over frames (plan, then mesh) and starts a
 * moment after the chunk arrives so neighbouring chunks' nav is in place. Colliders stream around the focus point.
 */
export class StreetDressing {
  private buildRadius: number;
  readonly root = new Group();
  private readonly solidMaterial: MeshStandardMaterial;
  private readonly barMaterial: MeshStandardNodeMaterial;
  private readonly posterTexture: Texture;
  private readonly posterMaterial: MeshStandardMaterial;
  private readonly colliders: DressingColliders;
  private readonly lights: LightPropInstances;
  private readonly lightColliders: DressingColliders;
  private readonly debris: LightPropDebris;
  private tier: QualityTier | null = null;
  /** The in-game shops' trade signs (world x/z), set before the first chunk is planned. */
  forcedSigns: readonly ForcedSign[] = [];
  /** Told each chunk's planned prop colliders (street furniture, fences, light props) so the crowd's walks can avoid them. */
  onPlannedColliders: ((key: string, boxes: readonly ColliderBox[]) => void) | null = null;
  /** Lamp posts and tree trunks of the baked chunk props: a tighter ring than the dressing. */
  private readonly poles: DressingColliders;
  private readonly jobs: Job[] = [];
  private readonly live = new Map<string, Built>();
  private clock = 0;
  private focusX = 0;
  private focusZ = 0;
  private prismTotal = 0;
  private lastBuildMs = 0;
  private maxPlanMs = 0;
  private maxMeshMs = 0;

  constructor(
    physics: Physics,
    private readonly nav: NavWorld,
    private readonly chunkSize: number,
    /** The streamed props' material (buildings): median trees share its wind sway. */
    private readonly treeMaterial: MeshStandardNodeMaterial,
    /** Protected places (mosques, shrines, memorials): no posters inside them. */
    private readonly avoid: readonly NoWeaponZone[],
    /** Hand-made landmark footprints whose baked roofs are hidden: walls stay out of them like out of buildings. */
    private readonly landmarkFootprints: () => readonly PropClearing[] = () => [],
    /** Outlines (world x/z) walls keep out of as if they were roofs: landmark `noDressing` areas. */
    private readonly keepOuts: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [],
    private readonly config: StreetDressingConfig = STREET_DRESSING,
  ) {
    this.root.name = 'street_dressing';
    this.buildRadius = config.buildRadius;
    this.solidMaterial = new MeshStandardMaterial({ name: 'dressing_solid', vertexColors: true, roughness: 0.9 });
    this.barMaterial = createBarMaterial(config.bars);
    this.lights = new LightPropInstances(this.solidMaterial, config.clutter.instanceCapacity);
    this.root.add(this.lights.root);
    this.posterTexture = new TextureLoader().load(posterUrl, undefined, undefined, (err) => {
      // A missing poster leaves blank paper on the walls; the game itself must keep running.
      console.error('poster texture failed to load', err);
    });
    this.posterTexture.colorSpace = SRGBColorSpace;
    this.posterTexture.anisotropy = 4;
    this.posterMaterial = new MeshStandardMaterial({
      name: 'dressing_poster',
      map: this.posterTexture,
      roughness: 0.85,
    });
    this.colliders = new DressingColliders(
      physics,
      chunkSize,
      config.colliderAddRadius,
      config.colliderRemoveRadius,
      config.colliderBatch,
    );
    const p = PROP_COLLIDERS;
    this.poles = new DressingColliders(physics, chunkSize, p.addRadius, p.removeRadius, p.batch);
    this.lightColliders = new DressingColliders(
      physics,
      chunkSize,
      p.addRadius,
      p.removeRadius,
      p.batch,
      LIGHT_PROP_GROUPS,
    );
    this.debris = new LightPropDebris(
      physics,
      this.lights,
      this.lightColliders,
      this.solidMaterial,
      config.clutter.knock,
      avoid,
    );
    this.root.add(this.debris.root);
  }

  /** Knocks over the light props a fast car is about to hit; call before the physics step. */
  knock(car: CarFootprint): number {
    return this.debris.knock(car);
  }

  get stats(): DressingStats {
    return {
      chunks: this.live.size,
      pending: this.jobs.length,
      prisms: this.prismTotal,
      colliders: this.colliders.colliderCount + this.poles.colliderCount + this.lightColliders.colliderCount,
      lightProps: this.lights.count,
      lastBuildMs: this.lastBuildMs,
      maxPlanMs: this.maxPlanMs,
      maxMeshMs: this.maxMeshMs,
      maxColliderMs: Math.max(this.colliders.slowestStepMs, this.poles.slowestStepMs),
    };
  }

  /** Bus stops and kiosks of the built chunks, by chunk key (for the debug overlay and verification runs). */
  propsByChunk(): Map<string, readonly PlacedProp[]> {
    const out = new Map<string, readonly PlacedProp[]>();
    for (const [key, built] of this.live) out.set(key, built.props);
    return out;
  }

  chunkReady(key: string, group: Group, poles: readonly ColliderBox[] = []): void {
    this.poles.set(key, poles);
    this.jobs.push({ key, group, due: this.clock + 0.4, poles, steps: null, plan: null, builder: null, clutter: null });
  }

  chunkRemoved(key: string): void {
    const i = this.jobs.findIndex((j) => j.key === key);
    if (i >= 0) this.jobs.splice(i, 1);
    this.colliders.remove(key);
    this.poles.remove(key);
    this.lights.remove(key);
    this.lightColliders.remove(key);
    const built = this.live.get(key);
    if (!built) return;
    for (const m of built.clutter ? [...built.meshes, built.clutter] : built.meshes) {
      this.root.remove(m);
      disposeObject(m, { materials: false });
    }
    this.prismTotal -= built.prisms;
    this.live.delete(key);
  }

  /** Builds the next due chunk's plan or mesh (one step per call) and streams colliders around (x, z). */
  /** Dressing is built within a share of the tier's full-detail radius; clutter and light props follow the tier. */
  update(dt: number, x: number, z: number, tier: QualityTier): void {
    this.buildRadius = Math.min(this.config.buildRadius, tier.chunkRadius * this.config.tierRadiusShare);
    const tc = this.config.clutter.tiers[tier.id];
    if (this.tier && tc.lightProps !== this.config.clutter.tiers[this.tier.id].lightProps) {
      for (const [key, built] of this.live) this.setLights(key, built.plan, tc.lightProps);
    }
    if (this.tier && tc.clutterRadius > 0 && this.config.clutter.tiers[this.tier.id].clutterRadius === 0) {
      for (const [key, built] of this.live) if (!built.clutter) this.clutterBackfill.push(key);
    }
    this.tier = tier;
    for (const [key, built] of this.live) {
      if (built.clutter) built.clutter.visible = clutterShown(key, x, z, this.chunkSize, tc.clutterRadius);
    }
    this.clock += dt;
    this.focusX = x;
    this.focusZ = z;
    this.colliders.update(dt, x, z);
    this.poles.update(dt, x, z);
    this.lightColliders.update(dt, x, z);
    this.debris.update(dt);
    const job = this.nextJob();
    if (!job) {
      this.backfillClutter();
      return;
    }
    const t0 = performance.now();
    const deadline = t0 + this.config.frameBudgetMs;
    if (!job.plan) {
      job.steps ??= this.planJob(job);
      for (;;) {
        const next = job.steps.next();
        if (next.done) {
          job.plan = next.value;
          break;
        }
        if (performance.now() >= deadline) break;
      }
      this.maxPlanMs = Math.max(this.maxPlanMs, performance.now() - t0);
    } else {
      const origin = this.origin(job.key);
      const plan = job.plan;
      job.builder ??= new DressingGeometryBuilder(splitClutter(plan).base, ...origin, this.config.barTileMetres);
      if (job.builder.step(deadline)) {
        if (tc.clutterRadius > 0) job.clutter ??= new DressingGeometryBuilder(splitClutter(plan).clutter, ...origin, 1);
        if (!job.clutter || job.clutter.step(deadline)) {
          this.jobs.splice(this.jobs.indexOf(job), 1);
          this.attach(job.key, job.plan, job.builder, job.clutter, tc.lightProps);
        }
      }
      this.maxMeshMs = Math.max(this.maxMeshMs, performance.now() - t0);
    }
    this.lastBuildMs = performance.now() - t0;
  }

  /** Builds the colliders near (x, z) immediately (after a fast travel, behind the cover). */
  prime(x: number, z: number): void {
    this.colliders.prime(x, z);
    this.poles.prime(x, z);
    this.lightColliders.prime(x, z);
  }

  dispose(): void {
    for (const key of Array.from(this.live.keys())) this.chunkRemoved(key);
    this.debris.dispose();
    this.lights.dispose();
    this.solidMaterial.dispose();
    this.barMaterial.dispose();
    this.posterMaterial.dispose();
    this.posterTexture.dispose();
  }

  /** Chunks built on a tier without clutter, waiting for it after a step-up. */
  private readonly clutterBackfill: string[] = [];

  /** Meshes one waiting chunk's clutter per idle frame (same output the build job makes, in one go). */
  private backfillClutter(): void {
    const key = this.clutterBackfill.pop();
    const built = key === undefined ? undefined : this.live.get(key);
    if (key === undefined || !built || built.clutter || this.tierClutterRadius() === 0) return;
    const builder = new DressingGeometryBuilder(splitClutter(built.plan).clutter, ...this.origin(key), 1);
    builder.step(Infinity);
    const geometry = builder.finish().solid;
    if (!geometry) return;
    const [originX, originZ] = this.origin(key);
    const mesh = new Mesh(geometry, this.solidMaterial);
    mesh.name = 'dressing_clutter';
    mesh.position.set(originX, 0, originZ);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.visible = clutterShown(key, this.focusX, this.focusZ, this.chunkSize, this.tierClutterRadius());
    this.root.add(mesh);
    built.clutter = mesh;
  }

  private tierClutterRadius(): number {
    return this.tier ? this.config.clutter.tiers[this.tier.id].clutterRadius : 0;
  }

  private nextJob(): Job | null {
    let best: Job | null = null;
    let bestD = Infinity;
    for (const j of this.jobs) {
      if (j.due > this.clock) continue;
      const [cx, cz] = j.key.split('_').map(Number) as [number, number];
      const d = Math.hypot((cx + 0.5) * this.chunkSize - this.focusX, (cz + 0.5) * this.chunkSize - this.focusZ);
      if (d > this.buildRadius && !j.steps) continue;
      // Jobs that already have a plan finish first so planned work never waits behind new work.
      const score = j.plan || j.steps ? d - 1e6 : d;
      if (score < bestD) {
        best = j;
        bestD = score;
      }
    }
    return best;
  }

  private origin(key: string): [number, number] {
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    return [cx * this.chunkSize, cz * this.chunkSize];
  }

  /** The job's planning as resumable steps: footprints, then gathering nav, then the per-edge work. */
  private *planJob(job: Job): Generator<void, DressingPlan> {
    const [cx, cz] = job.key.split('_').map(Number) as [number, number];
    const originX = cx * this.chunkSize;
    const originZ = cz * this.chunkSize;
    const roofs: number[] = [];
    const footprints = this.footprints(job.group, originX, originZ, roofs);
    yield;
    const near = new Set<string>();
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) near.add(`${cx + dx}_${cz + dz}`);
    const edges: LaneEdge[] = [];
    const nearbyEdges: LaneEdge[] = [];
    for (const e of this.nav.edgeList()) {
      if (e.chunk === job.key) edges.push(e);
      if (near.has(e.chunk)) nearbyEdges.push(e);
    }
    const nearbyWalks: WalkPath[] = this.nav.walkList().filter((w) => near.has(w.chunk));
    const nodeInfo = (node: number, ownId: number): NodeInfo => {
      const ids = this.nav.edgesAt(node);
      let other = 0;
      for (const id of ids) {
        const e = this.nav.edges.get(id);
        if (e && e.id !== ownId) other = Math.max(other, e.width);
      }
      return { degree: ids.length, otherMaxWidth: other };
    };
    yield;
    return yield* planChunkSteps({
      key: job.key,
      originX,
      originZ,
      chunkSize: this.chunkSize,
      edges,
      nearbyEdges,
      nearbyWalks,
      nodeInfo,
      footprints,
      config: this.config,
      avoid: this.avoid,
      forcedSigns: this.forcedSigns,
      walls: this.walls(job.group),
      roofs: Float32Array.from(roofs),
      poles: job.poles,
    });
  }

  /** The chunk's vertical building triangles (world xyz) and their outward (nx, nz), for the banner poster. */
  private walls(group: Group): { positions: Float32Array; normals: Float32Array } {
    const positions: number[] = [];
    const normals: number[] = [];
    const v = new Vector3();
    group.traverse((o) => {
      if (!(o instanceof Mesh) || o.name !== 'buildings') return;
      const geometry: BufferGeometry = o.geometry;
      const pos = geometry.getAttribute('position') as BufferAttribute;
      const nrm = geometry.getAttribute('normal') as BufferAttribute | undefined;
      const index = geometry.getIndex();
      if (!index || !nrm) return;
      for (let i = 0; i + 2 < index.count; i += 3) {
        const a = index.getX(i);
        const ny = nrm.getY(a);
        if (Math.abs(ny) > 0.05) continue;
        const l = Math.hypot(nrm.getX(a), nrm.getZ(a)) || 1;
        for (const k of [a, index.getX(i + 1), index.getX(i + 2)]) {
          v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
          positions.push(v.x, v.y, v.z);
        }
        normals.push(nrm.getX(a) / l, nrm.getZ(a) / l);
      }
    });
    return { positions: Float32Array.from(positions), normals: Float32Array.from(normals) };
  }

  /**
   * Rasterises the roofs of the chunk's building mesh so walls can stay out of buildings; pushes the visible roof
   * triangles (world xyz) to `roofs` for the roof clutter.
   */
  private footprints(group: Group, originX: number, originZ: number, roofs: number[]): FootprintGrid | null {
    const margin = 8;
    const grid = new FootprintGrid(
      originX - margin,
      originZ - margin,
      this.chunkSize + 2 * margin,
      this.config.footprintCell,
    );
    const v = new Vector3();
    let any = false;
    // Only rings that reach this chunk can hide one of its roofs (most chunks have none: the per-triangle test is costly).
    const x1 = originX + this.chunkSize + margin;
    const z1 = originZ + this.chunkSize + margin;
    const hidden = [...this.landmarkFootprints().map((c) => c.polygon), ...this.keepOuts].filter(
      (ring) =>
        ring.some(([rx]) => rx >= originX - margin) &&
        ring.some(([rx]) => rx <= x1) &&
        ring.some(([, rz]) => rz >= originZ - margin) &&
        ring.some(([, rz]) => rz <= z1),
    );
    group.updateMatrixWorld(true);
    group.traverse((o) => {
      if (!(o instanceof Mesh) || o.name !== 'buildings') return;
      const geometry: BufferGeometry = o.geometry;
      const pos = geometry.getAttribute('position') as BufferAttribute;
      const nrm = geometry.getAttribute('normal') as BufferAttribute | undefined;
      const index = geometry.getIndex();
      if (!index || !nrm) return;
      const wx = new Float32Array(pos.count);
      const wz = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        wx[i] = v.x;
        wz[i] = v.z;
      }
      for (let i = 0; i + 2 < index.count; i += 3) {
        const a = index.getX(i);
        if (nrm.getY(a) < 0.5) continue;
        const b = index.getX(i + 1);
        const c = index.getX(i + 2);
        grid.addTriangle(wx[a] ?? 0, wz[a] ?? 0, wx[b] ?? 0, wz[b] ?? 0, wx[c] ?? 0, wz[c] ?? 0);
        any = true;
        const gx = ((wx[a] ?? 0) + (wx[b] ?? 0) + (wx[c] ?? 0)) / 3;
        const gz = ((wz[a] ?? 0) + (wz[b] ?? 0) + (wz[c] ?? 0)) / 3;
        // Baked roofs under hand-made landmarks are hidden: no dishes or tanks floating there.
        if (hidden.some((ring) => insideFootprint(gx, gz, ring, 0))) continue;
        for (const k of [a, b, c]) {
          v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
          roofs.push(v.x, v.y, v.z);
        }
      }
    });
    for (const c of this.landmarkFootprints()) {
      grid.addPolygon(c.polygon, c.margin);
      any = true;
    }
    for (const ring of this.keepOuts) {
      if (ring.length < 3) continue;
      grid.addPolygon(ring, 0);
      any = true;
    }
    return any ? grid : null;
  }

  /** Light props and their colliders on (as planned, every one standing again) or off for the chunk. */
  private setLights(key: string, plan: DressingPlan, on: boolean): void {
    const dropped = this.lights.add(key, on ? plan.lights : []);
    this.lightColliders.set(key, on ? plan.lightColliders : []);
    // A prop the full instance pool dropped is not drawn: no invisible collider in its place either.
    for (const i of dropped) this.lightColliders.disable(key, i);
  }

  private attach(
    key: string,
    plan: DressingPlan,
    builder: DressingGeometryBuilder,
    clutterBuilder: DressingGeometryBuilder | null,
    lightProps: boolean,
  ): void {
    const [originX, originZ] = this.origin(key);
    this.colliders.set(key, plan.colliders);
    this.onPlannedColliders?.(key, [...plan.colliders, ...plan.lightColliders]);
    this.setLights(key, plan, lightProps);
    const { solid, bars, trees } = builder.finish();
    const clutterSolid = clutterBuilder?.finish().solid ?? null;
    let clutter: Mesh | null = null;
    const meshes: Mesh[] = [];
    for (const [geometry, material, name] of [
      [solid, this.solidMaterial, 'dressing'],
      [bars, this.barMaterial, 'dressing_bars'],
      [trees, this.treeMaterial, 'dressing_trees'],
      [posterGeometry(plan.posters, originX, originZ, this.config.poster), this.posterMaterial, 'dressing_posters'],
      [signGeometry(plan.signs, originX, originZ), signAtlas().signMaterial, 'dressing_signs'],
      [clutterSolid, this.solidMaterial, 'dressing_clutter'],
    ] as const) {
      if (!geometry) continue;
      const mesh = new Mesh(geometry, material);
      mesh.name = name;
      mesh.position.set(originX, 0, originZ);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.root.add(mesh);
      if (geometry === clutterSolid) {
        clutter = mesh;
        mesh.visible = clutterShown(key, this.focusX, this.focusZ, this.chunkSize, this.tierClutterRadius());
      } else meshes.push(mesh);
    }
    this.live.set(key, { meshes, clutter, prisms: plan.prisms.length, props: plan.props, plan });
    this.prismTotal += plan.prisms.length;
  }
}

/** One quad per poster (chunk-local positions), facing the street. */
function posterGeometry(
  posters: readonly Poster[],
  originX: number,
  originZ: number,
  size: StreetDressingConfig['poster'],
): BufferGeometry | null {
  if (posters.length === 0) return null;
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const hw = size.width / 2;
  const hh = size.height / 2;
  for (const p of posters) {
    // Right-hand direction for a viewer facing the poster (looking along -n).
    const rx = p.nz;
    const rz = -p.nx;
    const base = pos.length / 3;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      pos.push(p.x - originX + rx * (u * 2 - 1) * hw, p.y + (v * 2 - 1) * hh, p.z - originZ + rz * (u * 2 - 1) * hw);
      nrm.push(p.nx, 0, p.nz);
      uv.push(u, v);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}
