import { BufferAttribute, Mesh, type BufferGeometry, type Group, type Material, type Object3D } from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { fetchBinary } from './fetchBinary';
import { DEFAULT_BACKOFF, RetryTracker, shouldWarn, type BackoffOptions } from './backoff';
import { disposeObject } from '../render/disposeObject';

/** The tile search reruns after the focus moves this far (metres). */
const SEARCH_MOVE_M = 4;
/** ... and at least this often (milliseconds), so a backed-off tile is retried on time. */
const SEARCH_INTERVAL_MS = 250;
/** LOD tile requests in flight at once (they share the connection with the chunks around the player). */
const MAX_INFLIGHT = 3;

export interface LodManagerOptions {
  readonly baseUrl: string;
  readonly tileSize: number;
  readonly chunkSize: number;
  readonly tiles: readonly string[];
  /** Coarser variant of (some) tiles under `${baseUrl}/${dir}`, drawn past `update`'s `coarseFrom`. */
  readonly coarse?: { readonly dir: string; readonly tiles: readonly string[] };
  readonly root: Group;
  /** Material whose shader hides vertices of chunks set in `object.userData.lodMask`. */
  readonly material: Material;
  readonly isChunkLoaded: (key: string) => boolean;
  /** Called once per loaded tile before it is drawn (e.g. to drop baked geometry replaced at runtime). */
  readonly onTileLoaded?: (key: string, object: Object3D) => void;
  /** Retry backoff for failed tile requests (default 1 s doubling to 30 s, +-20% jitter). */
  readonly retry?: BackoffOptions;
  /** Milliseconds a tile request may take before it fails and is retried (default 20 s). */
  readonly fetchTimeoutMs?: number;
  /** Millisecond clock (default `performance.now`); injected by tests. */
  readonly now?: () => number;
  /** Random source in [0, 1) for the retry jitter (default `Math.random`). */
  readonly random?: () => number;
}

interface LiveTile {
  readonly object: Object3D;
  readonly tx: number;
  readonly tz: number;
  /** The coarse variant is drawn. */
  readonly coarse: boolean;
  /** Keys of the tile's chunks, bit i of the mask = chunk i (built once, so the per-frame check allocates nothing). */
  readonly chunkKeys: readonly string[];
  /** Mask last written to the tile's meshes (−1 = never). */
  mask: number;
  /** Per mesh with a `_chunk` attribute, its triangles grouped by chunk, so a mask leaves loaded chunks undrawn. */
  readonly parts: readonly TilePart[];
}

interface TilePart {
  readonly geometry: BufferGeometry;
  readonly sorted: Uint32Array;
  readonly starts: Uint32Array;
}

/**
 * Tiles of side `tileSize` whose centre lies within `radius` of (x, z) and that `wanted` accepts, nearest first, so the
 * tiles around the player fill in before the horizon does.
 */
export function tilesNearestFirst(
  x: number,
  z: number,
  radius: number,
  tileSize: number,
  wanted: (key: string) => boolean,
): Array<{ key: string; tx: number; tz: number; d: number }> {
  const r = Math.ceil(radius / tileSize);
  const cx = Math.floor(x / tileSize);
  const cz = Math.floor(z / tileSize);
  const out: Array<{ key: string; tx: number; tz: number; d: number }> = [];
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      const tx = cx + dx;
      const tz = cz + dz;
      const d = Math.hypot((tx + 0.5) * tileSize - x, (tz + 0.5) * tileSize - z);
      const key = `${tx}_${tz}`;
      if (d <= radius && wanted(key)) out.push({ key, tx, tz, d });
    }
  }
  return out.sort((a, b) => a.d - b.d);
}

/**
 * The triangles of `index` grouped by chunk (`chunkOf` of each triangle's first vertex, in [0, chunks)), and where
 * each chunk's run starts (chunks + 1 entries, the last = the index length).
 */
export function groupByChunk(
  index: ArrayLike<number>,
  chunkOf: (vertex: number) => number,
  chunks: number,
): { sorted: Uint32Array; starts: Uint32Array } {
  const starts = new Uint32Array(chunks + 1);
  for (let t = 0; t + 2 < index.length; t += 3) {
    const c = chunkOf(index[t] ?? 0) + 1;
    starts[c] = (starts[c] ?? 0) + 3;
  }
  for (let i = 1; i <= chunks; i++) starts[i] = (starts[i] ?? 0) + (starts[i - 1] ?? 0);
  const cursor = starts.slice(0, chunks);
  const sorted = new Uint32Array(starts[chunks] ?? 0);
  for (let t = 0; t + 2 < index.length; t += 3) {
    const c = chunkOf(index[t] ?? 0);
    const at = cursor[c] ?? 0;
    sorted[at] = index[t] ?? 0;
    sorted[at + 1] = index[t + 1] ?? 0;
    sorted[at + 2] = index[t + 2] ?? 0;
    cursor[c] = at + 3;
  }
  return { sorted, starts };
}

