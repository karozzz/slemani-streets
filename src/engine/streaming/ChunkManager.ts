import { BufferAttribute, BufferGeometry, Group, Mesh, type Material, type Object3D } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GROUND_ATTRIBUTE, shadeTerrain, terrainGeometryFromArrays, type TerrainShader } from '../render/TerrainMesh';
import { terrainGridArrays, type TerrainGridArrays } from '../render/terrainGrid';
import type { NavData } from '../nav/NavData';
import { chunkKey, type TerrainTile } from './ChunkFormat';
import type { TreeCellArrays } from './chunkDecode';
import type { MergedProps, PropClearing, PropSource } from './mergeProps';
import { treesNear, type PropTree } from './treeSpecies';
import { ChunkDecoder, type ChunkDecoderLike } from './ChunkDecoder';
import { DEFAULT_BACKOFF, RetryTracker, shouldWarn, type BackoffOptions } from './backoff';
import { disposeObject } from '../render/disposeObject';
import { BIG_CASTER_LAYER } from '../render/shadowLayers';
import type { ChunkEntry, WorldManifest } from './Manifest';

export interface ChunkManagerOptions {
  readonly baseUrl: string;
  readonly manifest: WorldManifest;
  readonly root: Group;
  /** Per-vertex ground colour and detail weights. */
  readonly shade: TerrainShader;
  readonly terrainMaterial: Material;
  /** Shared materials by glTF material name; meshes keep theirs if absent. */
  readonly materials: Readonly<Record<string, Material>>;
  readonly onTerrainLoaded?: (key: string, tile: TerrainTile, x0: number, z0: number) => void;
  readonly onTerrainUnloaded?: (key: string) => void;
  /** Called after a chunk's meshes are added to the scene (e.g. to build building colliders). */
  /** `poles`: lamp and tree instances as in ChunkDecodeResult (world x, y, z, scale, type; stride 5). */
  readonly onChunkReady?: (key: string, group: Group, nav: NavData | null, poles: Float32Array) => void;
  /** Called when a chunk leaves (after its meshes are removed). */
  readonly onChunkRemoved?: (key: string) => void;
  readonly maxConcurrent?: number;
  /** Unit meshes for prop instances, indexed by prop type id. */
  readonly propLibrary?: { readonly geometries: ReadonlyArray<BufferGeometry | null>; readonly material: Material };
  /** Areas whose prop instances are left out whole (landmarks with `clearProps`, ADR-041). */
  readonly propClearings?: readonly PropClearing[];
  /** Tree cells farther than this (metres, focus to cell square) draw their trees as far meshes; unset = never. */
  readonly treeFarFrom?: number;
  /** Tree cells per chunk side (default 1: the whole chunk switches at once). */
  readonly treeCells?: number;
  /** Milliseconds per frame allowed for building GPU objects (handoff §8.8: ≤ 2 ms). */
  readonly frameBudgetMs?: number;
  /** Terrain rows shaded per build step (default 8 of 65: ~1 ms), so shading spreads over frames like the rest. */
  readonly shadeRowsPerStep?: number;
  /** Retry backoff for failed chunk requests (default 1 s doubling to 30 s, +-20% jitter). */
  readonly retry?: BackoffOptions;
  /** Milliseconds a chunk file request may take before it fails and is retried (default 20 s). */
  readonly fetchTimeoutMs?: number;
  /** Failures of one chunk after which `fallbackTile` stands in for it (default 3). */
  readonly fallbackAfter?: number;
  /** Greybox terrain for a chunk that keeps failing; without it a failing chunk simply stays unloaded. */
  readonly fallbackTile?: (cx: number, cz: number) => TerrainTile;
  /** Fetches and decodes chunk files (default: a worker pool; tests pass an inline decoder). */
  readonly decoder?: ChunkDecoderLike;
  /** Millisecond clock (default `performance.now`); injected by tests. */
  readonly now?: () => number;
  /** Random source in [0, 1) for the retry jitter (default `Math.random`). */
  readonly random?: () => number;
  /** Decode workers of the default decoder (default 1). */
  readonly decoderWorkers?: number;
  /** Chunks handed to the scene per frame (default unlimited); `attachLimit` changes it at run time. */
  readonly attachPerFrame?: number;
  /** Motion-aware request order (default: nearest first, no lead). */
  readonly prefetch?: PrefetchOptions;
}

