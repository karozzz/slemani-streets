import { BufferAttribute, BufferGeometry, Group, Mesh, type Material, type Object3D } from 'three/webgpu';
import { STREET_SURFACES, type JunctionLook } from '../../content/streetSurfaces';
import type { LaneEdge, NavWorld } from '../../engine/nav/NavWorld';
import { disposeObject } from '../../engine/render/disposeObject';
import {
  crossingsOf,
  junctionNodesByOwner,
  layoutJunction,
  markingsMesh,
  surfaceMesh,
  type Crossing,
  type EdgeInput,
  type JunctionLayout,
  type MeshData,
} from './junctionGeometry';

/** Name of the mesh a pipeline bake gives chunks whose junction surfaces are already in the baked data. */
export const BAKED_JUNCTIONS_MESH = 'junctions';

export interface JunctionStats {
  readonly chunks: number;
  readonly pending: number;
  readonly junctions: number;
  readonly crosswalks: number;
  readonly lastBuildMs: number;
  readonly maxBuildMs: number;
}

interface Built {
  readonly meshes: Mesh[];
  readonly crossings: Crossing[];
  readonly junctions: number;
  readonly crosswalks: number;
  /** Neighbouring chunks whose lane edges were loaded when this was built. */
  readonly seen: Set<string>;
}

interface Job {
  readonly key: string;
  /** World centre of the chunk (precomputed so the per-frame job pick allocates nothing). */
  readonly x: number;
  readonly z: number;
  due: number;
  nodes: Array<{ node: number; edges: EdgeInput[] }> | null;
  index: number;
  readonly layouts: JunctionLayout[];
  readonly seen: Set<string>;
}

function neighbours(key: string): string[] {
  const [cx, cz] = key.split('_').map(Number) as [number, number];
  const out: string[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) if (dx !== 0 || dz !== 0) out.push(`${cx + dx}_${cz + dz}`);
  }
  return out;
}

function toEdgeInput(e: LaneEdge): EdgeInput {
  return { id: e.id, a: e.a, b: e.b, cls: e.cls, width: e.width, points: e.points };
}

function geometryOf(data: MeshData, withRoad: boolean): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(data.positions), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(data.normals), 3));
  g.setAttribute('color', new BufferAttribute(Float32Array.from(data.colors), 3));
  if (withRoad) g.setAttribute('_road', new BufferAttribute(Float32Array.from(data.road), 4));
  const count = data.positions.length / 3;
  g.setIndex(new BufferAttribute(count > 65535 ? Uint32Array.from(data.indices) : Uint16Array.from(data.indices), 1));
  g.computeBoundingSphere();
  return g;
}

/**
 * Runtime junction overlay: for every lane-graph node where three or more roads meet, an asphalt surface with rounded
 * corners over the baked (overlapping) road ribbons, plus zebra crosswalks and stop lines on the busier roads. Built
 * per chunk from the nav data, two merged meshes per chunk, within a per-frame budget; each node belongs to the chunk
 * that contains it. Purely visual. Chunks whose bake already holds junction surfaces (a mesh named
 * `BAKED_JUNCTIONS_MESH`, written by tools/city/06-roads.ts) are skipped.
 */
export class Junctions {
  readonly root = new Group();
  private readonly live = new Map<string, Built>();
  private readonly jobs = new Map<string, Job>();
  private readonly baked = new Set<string>();
  private readonly loaded = new Set<string>();
  private clock = 0;
  private focusX = 0;
  private focusZ = 0;
  private buildRadius: number;
  private lastBuildMs = 0;
  private maxBuildMs = 0;
  private crossingCache: Crossing[] | null = null;

  constructor(
    private readonly nav: NavWorld,
    private readonly chunkSize: number,
    private readonly ground: (x: number, z: number) => number | null,
    private readonly surfaceMaterial: Material,
    private readonly markMaterial: Material,
    private readonly look: JunctionLook = STREET_SURFACES.junctions,
  ) {
    this.root.name = 'junctions';
    this.root.matrixAutoUpdate = false;
    this.buildRadius = look.build.radius;
  }