/** Writes the runs of the chunks whose `mask` bit is clear into `out`; returns how many indices it wrote. */
export function unmaskedIndex(
  sorted: Uint32Array,
  starts: Uint32Array,
  mask: number,
  out: { set(a: ArrayLike<number>, offset: number): void },
): number {
  let n = 0;
  for (let i = 0; i + 1 < starts.length; i++) {
    if (Math.floor(mask / 2 ** i) % 2 === 1) continue;
    const run = sorted.subarray(starts[i], starts[i + 1]);
    out.set(run, n);
    n += run.length;
  }
  return n;
}

/** Swap margin around `coarseFrom` (fraction), so a tile on the boundary does not reload back and forth. */
const COARSE_HYSTERESIS = 0.1;

/** Whether a tile whose centre is `d` from the focus should draw its coarse variant (`current` = what it draws now). */
export function wantsCoarse(current: boolean | null, d: number, coarseFrom: number): boolean {
  if (current === null) return d > coarseFrom;
  return d > coarseFrom * (current ? 1 - COARSE_HYSTERESIS : 1 + COARSE_HYSTERESIS);
}

/**
 * Low-detail city tiles (1 km) drawn out to the LOD radius so distant districts are never empty.
 * Per tile, a 16-bit mask tells the shader which of its 4 × 4 chunks are currently drawn at full detail.
 */