export interface PrefetchOptions {
  /** Seconds of travel the request focus leads the player by. */
  readonly leadSeconds: number;
  /** Longest lead as a fraction of the radius (at most 0.3, so prefetched chunks stay inside the keep ring). */
  readonly maxLeadFraction: number;
  /** Extra distance factor for a chunk straight behind the view / travel direction. */
  readonly behindPenalty: number;
  /** A focus jump longer than this in one update is a teleport, not travel (m). */
  readonly teleportM: number;
}

const NO_PREFETCH: PrefetchOptions = { leadSeconds: 0, maxLeadFraction: 0, behindPenalty: 0, teleportM: Infinity };
/** Velocity smoothing time constant (s): one jolt of the camera does not swing the request order. */
const VELOCITY_SMOOTH_S = 0.5;

/**
 * Request priority of a chunk centred at (cx, cz), lower first: its distance to the focus (fx, fz) or to the lead point
 * (lx, lz) where the focus is heading, whichever is nearer, stretched by up to `1 + behindPenalty` for chunks behind
 * the unit direction (dx, dz); a zero direction weighs every side alike.
 */
export function requestScore(
  cx: number,
  cz: number,
  fx: number,
  fz: number,
  lx: number,
  lz: number,
  dx: number,
  dz: number,
  behindPenalty: number,
): number {
  const df = Math.hypot(cx - fx, cz - fz);
  const d = Math.min(df, Math.hypot(cx - lx, cz - lz));
  const cos = df > 0 ? ((cx - fx) * dx + (cz - fz) * dz) / df : 1;
  return d * (1 + (behindPenalty * (1 - cos)) / 2);
}

interface Fetched {
  readonly entry: ChunkEntry;
  readonly tile: TerrainTile;
  readonly scene: Object3D | null;
  readonly grid: TerrainGridArrays;
  readonly props: MergedProps | null;
  readonly treeCells: readonly TreeCellArrays[];
  readonly poles: Float32Array;
  readonly nav: NavData | null;
  /** Greybox stand-in built from `fallbackTile` after repeated failures. */
  readonly fallback: boolean;
}

/** A fetched chunk being turned into scene objects, one stage per slice of the frame budget. */
interface Job {
  readonly f: Fetched;
  readonly key: string;
  stage: number;
  terrain: BufferGeometry | null;
  /** Terrain rows shaded so far: shading runs in bands so one chunk never costs a whole frame. */
  shadedRows: number;
  props: Mesh[];
  trees: TreeCellMeshes[];
  group: Group | null;
}

/** A `wanted` result for one radius, reused while the focus stays close to (x, z). */
interface WantedList {
  readonly x: number;
  readonly z: number;
  readonly keys: readonly string[];
  readonly set: ReadonlySet<string>;
}

/** The chunk list is recomputed after the focus moves this far (metres). */
const WANTED_REUSE_M = 1;
/** Distinct radii kept (the game asks with a handful of fixed ones). */
const MAX_WANTED_LISTS = 8;

/** One tree cell (i, j) of a chunk: its full-detail and far meshes, shown one at a time by distance. */
interface TreeCellMeshes {
  readonly i: number;
  readonly j: number;
  readonly near: Mesh | null;
  readonly far: Mesh | null;
}

interface Live {
  readonly group: Group;
  readonly cx: number;
  readonly cz: number;
  readonly trees: readonly TreeCellMeshes[];
  readonly triangles: number;
  readonly fallback: boolean;
}

export interface ChunkStats {
  readonly loaded: number;
  readonly pending: number;
  readonly total: number;
  readonly failed: number;
}

