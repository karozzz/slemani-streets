import { terrainGridArrays, type TerrainGridArrays } from '../render/terrainGrid';
import { decodeNav, type NavData } from '../nav/NavData';
import { decodeProps, decodeTerrainTile, type PropRecord, type TerrainTile } from './ChunkFormat';
import { fetchBinary } from './fetchBinary';
import { assignTreeSpecies, splitTreeRecords, treeCellIndex } from './treeSpecies';
import {
  clearPropRecords,
  mergePropInstances,
  type MergedProps,
  type PropClearing,
  type PropSource,
} from './mergeProps';

/** Raw (already inflated) files of one chunk plus what is needed to turn them into render-ready arrays. */
export interface ChunkDecodeInput {
  readonly terrain: ArrayBuffer;
  readonly props: ArrayBuffer | null;
  readonly nav: ArrayBuffer | null;
  /** Nav files of the neighbouring chunks, read only for the species pick of trees near the border. */
  readonly neighbourNavs?: readonly ArrayBuffer[];
  readonly x0: number;
  readonly z0: number;
  readonly propSources: ReadonlyArray<PropSource | null>;
  /** Areas where prop instances are dropped (landmarks with `clearProps`). */
  readonly propClearings?: readonly PropClearing[];
  /** Tree cells per chunk side and their side in metres (default one cell for the whole chunk). */
  readonly treeGrid?: TreeGrid | undefined;
}

export interface TreeGrid {
  readonly n: number;
  readonly cell: number;
}

/** Trees of one tree cell (i, j) of a chunk: full detail and as far meshes (null without any). */
export interface TreeCellArrays {
  readonly i: number;
  readonly j: number;
  readonly near: MergedProps | null;
  readonly far: MergedProps | null;
}

/** Plain, transferable data for one chunk: nothing here references three.js or class instances. */
export interface ChunkDecodeResult {
  readonly tile: TerrainTile;
  readonly grid: TerrainGridArrays;
  /** Non-tree props. */
  readonly props: MergedProps | null;
  /** Non-empty tree cells, each with its trees at full detail and as cheap far meshes. */
  readonly treeCells: readonly TreeCellArrays[];
  /** Lamp and full-detail tree instances for colliders: world x, y, z, scale, prop type (stride 5). */
  readonly poles: Float32Array;
  readonly nav: NavData | null;
}

/** Decodes a chunk's terrain tile, builds its terrain grid arrays, merges its props and decodes its nav data. */
export function decodeChunkPayload(input: ChunkDecodeInput): ChunkDecodeResult {
  const tile = decodeTerrainTile(input.terrain);
  const grid = terrainGridArrays(tile, input.x0, input.z0);
  const records = input.props
    ? clearPropRecords(decodeProps(input.props), input.propClearings ?? [], input.x0, input.z0)
    : [];
  const nav = input.nav ? decodeNav(input.nav) : null;
  const navs = [...(nav ? [nav] : []), ...(input.neighbourNavs ?? []).map(decodeNav)];
  const typed = assignTreeSpecies(records, navs, input.propSources, input.x0, input.z0);
  const split = splitTreeRecords(typed, input.propSources);
  const merge = (rs: readonly PropRecord[] | null): MergedProps | null =>
    rs && rs.length > 0 ? mergePropInstances(input.propSources, rs, input.x0, input.z0) : null;
  const { n, cell } = input.treeGrid ?? { n: 1, cell: Infinity };
  const near: PropRecord[][] = Array.from({ length: n * n }, () => []);
  const far: PropRecord[][] = Array.from({ length: n * n }, () => []);
  for (const r of split.trees) near[treeCellIndex(r.x, r.z, cell, n)]?.push(r);
  for (const r of split.treesFar ?? []) far[treeCellIndex(r.x, r.z, cell, n)]?.push(r);
  const treeCells: TreeCellArrays[] = [];
  for (let k = 0; k < n * n; k++) {
    const c = { i: k % n, j: Math.floor(k / n), near: merge(near[k] ?? null), far: merge(far[k] ?? null) };
    if (c.near || c.far) treeCells.push(c);
  }
  const poles: number[] = [];
  for (const r of [...split.props, ...split.trees]) {
    if (input.propSources[r.type]) poles.push(input.x0 + r.x, r.y, input.z0 + r.z, r.scale, r.type);
  }
  return { tile, grid, props: merge(split.props), treeCells, poles: Float32Array.from(poles), nav };
}