export class LodManager {
  private readonly available: Set<string>;
  private readonly coarseAvailable: Set<string>;
  private readonly live = new Map<string, LiveTile>();
  private readonly inflight = new Set<string>();
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private readonly perSide: number;
  private readonly failed: RetryTracker;
  /** Where, with what radius and with how many loads running the tile search last ran (see `needsSearch`). */
  private searchX = Number.NaN;
  private searchZ = Number.NaN;
  private searchRadius = Number.NaN;
  private searchInflight = 0;
  private searchAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly opts: LodManagerOptions) {
    this.available = new Set(opts.tiles);
    this.coarseAvailable = new Set(opts.coarse?.tiles);
    this.perSide = Math.round(opts.tileSize / opts.chunkSize);
    this.failed = new RetryTracker(
      opts.retry ?? DEFAULT_BACKOFF,
      opts.now ?? (() => performance.now()),
      opts.random ?? Math.random,
    );
  }

  get loadedCount(): number {
    return this.live.size;
  }

  /**
   * The search for tiles to load builds a key per tile in range, so it only runs when its answer can have changed:
   * the focus moved a few metres, the radius changed, a running load finished (a free slot), or a retry may be due.
   */
  private needsSearch(x: number, z: number, radius: number, now: number): boolean {
    return (
      Math.abs(x - this.searchX) >= SEARCH_MOVE_M ||
      Math.abs(z - this.searchZ) >= SEARCH_MOVE_M ||
      radius !== this.searchRadius ||
      this.inflight.size < this.searchInflight ||
      now - this.searchAt >= SEARCH_INTERVAL_MS
    );
  }

  /** Tiles whose centre lies past `coarseFrom` draw their coarse variant when the bake has one. */
  update(x: number, z: number, radius: number, coarseFrom = Number.POSITIVE_INFINITY): void {
    const s = this.opts.tileSize;
    const now = performance.now();
    if (this.needsSearch(x, z, radius, now)) {
      this.searchX = x;
      this.searchZ = z;
      this.searchRadius = radius;
      this.searchAt = now;
      const todo = tilesNearestFirst(x, z, radius, s, (key) => {
        if (!this.available.has(key) || this.live.has(key) || this.inflight.has(key)) return false;
        return !this.failed.isBlocked(key);
      });
      for (const t of todo) {
        if (this.inflight.size >= MAX_INFLIGHT) break;
        void this.load(t.key, t.tx, t.tz, this.coarseAvailable.has(t.key) && wantsCoarse(null, t.d, coarseFrom));
      }
      this.searchInflight = this.inflight.size;
    }
    for (const [key, tile] of this.live) {
      const d = Math.hypot((tile.tx + 0.5) * s - x, (tile.tz + 0.5) * s - z);
      if (d > radius * 1.25) {
        this.drop(key, tile);
        continue;
      }
      // The current variant stays drawn until the other one has loaded (load swaps them).
      const coarse = this.coarseAvailable.has(key) && wantsCoarse(tile.coarse, d, coarseFrom);
      if (
        coarse !== tile.coarse &&
        !this.inflight.has(key) &&
        this.inflight.size < MAX_INFLIGHT &&
        !this.failed.isBlocked(key)
      )
        void this.load(key, tile.tx, tile.tz, coarse);
      // Hide chunks that are drawn at full detail.
      let mask = 0;
      for (let i = 0; i < tile.chunkKeys.length; i++) {
        if (this.opts.isChunkLoaded(tile.chunkKeys[i] as string)) mask += 2 ** i;
      }
      if (mask === tile.mask) continue;
      tile.mask = mask;
      tile.object.visible = mask !== 2 ** (this.perSide * this.perSide) - 1;
      tile.object.traverse((o) => (o.userData['lodMask'] = mask));
      // The shader mask only collapses vertices; trimming the index keeps those triangles out of the draw entirely.
      for (const p of tile.parts) {
        const index = p.geometry.getIndex();
        if (!index) continue;
        const n = unmaskedIndex(p.sorted, p.starts, mask, index.array);
        p.geometry.setDrawRange(0, n);
        index.clearUpdateRanges();
        index.addUpdateRange(0, n);
        index.needsUpdate = true;
      }
    }
  }

  private drop(key: string, tile: LiveTile): void {
    this.opts.root.remove(tile.object);
    disposeObject(tile.object, { materials: false });
    this.live.delete(key);
  }

  private async load(key: string, tx: number, tz: number, coarse: boolean): Promise<void> {
    this.inflight.add(key);
    try {
      const dir = coarse && this.opts.coarse ? this.opts.coarse.dir : 'lod';
      const gltf = await this.loader.parseAsync(
        await fetchBinary(`${this.opts.baseUrl}/${dir}/${key}.glbz`, this.opts.fetchTimeoutMs),
        '',
      );
      gltf.scene.traverse((o) => {
        if (o instanceof Mesh) {
          (o.material as Material).dispose();
          o.material = this.opts.material;
          o.castShadow = false;
          o.receiveShadow = true;
          o.userData['lodMask'] = 0;
        }
      });
      gltf.scene.updateMatrixWorld(true);
      // Swapping variants: the old one leaves first, so its 'removed' listeners run before the new tile registers.
      const old = this.live.get(key);
      if (old) this.drop(key, old);
      this.opts.onTileLoaded?.(key, gltf.scene);
      const chunks = this.perSide * this.perSide;
      const parts: TilePart[] = [];
      gltf.scene.traverse((o) => {
        const index = o instanceof Mesh ? (o.geometry as BufferGeometry).getIndex() : null;
        const chunk = o instanceof Mesh ? (o.geometry as BufferGeometry).getAttribute('_chunk') : undefined;
        if (!(o instanceof Mesh) || !index || !chunk) return;
        const geometry = o.geometry as BufferGeometry;
        const chunkOf = (v: number): number => Math.min(chunks - 1, Math.max(0, Math.round(chunk.getX(v) * 16)));
        const { sorted, starts } = groupByChunk(index.array, chunkOf, chunks);
        const vertices = geometry.getAttribute('position').count;
        geometry.setIndex(new BufferAttribute(vertices < 65536 ? Uint16Array.from(sorted) : sorted.slice(), 1));
        parts.push({ geometry, sorted, starts });
      });
      this.opts.root.add(gltf.scene);
      const chunkKeys: string[] = [];
      for (let lz = 0; lz < this.perSide; lz++) {
        for (let lx = 0; lx < this.perSide; lx++) chunkKeys.push(`${tx * this.perSide + lx}_${tz * this.perSide + lz}`);
      }
      this.live.set(key, { object: gltf.scene, tx, tz, coarse, chunkKeys, mask: -1, parts });
      this.failed.clear(key);
    } catch (err) {
      const count = this.failed.fail(key);
      if (shouldWarn(count)) console.warn(`LOD tile ${key} failed (${count}x)`, err);
    } finally {
      this.inflight.delete(key);
    }
  }
}
