import type * as RAPIER from '@dimforge/rapier3d';
import type { TerrainTile } from '../streaming/ChunkFormat';

export type Rapier = typeof RAPIER;

/**
 * Interaction groups (memberships << 16 | filter). Car-only walls are in group 2 and collide with every body, but
 * the queries people, rays and the camera make filter group 2 out, so to them the walls are not there.
 */
const CAR_BARRIER_GROUPS = ((0x0002 << 16) | 0xffff) >>> 0;
export const PASS_CAR_BARRIERS = ((0xffff << 16) | 0xfffd) >>> 0;
/**
 * Standing light props (bins, carts, chairs) are in group 3; tumbling ones skip them, so a knocked bin is never pinned
 * against the next one into a wall the car cannot push.
 */
export const LIGHT_PROP_GROUPS = ((0x0004 << 16) | 0xffff) >>> 0;
export const DEBRIS_GROUPS = ((0x0008 << 16) | 0xfffb) >>> 0;
/** Ground, camera and sight rays: skip car barriers, light props and debris, so nothing snaps onto a bin. */
export const SCENERY_QUERY = ((0xffff << 16) | 0xfff1) >>> 0;
/** Wheel rays skip tumbling debris (cars don't climb onto knocked bins); standing props stay solid. */
export const WHEEL_QUERY = ((0xffff << 16) | 0xfff7) >>> 0;

/**
 * Rapier world wrapper (ADR-006). Fixed 60 Hz stepping is driven by the game loop.
 * Static terrain uses heightfield colliders created per loaded chunk.
 */
export class Physics {
  readonly world: RAPIER.World;
  private readonly terrain = new Map<string, RAPIER.Collider>();
  /** Static mesh colliders by key; null records a mesh with nothing to collide with (so it isn't rebuilt). */
  private readonly statics = new Map<string, RAPIER.Collider | null>();

  /** Handles of metal colliders (cars, lamp and signal poles, fences, railings): a hard hit on one throws sparks. */
  readonly metal = new Set<number>();

  private constructor(readonly rapier: Rapier) {
    this.world = new rapier.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
  }

  static async create(): Promise<Physics> {
    const t0 = performance.now();
    // The WASM is a separate file, fetched and compiled while streaming (ADR-033).
    const rapier = await import('@dimforge/rapier3d');
    performance.measure('physics-init', { start: t0, end: performance.now() });
    return new Physics(rapier);
  }

  step(dt: number): void {
    const w = this.world;
    w.timestep = dt;
    // `World.step` also re-maps every body and collider after each step for soft-body tears (an O(colliders) walk
    // through WASM callbacks with fresh wrappers: 1.65 ms vs 0.075 ms per step with 3,000 colliders). The game has
    // no soft bodies, so the pipeline step alone is the same simulation; any soft body falls back to the full step.
    if (w.softBodies.len() > 0) {
      w.step();
      return;
    }
    w.physicsPipeline.step(
      w.gravity,
      w.integrationParameters,
      w.islands,
      w.broadPhase,
      w.narrowPhase,
      w.bodies,
      w.colliders,
      w.softBodies,
      w.impulseJoints,
      w.multibodyJoints,
      w.ccdSolver,
    );
  }