/** URLs of a chunk's files (absent files are null). */
export interface ChunkUrls {
  readonly terrain: string;
  readonly mesh: string | null;
  readonly props: string | null;
  readonly nav: string | null;
  /** Nav files of the existing neighbour chunks (tree species pick across the border). */
  readonly neighbourNavs?: readonly string[];
}

/** One chunk to fetch and decode; `x0`, `z0` is the chunk origin in world metres. */
export interface ChunkJob {
  readonly urls: ChunkUrls;
  readonly x0: number;
  readonly z0: number;
  /** Per-file request timeout in milliseconds (default `DEFAULT_FETCH_TIMEOUT_MS`). */
  readonly timeoutMs?: number | undefined;
  readonly treeGrid?: TreeGrid | undefined;
}

/** Decoded chunk plus the glTF bytes, which stay raw because GLTFLoader runs on the main thread. */
export interface ChunkJobResult extends ChunkDecodeResult {
  readonly mesh: ArrayBuffer | null;
}

const warnedNeighbourNavs = new Set<string>();

function warnNeighbourNav(url: string, err: unknown): null {
  if (!warnedNeighbourNavs.has(url)) {
    warnedNeighbourNavs.add(url);
    console.warn(`[chunks] neighbour nav ${url} failed; trees pick species without it`, err);
  }
  return null;
}

/** Fetches a chunk's files and decodes them; runs in the chunk worker, or inline where workers are unavailable. */
export async function runChunkJob(
  job: ChunkJob,
  propSources: ReadonlyArray<PropSource | null>,
  propClearings: readonly PropClearing[] = [],
  signal?: AbortSignal,
): Promise<ChunkJobResult> {
  const { urls } = job;
  const get = (u: string): Promise<ArrayBuffer> => fetchBinary(u, job.timeoutMs, signal);
  const [terrain, mesh, props, nav, neighbourNavs] = await Promise.all([
    get(urls.terrain),
    urls.mesh ? get(urls.mesh) : null,
    urls.props ? get(urls.props) : null,
    urls.nav ? get(urls.nav) : null,
    // A neighbour's nav only steers the tree species pick across the border: a failed one must not fail this chunk.
    Promise.all((urls.neighbourNavs ?? []).map((u) => get(u).catch((err: unknown) => warnNeighbourNav(u, err)))),
  ]);
  signal?.throwIfAborted();
  const decoded = decodeChunkPayload({
    terrain,
    props,
    nav,
    neighbourNavs: neighbourNavs.filter((b): b is ArrayBuffer => b !== null),
    x0: job.x0,
    z0: job.z0,
    propSources,
    propClearings,
    treeGrid: job.treeGrid,
  });
  return { ...decoded, mesh };
}

/** Every distinct ArrayBuffer a result owns, for a postMessage transfer list. */
export function resultTransferables(result: ChunkDecodeResult & { readonly mesh?: ArrayBuffer | null }): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const add = (a: ArrayBufferView | null | undefined): void => {
    if (a) buffers.add(a.buffer as ArrayBuffer);
  };
  add(result.tile.heights);
  add(result.tile.ground);
  add(result.grid.position);
  add(result.grid.normal);
  add(result.grid.index);
  for (const m of [result.props, ...result.treeCells.flatMap((c) => [c.near, c.far])]) {
    if (!m) continue;
    add(m.position);
    add(m.normal);
    add(m.color);
    add(m.facade);
    add(m.index);
  }
  add(result.poles);
  add(result.nav?.points);
  if (result.mesh) buffers.add(result.mesh);
  return Array.from(buffers);
}