  get stats(): JunctionStats {
    let junctions = 0;
    let crosswalks = 0;
    for (const b of this.live.values()) {
      junctions += b.junctions;
      crosswalks += b.crosswalks;
    }
    return {
      chunks: this.live.size,
      pending: this.jobs.size,
      junctions,
      crosswalks,
      lastBuildMs: this.lastBuildMs,
      maxBuildMs: this.maxBuildMs,
    };
  }

  /** Junctions and crosswalks built per chunk (for probes and the debug overlay). */
  countsByChunk(): Map<string, { junctions: number; crosswalks: number }> {
    const out = new Map<string, { junctions: number; crosswalks: number }>();
    for (const [key, b] of this.live) out.set(key, { junctions: b.junctions, crosswalks: b.crosswalks });
    return out;
  }

  /** Crosswalk spots of the built chunks, for pedestrian crossing logic. */
  crossings(): readonly Crossing[] {
    this.crossingCache ??= Array.from(this.live.values()).flatMap((b) => b.crossings);
    return this.crossingCache;
  }

  chunkReady(key: string, group: Object3D): void {
    this.loaded.add(key);
    if (group.getObjectByName(BAKED_JUNCTIONS_MESH)) {
      this.baked.add(key);
      return;
    }
    this.baked.delete(key);
    this.queue(key);
    // Chunks built before this one arrived may have lacked edges that end in it: rebuild them once.
    for (const n of neighbours(key)) {
      const built = this.live.get(n);
      if (built && !built.seen.has(key)) this.queue(n);
      else if (this.jobs.has(n)) this.queue(n);
    }
  }

  chunkRemoved(key: string): void {
    this.loaded.delete(key);
    this.baked.delete(key);
    this.jobs.delete(key);
    this.drop(key);
  }

  /** Builds the next due chunk (one slice of work per call, under the frame budget). */
  update(dt: number, x: number, z: number, chunkRadius: number): void {
    this.clock += dt;
    this.focusX = x;
    this.focusZ = z;
    this.buildRadius = Math.min(this.look.build.radius, chunkRadius * this.look.build.tierRadiusShare);
    const job = this.nextJob();
    if (!job) return;
    const t0 = performance.now();
    const deadline = t0 + this.look.build.frameBudgetMs;
    job.nodes ??= this.collect(job);
    while (job.index < job.nodes.length) {
      const n = job.nodes[job.index++] as { node: number; edges: EdgeInput[] };
      const layout = layoutJunction(n.node, n.edges, this.look);
      if (layout) job.layouts.push(layout);
      if (performance.now() >= deadline) break;
    }
    if (job.index >= job.nodes.length) {
      this.jobs.delete(job.key);
      this.finish(job);
    }
    this.lastBuildMs = performance.now() - t0;
    this.maxBuildMs = Math.max(this.maxBuildMs, this.lastBuildMs);
  }

  /** Builds every pending chunk near (x, z) right now (after a teleport, behind the cover or before a photo). */
  prime(x: number, z: number, radius: number): void {
    this.focusX = x;
    this.focusZ = z;
    for (const job of Array.from(this.jobs.values())) {
      if (Math.hypot(job.x - x, job.z - z) > radius) continue;
      job.nodes ??= this.collect(job);
      while (job.index < job.nodes.length) {
        const n = job.nodes[job.index++] as { node: number; edges: EdgeInput[] };
        const layout = layoutJunction(n.node, n.edges, this.look);
        if (layout) job.layouts.push(layout);
      }
      this.jobs.delete(job.key);
      this.finish(job);
    }
  }

  dispose(): void {
    for (const key of Array.from(this.live.keys())) this.drop(key);
    this.jobs.clear();
  }