/** Streams baked city chunks in a radius around a focus point (v0: single LOD ring; LOD rings arrive in M2). */
export class ChunkManager {
  private readonly entries = new Map<string, ChunkEntry>();
  private readonly live = new Map<string, Live>();
  /** Requests in flight; aborted when their chunk leaves the keep ring so wanted chunks get the slots. */
  private readonly inflight = new Map<string, AbortController>();
  /** Keys fetched and parsed, waiting in `ready` for their GPU build; they must not be fetched again. */
  private readonly queued = new Set<string>();
  private readonly wantedLists = new Map<number, WantedList>();
  private readonly failed: RetryTracker;
  private readonly keepMaterials: ReadonlySet<Material>;
  private readonly fallbackAfter: number;
  private readonly ready: Job[] = [];
  private readonly loader = new GLTFLoader();
  private readonly maxConcurrent: number;
  /**
   * Milliseconds per frame for building streamed chunks. The game raises it behind the loading screen and the
   * fast-travel fade, where nothing is being played and finishing sooner is all that matters.
   */
  budgetMs: number;
  /** Chunks handed to the scene per frame; the game lifts it behind covers, where no frame is drawn. */
  attachLimit: number;
  private readonly prefetch: PrefetchOptions;
  private readonly now: () => number;
  private last: { x: number; z: number; t: number } | null = null;
  /** Smoothed focus velocity (m/s). */
  private vx = 0;
  private vz = 0;
  private readonly shadeRows: number;
  private readonly decoder: ChunkDecoderLike;
  /** Set by `dispose`: chunks still being fetched or decoded are dropped when they arrive. */
  private disposed = false;

  /** Tree cells farther than this (m) from the focus cast no sun shadow (set per quality tier). */
  treeShadowFrom = Infinity;
  /** Tree cells farther than this (m) draw far meshes; starts at `opts.treeFarFrom`, set per quality tier. */
  treeFarFrom: number | undefined;

  constructor(private readonly opts: ChunkManagerOptions) {
    for (const c of opts.manifest.chunks) this.entries.set(chunkKey(c.cx, c.cz), c);
    this.treeFarFrom = opts.treeFarFrom;
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.maxConcurrent = opts.maxConcurrent ?? 6;
    this.budgetMs = opts.frameBudgetMs ?? 2;
    this.shadeRows = Math.max(1, opts.shadeRowsPerStep ?? 8);
    this.fallbackAfter = opts.fallbackAfter ?? 3;
    this.attachLimit = opts.attachPerFrame ?? Infinity;
    this.prefetch = opts.prefetch ?? NO_PREFETCH;
    this.now = opts.now ?? (() => performance.now());
    this.failed = new RetryTracker(opts.retry ?? DEFAULT_BACKOFF, this.now, opts.random ?? Math.random);
    this.keepMaterials = new Set<Material>([
      opts.terrainMaterial,
      ...Object.values(opts.materials),
      ...(opts.propLibrary ? [opts.propLibrary.material] : []),
    ]);
    this.decoder =
      opts.decoder ??
      new ChunkDecoder(
        (opts.propLibrary?.geometries ?? []).map((g) => (g ? propSource(g) : null)),
        opts.propClearings,
        opts.decoderWorkers,
      );
  }

  get stats(): ChunkStats {
    return {
      loaded: this.live.size,
      pending: this.inflight.size + this.queued.size,
      total: this.entries.size,
      failed: this.failed.size,
    };
  }

  /**
   * Keys of chunks whose centre is within `radius` of (x, z), nearest first (grid window, not a full scan). The list is
   * shared and reused while the focus stays within `WANTED_REUSE_M` of where it was computed (the game asks several times
   * a frame); callers must not change it.
   */
  wanted(x: number, z: number, radius: number): readonly string[] {
    return this.wantedAt(x, z, radius).keys;
  }

  private wantedAt(x: number, z: number, radius: number): WantedList {
    const hit = this.wantedLists.get(radius);
    if (hit && Math.abs(hit.x - x) < WANTED_REUSE_M && Math.abs(hit.z - z) < WANTED_REUSE_M) return hit;
    const keys = this.scan(x, z, radius);
    const list: WantedList = { x, z, keys, set: new Set(keys) };
    if (this.wantedLists.size >= MAX_WANTED_LISTS) this.wantedLists.clear();
    this.wantedLists.set(radius, list);
    return list;
  }

