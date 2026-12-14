import { describe, expect, it } from 'vitest';
import { Group, MeshStandardMaterial } from 'three/webgpu';
import { ChunkManager, requestScore, type PrefetchOptions } from '../../src/engine/streaming/ChunkManager';
import { chunkKey, type TerrainTile } from '../../src/engine/streaming/ChunkFormat';
import type { ChunkDecoderLike } from '../../src/engine/streaming/ChunkDecoder';
import type { ChunkJob, ChunkJobResult } from '../../src/engine/streaming/chunkDecode';
import type { ChunkEntry, WorldManifest } from '../../src/engine/streaming/Manifest';
import { terrainGridArrays } from '../../src/engine/render/terrainGrid';
import { STREAMING } from '../../src/content/streaming';

const SIZE = 100;

function manifest(nx: number, nz: number): WorldManifest {
  const chunks: ChunkEntry[] = [];
  for (let cz = 0; cz < nz; cz++)
    for (let cx = 0; cx < nx; cx++)
      chunks.push({
        cx,
        cz,
        terrain: `${cx}_${cz}.trnz`,
        mesh: null,
        props: null,
        nav: null,
        buildings: 0,
        roads: 0,
        triangles: 0,
        bytes: 0,
      });
  return {
    version: 2,
    name: 'sim',
    generatedAt: '',
    origin: { lat: 0, lon: 0, elevation: 0 },
    bbox: { minLat: 0, minLon: 0, maxLat: 1, maxLon: 1 },
    chunkSize: SIZE,
    terrainCell: SIZE / 2,
    bounds: { minX: 0, minZ: 0, maxX: nx * SIZE, maxZ: nz * SIZE },
    far: { file: 'far.binz', radius: 1000, cell: 125 },
    chunks,
    propLibrary: 'props.glbz',
    lod: { tileSize: 1000, tiles: [] },
    propTypes: [],
    sources: [],
    attribution: ['sim'],
  };
}

/** Decoder on the sim clock: each job settles `latencyMs` after it was asked for, or rejects when aborted. */
class SimDecoder implements ChunkDecoderLike {
  private readonly jobs: Array<{ due: number; job: ChunkJob; resolve: (r: ChunkJobResult) => void }> = [];
  requested = 0;
  cancelled = 0;
  constructor(
    private readonly clock: { t: number },
    private readonly latencyMs: number,
  ) {}
  decode(job: ChunkJob, signal?: AbortSignal): Promise<ChunkJobResult> {
    this.requested++;
    return new Promise((resolve, reject) => {
      const entry = { due: this.clock.t + this.latencyMs, job, resolve };
      this.jobs.push(entry);
      signal?.addEventListener('abort', () => {
        this.cancelled++;
        this.jobs.splice(this.jobs.indexOf(entry), 1);
        reject(new Error('cancelled'));
      });
    });
  }
  tick(): void {
    for (const j of this.jobs.filter((j) => j.due <= this.clock.t)) {
      this.jobs.splice(this.jobs.indexOf(j), 1);
      const tile: TerrainTile = { n: 3, cell: SIZE / 2, heights: new Float32Array(9), ground: new Uint8Array(9) };
      j.resolve({
        tile,
        grid: terrainGridArrays(tile, j.job.x0, j.job.z0),
        props: null,
        poles: new Float32Array(0),
        treeCells: [],
        nav: null,
        mesh: null,
      });
    }
  }
  dispose(): void {}
}

interface SimResult {
  /** Frames where a chunk within 150 m ahead of the car was missing. */
  readonly aheadMissingFrames: number;
  /** Frames where the chunk under the car was missing. */
  readonly underMissingFrames: number;
  readonly requested: number;
  readonly cancelled: number;
}

/** Drives east at `speed` m/s for `seconds` at 60 fps along a 40 x 7 chunk strip, radius 300 m. */
async function drive(prefetch: PrefetchOptions | undefined, speed: number, seconds: number): Promise<SimResult> {
  const clock = { t: 0 };
  const decoder = new SimDecoder(clock, 500);
  const mgr = new ChunkManager({
    baseUrl: '',
    manifest: manifest(40, 7),
    root: new Group(),
    shade: () => undefined,
    terrainMaterial: new MeshStandardMaterial(),
    materials: {},
    decoder,
    now: () => clock.t,
    maxConcurrent: 4,
    frameBudgetMs: 10_000,
    attachPerFrame: 1,
    ...(prefetch ? { prefetch } : {}),
  });
  let ahead = 0;
  let under = 0;
  const z = 350;
  for (let f = 0; f < seconds * 60; f++) {
    clock.t = (f * 1000) / 60;
    const x = 150 + (speed * f) / 60;
    decoder.tick();
    await new Promise((r) => setImmediate(r));
    mgr.update(x, z, 300, { x: 1, z: 0 });
    if (!mgr.isLoaded(chunkKey(Math.floor(x / SIZE), 3))) under++;
    for (let d = 0; d <= 150; d += SIZE / 2) {
      if (!mgr.isLoaded(chunkKey(Math.floor((x + d) / SIZE), 3))) {
        ahead++;
        break;
      }
    }
  }
  mgr.dispose();
  return {
    aheadMissingFrames: ahead,
    underMissingFrames: under,
    requested: decoder.requested,
    cancelled: decoder.cancelled,
  };
}

describe('streaming scheduler sim', () => {
  it('ranks chunks ahead of the travel direction before equally near ones behind', () => {
    const ahead = requestScore(200, 0, 0, 0, 90, 0, 1, 0, 0.6);
    const behind = requestScore(-200, 0, 0, 0, 90, 0, 1, 0, 0.6);
    expect(ahead).toBeLessThan(behind);
    // Standing still with no direction: plain distance order.
    expect(requestScore(100, 0, 0, 0, 0, 0, 0, 0, 0.6)).toBeLessThan(requestScore(0, 150, 0, 0, 0, 0, 0, 0, 0.6));
  });

  it('driving fast: lead + view prefetch leaves fewer holes ahead than nearest-first, and cancels what fell behind', async () => {
    const speed = 30; // 108 km/h
    const plain = await drive(undefined, speed, 25);
    const smart = await drive(STREAMING.prefetch, speed, 25);
    console.info('sim nearest-first', plain, '| prefetch', smart);
    expect(smart.aheadMissingFrames).toBeLessThan(plain.aheadMissingFrames);
    expect(smart.underMissingFrames).toBeLessThanOrEqual(plain.underMissingFrames);
    expect(smart.cancelled + plain.cancelled).toBeGreaterThan(0);
  });
});