  private queue(key: string): void {
    if (this.baked.has(key) || !this.loaded.has(key)) return;
    const due = this.clock + this.look.build.settleSeconds;
    const job = this.jobs.get(key);
    if (job) {
      job.due = due;
      job.nodes = null;
      job.index = 0;
      job.layouts.length = 0;
      return;
    }
    const [cx, cz] = key.split('_').map(Number) as [number, number];
    const x = (cx + 0.5) * this.chunkSize;
    const z = (cz + 0.5) * this.chunkSize;
    this.jobs.set(key, { key, x, z, due, nodes: null, index: 0, layouts: [], seen: new Set() });
  }

  private nextJob(): Job | null {
    let best: Job | null = null;
    let bestD = Infinity;
    for (const j of this.jobs.values()) {
      if (j.due > this.clock) continue;
      const d = Math.hypot(j.x - this.focusX, j.z - this.focusZ);
      if (d > this.buildRadius && !j.nodes) continue;
      const score = j.nodes ? d - 1e6 : d;
      if (score < bestD) {
        best = j;
        bestD = score;
      }
    }
    return best;
  }

  /** The junction nodes this chunk owns, with every lane edge that meets them (they lie in this chunk or a neighbour). */
  private collect(job: Job): Array<{ node: number; edges: EdgeInput[] }> {
    const edges: EdgeInput[] = [];
    // A restarted job must not keep neighbours that were unloaded since its last collect.
    job.seen.clear();
    for (const k of [job.key, ...neighbours(job.key)]) {
      const list = this.nav.edgesInChunk(k);
      if (list.length > 0 || this.nav.hasChunk(k)) job.seen.add(k);
      for (const e of list) edges.push(toEdgeInput(e));
    }
    return junctionNodesByOwner(edges, this.chunkSize, this.look.minArms).get(job.key) ?? [];
  }

  private finish(job: Job): void {
    this.drop(job.key);
    this.crossingCache = null;
    if (job.layouts.length === 0) {
      this.live.set(job.key, { meshes: [], crossings: [], junctions: 0, crosswalks: 0, seen: job.seen });
      return;
    }
    let fallback = 0;
    const ground = (x: number, z: number): number => {
      const h = this.ground(x, z);
      if (h !== null) fallback = h;
      return h ?? fallback;
    };
    const first = job.layouts[0] as JunctionLayout;
    fallback = this.ground(first.x, first.z) ?? 0;
    const meshes: Mesh[] = [];
    const surface = surfaceMesh(job.layouts, ground, this.look);
    const surfaceMeshObject = new Mesh(geometryOf(surface, true), this.surfaceMaterial);
    surfaceMeshObject.name = `junction_surface_${job.key}`;
    surfaceMeshObject.receiveShadow = true;
    meshes.push(surfaceMeshObject);
    const marks = markingsMesh(job.layouts, ground, this.look);
    if (marks.indices.length > 0) {
      const markMeshObject = new Mesh(geometryOf(marks, false), this.markMaterial);
      markMeshObject.name = `junction_marks_${job.key}`;
      markMeshObject.receiveShadow = true;
      markMeshObject.renderOrder = 1;
      meshes.push(markMeshObject);
    }
    for (const m of meshes) {
      m.matrixAutoUpdate = false;
      this.root.add(m);
    }
    const crossings = job.layouts.flatMap((l) => crossingsOf(l));
    this.live.set(job.key, {
      meshes,
      crossings,
      junctions: job.layouts.length,
      crosswalks: crossings.length,
      seen: job.seen,
    });
  }

  private drop(key: string): void {
    const built = this.live.get(key);
    if (!built) return;
    for (const m of built.meshes) {
      this.root.remove(m);
      // The 'dispose' event frees the renderer's RenderObject too; the shared materials stay.
      disposeObject(m, { materials: false });
    }
    this.live.delete(key);
    this.crossingCache = null;
  }
}