  /** Keys of existing chunks whose centre is within `radius` of (x, z), nearest first. */
  private scan(x: number, z: number, radius: number): string[] {
    const s = this.opts.manifest.chunkSize;
    const out: Array<[string, number]> = [];
    const cx0 = Math.floor((x - radius) / s);
    const cx1 = Math.floor((x + radius) / s);
    const cz0 = Math.floor((z - radius) / s);
    const cz1 = Math.floor((z + radius) / s);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const d = Math.hypot((cx + 0.5) * s - x, (cz + 0.5) * s - z);
        if (d > radius) continue;
        const key = chunkKey(cx, cz);
        if (this.entries.has(key)) out.push([key, d]);
      }
    }
    out.sort((a, b) => a[1] - b[1]);
    return out.map((o) => o[0]);
  }

  /**
   * Streams around (x, z). `view` is the unit camera direction on the ground (falls back to the travel direction):
   * requests go nearest-first to where the focus is heading, so driving fast prefetches the road ahead.
   */
  update(x: number, z: number, radius: number, view?: { readonly x: number; readonly z: number }): void {
    const want = this.requestOrder(x, z, radius, view);
    for (const key of want) {
      if (this.inflight.size >= this.maxConcurrent) break;
      if (this.isSettled(key) || this.inflight.has(key) || this.queued.has(key)) continue;
      if (this.failed.isBlocked(key)) continue;
      void this.fetchChunk(key);
    }
    const keep = this.wantedAt(x, z, radius * 1.3).set;
    let leaving: string[] | null = null;
    for (const key of this.live.keys()) if (!keep.has(key)) (leaving ??= []).push(key);
    if (leaving) for (const key of leaving) this.unload(key);
    for (const [key, request] of this.inflight)
      if (!keep.has(key)) request.abort(new Error(`chunk ${key} left the ring`));
    this.failed.retainOnly(keep);
    this.dropStale(keep);
    this.sortReady(want);

    // Building a chunk is split into stages (terrain mesh, props, assembly, hand-over) so no single frame pays for
    // a whole chunk; at least one stage runs per frame, more while the budget lasts. Hand-overs are capped too: each
    // new chunk uploads its buffers on its first draw, which the CPU budget here never sees.
    const t0 = performance.now();
    let attached = 0;
    while (this.ready.length > 0 && attached < this.attachLimit) {
      const job = this.ready[0] as Job;
      if (this.integrate(job, keep)) {
        this.ready.shift();
        this.queued.delete(job.key);
        if (this.live.has(job.key)) attached++;
      }
      if (performance.now() - t0 > this.budgetMs) break;
    }
    this.switchTreeLod(x, z);
  }

  /**
   * Wanted chunks in request order (see `requestScore`): around the focus plus around the lead point, which runs ahead
   * by the smoothed velocity times `leadSeconds`, at most `maxLeadFraction` of the radius (inside the keep ring).
   */
  private requestOrder(
    x: number,
    z: number,
    radius: number,
    view: { readonly x: number; readonly z: number } | undefined,
  ): readonly string[] {
    const want = this.wantedAt(x, z, radius).keys;
    const p = this.prefetch;
    const t = this.now();
    const last = this.last;
    if (last && t > last.t) {
      const dt = (t - last.t) / 1000;
      if (Math.hypot(x - last.x, z - last.z) > p.teleportM) this.vx = this.vz = 0;
      else {
        const k = Math.min(1, dt / VELOCITY_SMOOTH_S);
        this.vx += ((x - last.x) / dt - this.vx) * k;
        this.vz += ((z - last.z) / dt - this.vz) * k;
      }
    }
    if (!last || t > last.t) this.last = { x, z, t };
    const speed = Math.hypot(this.vx, this.vz);
    const viewLen = view ? Math.hypot(view.x, view.z) : 0;
    if (p.behindPenalty === 0 && (p.leadSeconds === 0 || speed < 1)) return want;
    const lead = Math.min(speed * p.leadSeconds, radius * p.maxLeadFraction);
    const lx = speed > 0 ? x + (this.vx / speed) * lead : x;
    const lz = speed > 0 ? z + (this.vz / speed) * lead : z;
    const [dx, dz] =
      view && viewLen > 0.1
        ? [view.x / viewLen, view.z / viewLen]
        : speed >= 1
          ? [this.vx / speed, this.vz / speed]
          : [0, 0];
    const keys = lead > 1 ? Array.from(new Set([...want, ...this.scan(lx, lz, radius)])) : [...want];
    const s = this.opts.manifest.chunkSize;
    const score = new Map<string, number>();
    for (const key of keys) {
      const e = this.entries.get(key) as ChunkEntry;
      score.set(key, requestScore((e.cx + 0.5) * s, (e.cz + 0.5) * s, x, z, lx, lz, dx, dz, p.behindPenalty));
    }
    keys.sort((a, b) => (score.get(a) ?? 0) - (score.get(b) ?? 0));
    return keys;
  }

  /** Frees parsed jobs whose chunk left the keep ring (e.g. after a teleport) without waiting for the build budget. */
  private dropStale(keep: ReadonlySet<string>): void {
    for (let i = this.ready.length - 1; i >= 0; i--) {
      const job = this.ready[i] as Job;
      if (keep.has(job.key)) continue;
      this.ready.splice(i, 1);
      this.queued.delete(job.key);
      this.discard(job);
    }
  }

  /**
   * Builds the jobs of the chunks nearest the focus first (`want` is sorted nearest first). Runs every frame, so it
   * only sorts (and allocates the comparator) when the order is actually wrong, e.g. after a move or a new arrival.
   */
  private sortReady(want: readonly string[]): void {
    const ready = this.ready;
    if (ready.length < 2) return;
    let prev = -1;
    let sorted = true;
    for (let i = 0; i < ready.length && sorted; i++) {
      const r = wantRank(want, (ready[i] as Job).key);
      sorted = r >= prev;
      prev = r;
    }
    if (!sorted) ready.sort((a, b) => wantRank(want, a.key) - wantRank(want, b.key));
  }

  /** A real (non-fallback) chunk is live: nothing left to fetch for this key. */
  private isSettled(key: string): boolean {
    const live = this.live.get(key);
    return live !== undefined && !live.fallback;
  }

  /** True while the chunk is shown (a greybox fallback counts, so loading screens and travel never hang). */
  isLoaded(key: string): boolean {
    return this.live.has(key);
  }

  /** True while the chunk is only a greybox terrain because its real data keeps failing to load. */
  isFallback(key: string): boolean {
    return this.live.get(key)?.fallback === true;
  }

  group(key: string): Group | null {
    return this.live.get(key)?.group ?? null;
  }

  liveKeys(): string[] {
    return Array.from(this.live.keys());
  }

  private async fetchChunk(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return;
    const request = new AbortController();
    this.inflight.set(key, request);
    try {
      const base = this.opts.baseUrl;
      const wantProps = entry.props !== null && this.opts.propLibrary !== undefined;
      const sz = this.opts.manifest.chunkSize;
      const decoded = await this.decoder.decode(
        {
          urls: {
            terrain: `${base}/${entry.terrain}`,
            mesh: entry.mesh ? `${base}/${entry.mesh}` : null,
            props: wantProps && entry.props ? `${base}/${entry.props}` : null,
            nav: entry.nav ? `${base}/${entry.nav}` : null,
            neighbourNavs: wantProps ? this.neighbourNavUrls(entry) : [],
          },
          x0: entry.cx * sz,
          z0: entry.cz * sz,
          timeoutMs: this.opts.fetchTimeoutMs,
          treeGrid: { n: this.opts.treeCells ?? 1, cell: sz / (this.opts.treeCells ?? 1) },
        },
        request.signal,
      );
      const scene = decoded.mesh ? (await this.loader.parseAsync(decoded.mesh, '')).scene : null;
      if (this.disposed) {
        if (scene) disposeObject(scene, { materials: true, keep: this.keepMaterials });
        return;
      }
      this.failed.clear(key);
      this.enqueue({
        entry,
        tile: decoded.tile,
        scene,
        grid: decoded.grid,
        props: decoded.props,
        treeCells: decoded.treeCells,
        poles: decoded.poles,
        nav: decoded.nav,
        fallback: false,
      });
    } catch (err) {
      // Jobs in flight when the manager was disposed are rejected by the decoder, and cancelled ones (the chunk left
      // the ring) were never failures: nothing to retry or report.
      if (this.disposed || request.signal.aborted) return;
      const count = this.failed.fail(key);
      if (shouldWarn(count)) console.warn(`chunk ${key} failed (${count}x)`, err);
      this.queueFallback(key, entry, count);
    } finally {
      if (this.inflight.get(key) === request) this.inflight.delete(key);
    }
  }

  private enqueue(f: Fetched): void {
    const key = chunkKey(f.entry.cx, f.entry.cz);
    this.queued.add(key);
    this.ready.push({
      f,
      key,
      stage: 0,
      terrain: null,
      shadedRows: 0,
      props: [],
      trees: [],
      group: null,
    });
  }

  /** After `fallbackAfter` failures a greybox terrain keeps the player on solid ground while retries continue. */
  private queueFallback(key: string, entry: ChunkEntry, failures: number): void {
    const make = this.opts.fallbackTile;
    if (!make || failures < this.fallbackAfter || this.live.has(key) || this.queued.has(key)) return;
    const tile = make(entry.cx, entry.cz);
    const s = this.opts.manifest.chunkSize;
    const grid = terrainGridArrays(tile, entry.cx * s, entry.cz * s);
    this.enqueue({
      entry,
      tile,
      scene: null,
      grid,
      props: null,
      treeCells: [],
      poles: new Float32Array(0),
      nav: null,
      fallback: true,
    });
  }

  /** Frees everything a job built or parsed but never handed to the scene. */
  private discard(job: Job): void {
    if (job.group) {
      disposeObject(job.group, { materials: true, keep: this.keepMaterials });
      return;
    }
    if (job.f.scene) disposeObject(job.f.scene, { materials: true, keep: this.keepMaterials });
    job.terrain?.dispose();
    for (const m of job.props) m.geometry.dispose();
  }

  /** Runs the job's next stage; true once the chunk is in the scene (or dropped). */
  private integrate(job: Job, keep: ReadonlySet<string>): boolean {
    const f = job.f;
    const key = job.key;
    const existing = this.live.get(key);
    if (!keep.has(key) || (existing && (f.fallback || !existing.fallback))) {
      this.discard(job);
      return true;
    }
    const s = this.opts.manifest.chunkSize;
    const x0 = f.entry.cx * s;
    const z0 = f.entry.cz * s;
    if (job.stage === 0) {
      const n = f.tile.n;
      const terrain = job.terrain ?? terrainGeometryFromArrays(n, f.grid);
      job.terrain = terrain;
      const to = Math.min(n, job.shadedRows + this.shadeRows);
      shadeTerrain(terrain, f.tile, x0, z0, this.opts.shade, undefined, { from: job.shadedRows, to });
      job.shadedRows = to;
      if (to < n) return false;
      // Never uploaded yet: the first upload sends the whole buffers, so the band ranges are moot.
      (terrain.getAttribute('color') as BufferAttribute).clearUpdateRanges();
      (terrain.getAttribute(GROUND_ATTRIBUTE) as BufferAttribute).clearUpdateRanges();
      terrain.computeBoundingSphere();
      job.stage = 1;
      return false;
    }
    switch (job.stage++) {
      case 1:
        job.trees = f.treeCells.map((c) => ({
          i: c.i,
          j: c.j,
          near: this.buildProps(c.near, 'trees'),
          far: this.buildProps(c.far, 'trees_far'),
        }));
        job.props = [this.buildProps(f.props, 'props'), ...job.trees.flatMap((c) => [c.near, c.far])].filter(
          (m) => m !== null,
        );
        return false;
      case 2: {
        const group = new Group();
        group.name = `chunk_${key}`;
        const terrain = new Mesh(job.terrain ?? undefined, this.opts.terrainMaterial);
        terrain.name = 'terrain';
        terrain.receiveShadow = true;
        group.add(terrain);
        if (f.scene) {
          f.scene.traverse((o) => {
            if (o instanceof Mesh) {
              const name = (o.material as Material).name;
              const shared = this.opts.materials[name];
              if (shared) {
                (o.material as Material).dispose();
                o.material = shared;
              }
              o.name = name;
            }
          });
          group.add(f.scene);
        }
        for (const m of job.props) group.add(m);
        group.traverse((o) => {
          if (o instanceof Mesh) {
            o.receiveShadow = true;
            o.castShadow = o.name === 'buildings' || o.name === 'props' || o.name === 'trees' || o.name === 'trees_far';
            if (o.name === 'buildings') o.layers.enable(BIG_CASTER_LAYER);
          }
        });
        group.updateMatrixWorld(true);
        group.matrixAutoUpdate = false;
        group.traverse((o) => (o.matrixAutoUpdate = false));
        job.group = group;
        return false;
      }
      default: {
        const group = job.group as Group;
        if (existing) this.unload(key);
        this.opts.root.add(group);
        this.live.set(key, {
          group,
          cx: f.entry.cx,
          cz: f.entry.cz,
          trees: job.trees,
          triangles: f.entry.triangles,
          fallback: f.fallback,
        });
        this.opts.onTerrainLoaded?.(key, f.tile, x0, z0);
        if (!f.fallback) this.opts.onChunkReady?.(key, group, f.nav, f.poles);
        return true;
      }
    }
  }

  /**
   * All prop instances of a chunk baked into one static mesh (merged off-thread by the chunk decoder). An
   * InstancedMesh per prop type would bake its instance count into the shader (three's uniform-array path), so every
   * streamed chunk compiled new programs and stalled.
   */
  private buildProps(merged: MergedProps | null, name: string): Mesh | null {
    const lib = this.opts.propLibrary;
    if (!lib || !merged) return null;
    const mesh = new Mesh(propsGeometry(merged), lib.material);
    mesh.name = name;
    return mesh;
  }

  /** Nav file URLs of the up to eight chunks around `entry`. */
  private neighbourNavUrls(entry: ChunkEntry): string[] {
    const out: string[] = [];
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const nav = (dx || dz) && this.entries.get(chunkKey(entry.cx + dx, entry.cz + dz))?.nav;
        if (nav) out.push(`${this.opts.baseUrl}/${nav}`);
      }
    return out;
  }

  /** Shows each live tree cell's full-detail or far trees by its distance from (x, z). */
  private switchTreeLod(x: number, z: number): void {
    const farFrom = this.treeFarFrom;
    if (farFrom === undefined) return;
    const n = this.opts.treeCells ?? 1;
    const s = this.opts.manifest.chunkSize / n;
    for (const { cx, cz, trees } of this.live.values()) {
      for (const c of trees) {
        const shadow = treesNear(cx * n + c.i, cz * n + c.j, s, x, z, this.treeShadowFrom);
        if (c.near) c.near.castShadow = shadow;
        if (!c.far) continue;
        c.far.castShadow = shadow;
        const near = treesNear(cx * n + c.i, cz * n + c.j, s, x, z, farFrom);
        if (c.near) c.near.visible = near;
        c.far.visible = !near;
      }
    }
  }

  private unload(key: string): void {
    const live = this.live.get(key);
    if (!live) return;
    this.opts.root.remove(live.group);
    disposeObject(live.group, { materials: true, keep: this.keepMaterials });
    this.live.delete(key);
    this.opts.onTerrainUnloaded?.(key);
    if (!live.fallback) this.opts.onChunkRemoved?.(key);
  }

  dispose(): void {
    this.disposed = true;
    for (const request of this.inflight.values()) request.abort(new Error('chunk manager disposed'));
    for (const key of Array.from(this.live.keys())) this.unload(key);
    for (const job of this.ready.splice(0)) this.discard(job);
    this.queued.clear();
    this.decoder.dispose();
  }
}