  /** Adds a heightfield for a terrain tile whose first vertex sits at (x0, z0). */
  addTerrain(key: string, tile: TerrainTile, x0: number, z0: number): void {
    if (this.terrain.has(key)) return;
    const n = tile.n;
    const size = (n - 1) * tile.cell;
    // Rapier stores heights column-major with rows along Z and columns along X.
    const heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j + i * n] = tile.heights[j * n + i] ?? 0;
    // FIX_INTERNAL_EDGES: a car body or capsule sliding over a triangle edge doesn't get an outward bump from it.
    const desc = this.rapier.ColliderDesc.heightfield(
      n - 1,
      n - 1,
      heights,
      { x: size, y: 1, z: size },
      this.rapier.HeightFieldFlags.FIX_INTERNAL_EDGES,
    ).setTranslation(x0 + size / 2, 0, z0 + size / 2);
    const collider = this.world.createCollider(desc);
    this.terrain.set(key, collider);
    this.terrainHandles.add(collider.handle);
  }

  /** Static triangle-mesh collider (city buildings) keyed by chunk; an empty mesh is remembered as built. */
  addStaticMesh(key: string, vertices: Float32Array, indices: Uint32Array): void {
    if (this.statics.has(key)) return;
    if (indices.length === 0) {
      this.statics.set(key, null);
      return;
    }
    // Baked facades and sidewalks are many separate pieces: without FIX_INTERNAL_EDGES (welds coincident vertices and
    // clamps contact normals at shared edges) a car scraping a wall catches on each seam and stops dead.
    const desc = this.rapier.ColliderDesc.trimesh(vertices, indices, this.rapier.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.6)
      .setRestitution(0.05);
    this.statics.set(key, this.world.createCollider(desc));
  }

  removeStaticMesh(key: string): void {
    if (!this.statics.has(key)) return;
    const c = this.statics.get(key);
    if (c) this.world.removeCollider(c, false);
    this.statics.delete(key);
  }

  hasStaticMesh(key: string): boolean {
    return this.statics.has(key);
  }

  /** Invisible walls around a rectangle so vehicles can't leave the playable slice. */
  addBounds(minX: number, minZ: number, maxX: number, maxZ: number, height = 400): void {
    const R = this.rapier;
    const t = 5;
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const hx = (maxX - minX) / 2;
    const hz = (maxZ - minZ) / 2;
    for (const [x, z, sx, sz] of [
      [cx, minZ - t, hx + t, t],
      [cx, maxZ + t, hx + t, t],
      [minX - t, cz, t, hz + t],
      [maxX + t, cz, t, hz + t],
    ] as const) {
      this.world.createCollider(R.ColliderDesc.cuboid(sx, height, sz).setTranslation(x, 0, z));
    }
  }

  /** A car-only wall along (x1, z1)–(x2, z2) from `minY` to `maxY` (pedestrian landmark areas). */
  addCarBarrier(x1: number, z1: number, x2: number, z2: number, minY: number, maxY: number): void {
    const R = this.rapier;
    const half = Math.hypot(x2 - x1, z2 - z1) / 2;
    const yaw = Math.atan2(-(z2 - z1), x2 - x1);
    const desc = R.ColliderDesc.cuboid(half, (maxY - minY) / 2, 0.25)
      .setTranslation((x1 + x2) / 2, (minY + maxY) / 2, (z1 + z2) / 2)
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setCollisionGroups(CAR_BARRIER_GROUPS);
    this.world.createCollider(desc);
  }

  /** Ray cast that ignores one rigid body (e.g. the camera's own car). Returns the hit distance or null. */
  castRay(
    from: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    maxDist: number,
    exclude?: RAPIER.RigidBody,
  ): number | null {
    const ray = new this.rapier.Ray(from, dir);
    const hit = this.world.castRay(ray, maxDist, true, undefined, SCENERY_QUERY, undefined, exclude);
    return hit ? hit.timeOfImpact : null;
  }

  removeTerrain(key: string): void {
    const c = this.terrain.get(key);
    if (!c) return;
    this.terrainHandles.delete(c.handle);
    this.world.removeCollider(c, false);
    this.terrain.delete(key);
  }

  /** Terrain only (no buildings, cars, props): vertical ray down that ignores every other collider; null if unloaded. */
  terrainHeight(x: number, z: number): number | null {
    const ray = new this.rapier.Ray({ x, y: 5000, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 10000, true, undefined, undefined, undefined, undefined, this.isTerrain);
    return hit ? 5000 - hit.timeOfImpact : null;
  }

  private readonly terrainHandles = new Set<number>();
  private readonly isTerrain = (c: RAPIER.Collider): boolean => this.terrainHandles.has(c.handle);

  /** Vertical ray down from high above; returns ground height or null. */
  groundHeight(x: number, z: number): number | null {
    const ray = new this.rapier.Ray({ x, y: 5000, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 10000, true, undefined, SCENERY_QUERY);
    return hit ? 5000 - hit.timeOfImpact : null;
  }

  /**
   * Like `groundHeight`, but ignores every moving body (the player's and traffic cars, pedestrians, props): the height
   * of the road, floor or roof underneath, never the roof of a car parked or driving there.
   */
  staticGroundHeight(x: number, z: number): number | null {
    const ray = new this.rapier.Ray({ x, y: 5000, z }, { x: 0, y: -1, z: 0 });
    const flags = this.rapier.QueryFilterFlags.EXCLUDE_DYNAMIC | this.rapier.QueryFilterFlags.EXCLUDE_KINEMATIC;
    const hit = this.world.castRay(ray, 10000, true, flags, SCENERY_QUERY);
    return hit ? 5000 - hit.timeOfImpact : null;
  }

  /**
   * Nearest point on a metal collider that `body` is touching (narrow-phase pair), or null. Called only on a hard
   * hit, so the walk over the body's few colliders is cheap.
   */
  metalContact(body: RAPIER.RigidBody): { x: number; y: number; z: number } | null {
    const at = body.translation();
    let hit: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < body.numColliders() && !hit; i++) {
      this.world.contactPairsWith(body.collider(i), (other) => {
        if (hit || !this.metal.has(other.handle)) return;
        hit = other.projectPoint(at, false)?.point ?? other.translation();
      });
    }
    return hit;
  }

  spawnBall(x: number, y: number, z: number, radius: number): RAPIER.RigidBody {
    const body = this.world.createRigidBody(
      this.rapier.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.3).setAngularDamping(1.5),
    );
    this.world.createCollider(this.rapier.ColliderDesc.ball(radius).setRestitution(0.3), body);
    return body;
  }

  get bodyCount(): number {
    return this.world.bodies.len();
  }

  get terrainCount(): number {
    return this.terrain.size;
  }
}