/** Position of `key` in the nearest-first wanted list; keys no longer wanted sort last. */
function wantRank(want: readonly string[], key: string): number {
  const i = want.indexOf(key);
  return i < 0 ? want.length : i;
}

/** Render geometry of merged prop arrays (also used for the median trees of the street dressing). */
export function propsGeometry(merged: MergedProps): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(merged.position, 3));
  geometry.setAttribute('normal', new BufferAttribute(merged.normal, 3));
  if (merged.color) geometry.setAttribute('color', new BufferAttribute(merged.color, 4));
  if (merged.facade) geometry.setAttribute('_facade', new BufferAttribute(merged.facade, 4));
  geometry.setIndex(new BufferAttribute(merged.index, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/** Float copies of a prop library mesh's attributes (the library is dequantised when loaded). */
function propSource(g: BufferGeometry): PropSource {
  const arr = (name: string): Float32Array | null => {
    const a = g.getAttribute(name) as BufferAttribute | undefined;
    return a ? Float32Array.from(a.array as ArrayLike<number>) : null;
  };
  const index = g.getIndex();
  const position = arr('position') ?? new Float32Array(0);
  return {
    position,
    normal: arr('normal') ?? new Float32Array(position.length),
    color: arr('color'),
    colorSize: (g.getAttribute('color') as BufferAttribute | undefined)?.itemSize ?? 4,
    facade: arr('_facade'),
    ...(isPropTree(g.userData['tree']) ? { tree: g.userData['tree'] } : {}),
    index: index
      ? Uint32Array.from(index.array as ArrayLike<number>)
      : Uint32Array.from({ length: position.length / 3 }, (_, i) => i),
  };
}

/** A library geometry's tree role, as the game puts it in `userData.tree`. */
function isPropTree(v: unknown): v is PropTree {
  if (typeof v !== 'object' || v === null || !('kind' in v)) return false;
  return v.kind === 'generic' || v.kind === 'species';
}
