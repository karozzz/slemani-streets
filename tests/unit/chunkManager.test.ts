import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Group, MeshStandardMaterial } from 'three/webgpu';
import { ChunkManager, type ChunkManagerOptions } from '../../src/engine/streaming/ChunkManager';
import { encodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat';
import type { ChunkEntry, WorldManifest } from '../../src/engine/streaming/Manifest';
import type { ChunkDecoderLike } from '../../src/engine/streaming/ChunkDecoder';
import type { ChunkJobResult } from '../../src/engine/streaming/chunkDecode';

const fetchMock = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../../src/engine/streaming/fetchBinary', () => ({
  fetchBinary: (url: string): Promise<ArrayBuffer> => fetchMock.fn(url) as Promise<ArrayBuffer>,
}));

const SIZE = 100;
const BASE = '/city';

function tile(n = 3): TerrainTile {
  return { n, cell: SIZE / (n - 1), heights: new Float32Array(n * n), ground: new Uint8Array(n * n) };
}

function manifest(): WorldManifest {
  const chunks: ChunkEntry[] = [];
  for (let cz = 0; cz < 2; cz++) {
    for (let cx = 0; cx < 2; cx++) {
      chunks.push({
        cx,
        cz,
        terrain: `chunks/${cx}_${cz}.trnz`,
        mesh: null,
        props: null,
        nav: null,
        buildings: 0,
        roads: 0,
        triangles: 0,
        bytes: 0,
      });
    }
  }
  return {
    version: 2,
    name: 'test',
    generatedAt: '',
    origin: { lat: 0, lon: 0, elevation: 0 },
    bbox: { minLat: 0, minLon: 0, maxLat: 1, maxLon: 1 },
    chunkSize: SIZE,
    terrainCell: SIZE / 2,
    bounds: { minX: 0, minZ: 0, maxX: 2 * SIZE, maxZ: 2 * SIZE },
    far: { file: 'far.binz', radius: 1000, cell: 125 },
    chunks,
    propLibrary: 'props.glbz',
    lod: { tileSize: 1000, tiles: [] },
    propTypes: [],
    sources: [],
    attribution: ['test'],
  };
}

function encoded(): ArrayBuffer {
  return encodeTerrainTile(tile()).buffer as ArrayBuffer;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

interface Harness {
  readonly mgr: ChunkManager;
  readonly events: string[];
  readonly clock: { t: number };
  readonly calls: Map<string, number>;
}

function setup(
  extra: Partial<ChunkManagerOptions> = {},
  fail: (url: string, call: number) => boolean = () => false,
): Harness {
  const calls = new Map<string, number>();
  fetchMock.fn.mockImplementation((url: string) => {
    const n = (calls.get(url) ?? 0) + 1;
    calls.set(url, n);
    return fail(url, n) ? Promise.reject(new Error(`${url}: HTTP 503`)) : Promise.resolve(encoded());
  });
  const events: string[] = [];
  const clock = { t: 0 };
  const mgr = new ChunkManager({
    baseUrl: BASE,
    manifest: manifest(),
    root: new Group(),
    shade: () => undefined,
    terrainMaterial: new MeshStandardMaterial(),
    materials: {},
    now: () => clock.t,
    random: () => 0.5,
    onTerrainLoaded: (key) => events.push(`terrain+${key}`),
    onTerrainUnloaded: (key) => events.push(`terrain-${key}`),
    onChunkReady: (key) => events.push(`ready+${key}`),
    onChunkRemoved: (key) => events.push(`ready-${key}`),
    ...extra,
  });
  return { mgr, events, clock, calls };
}

beforeEach(() => {
  fetchMock.fn.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

/** One game frame: `update`, then let pending fetches resolve. */
async function frame(mgr: ChunkManager, x = SIZE, z = SIZE): Promise<void> {
  mgr.update(x, z, 500);
  await flush();
}

/** A budget large enough that one `update` finishes every staged build. */
const GENEROUS = { frameBudgetMs: 10_000 };

describe('ChunkManager dedup', () => {
  it('fetches each URL once while jobs wait for the build budget', async () => {
    const { mgr, calls } = setup({ frameBudgetMs: 0 });
    for (let i = 0; i < 40; i++) await frame(mgr);
    expect(calls.size).toBe(4);
    for (const n of calls.values()) expect(n).toBe(1);
    expect(mgr.stats.loaded).toBe(4);
    expect(mgr.stats.pending).toBe(0);
  });

  it('keeps parsed jobs out of the fetch path for the ten frames they wait', async () => {
    const { mgr, calls } = setup({ frameBudgetMs: 0 });
    await frame(mgr);
    for (let i = 0; i < 10; i++) mgr.update(SIZE, SIZE, 500);
    expect(mgr.stats.pending).toBeGreaterThan(0);
    for (const n of calls.values()) expect(n).toBe(1);
  });

  it('counts queued jobs as pending and never exceeds the wanted count', async () => {
    const { mgr } = setup({ frameBudgetMs: 0 });
    const wanted = mgr.wanted(SIZE, SIZE, 500).length;
    expect(wanted).toBe(4);
    let max = 0;
    for (let i = 0; i < 40; i++) {
      mgr.update(SIZE, SIZE, 500);
      max = Math.max(max, mgr.stats.pending);
      await flush();
      max = Math.max(max, mgr.stats.pending);
    }
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(wanted);
    expect(mgr.stats.pending).toBe(0);
  });

  it('builds the nearest chunk first, whatever order the files arrive in', async () => {
    const { mgr, events } = setup({ frameBudgetMs: 0 });
    const encodedTile = encoded();
    fetchMock.fn.mockImplementation((url: string) =>
      url.endsWith('0_0.trnz')
        ? new Promise((resolve) => setTimeout(() => resolve(encodedTile), 5))
        : Promise.resolve(encodedTile),
    );
    mgr.update(10, 10, 500);
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (let i = 0; i < 40 && !events.some((e) => e.startsWith('ready+')); i++) mgr.update(10, 10, 500);
    expect(events.filter((e) => e.startsWith('ready+'))[0]).toBe('ready+0_0');
  });

  it('drops parsed jobs of chunks that left the ring and frees their slot', async () => {
    const { mgr } = setup({ frameBudgetMs: 0 });
    await frame(mgr);
    expect(mgr.stats.pending).toBeGreaterThan(0);
    mgr.update(100_000, 100_000, 500);
    expect(mgr.stats.pending).toBe(0);
    expect(mgr.stats.loaded).toBe(0);
  });

  it('aborts requests whose chunk left the ring, without counting a failure or retrying', async () => {
    const signals: AbortSignal[] = [];
    const decoder: ChunkDecoderLike = {
      decode: (_job, signal) =>
        new Promise<ChunkJobResult>((_resolve, reject) => {
          if (signal) signals.push(signal);
          signal?.addEventListener('abort', () => reject(new Error('cancelled')));
        }),
      dispose: () => undefined,
    };
    const { mgr } = setup({ decoder });
    mgr.update(SIZE, SIZE, 500);
    expect(signals).toHaveLength(4);
    mgr.update(100_000, 100_000, 500);
    await flush();
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(mgr.stats).toMatchObject({ pending: 0, failed: 0 });
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
  });

  it('hands at most `attachLimit` chunks to the scene per frame', async () => {
    const { mgr } = setup({ ...GENEROUS, attachPerFrame: 1 });
    await frame(mgr);
    mgr.update(SIZE, SIZE, 500);
    expect(mgr.stats.loaded).toBe(1);
    mgr.attachLimit = Infinity;
    mgr.update(SIZE, SIZE, 500);
    expect(mgr.stats.loaded).toBe(4);
  });
});

describe('ChunkManager retry', () => {
  it('retries a failing chunk with backoff and loads it once it succeeds', async () => {
    const { mgr, clock, calls } = setup(GENEROUS, (url, call) => url.endsWith('0_0.trnz') && call <= 2);
    const url = `${BASE}/chunks/0_0.trnz`;
    await frame(mgr);
    expect(calls.get(url)).toBe(1);
    expect(mgr.isLoaded('0_0')).toBe(false);
    expect(mgr.stats.failed).toBe(1);

    clock.t = 999;
    await frame(mgr);
    expect(calls.get(url)).toBe(1);

    clock.t = 1000;
    await frame(mgr);
    expect(calls.get(url)).toBe(2);

    clock.t = 2999;
    await frame(mgr);
    expect(calls.get(url)).toBe(2);

    clock.t = 3000;
    await frame(mgr);
    await frame(mgr);
    expect(calls.get(url)).toBe(3);
    expect(mgr.isLoaded('0_0')).toBe(true);
    expect(mgr.isFallback('0_0')).toBe(false);
    expect(mgr.stats.failed).toBe(0);
  });

  it('warns on the first failure only, not on every retry', async () => {
    const { mgr, clock } = setup(GENEROUS, (url) => url.endsWith('0_0.trnz'));
    for (let i = 0; i < 4; i++) {
      clock.t = i * 100_000;
      await frame(mgr);
    }
    expect(vi.mocked(console.warn).mock.calls.length).toBe(1);
  });

  it('keeps retrying forever with a capped interval', async () => {
    const { mgr, clock, calls } = setup(GENEROUS, (url) => url.endsWith('0_0.trnz'));
    for (let i = 0; i < 12; i++) {
      clock.t += 40_000;
      await frame(mgr);
    }
    expect(calls.get(`${BASE}/chunks/0_0.trnz`)).toBe(12);
    expect(mgr.isLoaded('0_0')).toBe(false);
  });
});

describe('ChunkManager greybox fallback', () => {
  it('stands in after repeated failures, keeps retrying and swaps in the real chunk', async () => {
    let broken = true;
    const { mgr, clock, events } = setup(
      { ...GENEROUS, fallbackAfter: 3, fallbackTile: () => tile(3) },
      (url) => url.endsWith('0_0.trnz') && broken,
    );
    const step = async (t: number): Promise<void> => {
      clock.t = t;
      await frame(mgr);
      await frame(mgr);
    };
    await step(0);
    await step(1000);
    expect(mgr.isLoaded('0_0')).toBe(false);
    await step(3000);
    expect(mgr.isLoaded('0_0')).toBe(true);
    expect(mgr.isFallback('0_0')).toBe(true);
    expect(mgr.stats.failed).toBe(1);
    expect(events).toContain('terrain+0_0');
    expect(events).not.toContain('ready+0_0');

    await step(3000 + 4000 + 1);
    expect(mgr.isFallback('0_0')).toBe(true);

    broken = false;
    await step(60_000);
    expect(mgr.isLoaded('0_0')).toBe(true);
    expect(mgr.isFallback('0_0')).toBe(false);
    expect(mgr.stats.failed).toBe(0);
    const own = events.filter((e) => e.endsWith('0_0'));
    expect(own).toEqual(['terrain+0_0', 'terrain-0_0', 'terrain+0_0', 'ready+0_0']);
  });

  it('never reports the fallback as removed (no real chunk was ever ready)', async () => {
    const { mgr, events } = setup({ ...GENEROUS, fallbackAfter: 1, fallbackTile: () => tile(3) }, (url) =>
      url.endsWith('0_0.trnz'),
    );
    await frame(mgr);
    await frame(mgr);
    expect(mgr.isFallback('0_0')).toBe(true);
    await frame(mgr, 100_000, 100_000);
    expect(mgr.isLoaded('0_0')).toBe(false);
    expect(events).toContain('terrain-0_0');
    expect(events).not.toContain('ready-0_0');
  });

  it('does not build a fallback without a tile source', async () => {
    const { mgr, clock } = setup({ ...GENEROUS, fallbackAfter: 1 }, (url) => url.endsWith('0_0.trnz'));
    await frame(mgr);
    clock.t = 5000;
    await frame(mgr);
    expect(mgr.isLoaded('0_0')).toBe(false);
  });
});

describe('ChunkManager request timeout', () => {
  it('hands the configured timeout to the decoder with every job', async () => {
    const timeouts: Array<number | undefined> = [];
    const decoder: ChunkDecoderLike = {
      decode: (job) => {
        timeouts.push(job.timeoutMs);
        return new Promise<ChunkJobResult>(() => undefined);
      },
      dispose: () => undefined,
    };
    const { mgr } = setup({ decoder, fetchTimeoutMs: 1234 });
    mgr.update(SIZE, SIZE, 500);
    expect(timeouts.length).toBeGreaterThan(0);
    expect(timeouts.every((t) => t === 1234)).toBe(true);
  });

  it('treats a timed-out request like any failure: backs off, retries and falls back to greybox', async () => {
    const attempts = new Map<string, number>();
    const decoder: ChunkDecoderLike = {
      decode: (job) => {
        attempts.set(job.urls.terrain, (attempts.get(job.urls.terrain) ?? 0) + 1);
        return Promise.reject(new Error(`${job.urls.terrain}: no response after ${job.timeoutMs} ms`));
      },
      dispose: () => undefined,
    };
    const { mgr, clock } = setup({
      ...GENEROUS,
      decoder,
      fetchTimeoutMs: 50,
      fallbackAfter: 2,
      fallbackTile: () => tile(3),
    });
    await frame(mgr);
    expect(mgr.isLoaded('0_0')).toBe(false);
    expect(mgr.stats.failed).toBeGreaterThan(0);
    clock.t = 60_000;
    await frame(mgr);
    clock.t = 120_000;
    await frame(mgr);
    expect(attempts.get(`${BASE}/chunks/0_0.trnz`)).toBeGreaterThanOrEqual(2);
    expect(mgr.isLoaded('0_0')).toBe(true);
    expect(mgr.isFallback('0_0')).toBe(true);
  });
});

describe('ChunkManager dispose', () => {
  it('drops chunks still decoding when disposed: no failure warning, no fallback queued', async () => {
    const waiting: Array<(e: Error) => void> = [];
    const decoder: ChunkDecoderLike = {
      decode: () => new Promise<ChunkJobResult>((_resolve, reject) => waiting.push(reject)),
      dispose: () => {
        for (const reject of waiting.splice(0)) reject(new Error('chunk decoder disposed'));
      },
    };
    const { mgr } = setup({ ...GENEROUS, decoder, fallbackAfter: 1, fallbackTile: () => tile(3) });
    mgr.update(SIZE, SIZE, 500);
    expect(waiting.length).toBeGreaterThan(0);
    mgr.dispose();
    await flush();
    expect(vi.mocked(console.warn)).not.toHaveBeenCalled();
    expect(mgr.stats.pending).toBe(0);
    expect(mgr.stats.failed).toBe(0);
  });
});

describe('ChunkManager banded terrain shading', () => {
  it('shades a chunk a few rows per build step and finishes with every vertex shaded once', async () => {
    const rows: number[] = [];
    let perUpdate = 0;
    const maxPerUpdate: number[] = [];
    const { mgr } = setup({
      frameBudgetMs: 0,
      shadeRowsPerStep: 1,
      shade: (_x, z) => {
        rows.push(z);
        perUpdate++;
      },
    });
    for (let i = 0; i < 60 && mgr.stats.loaded < 4; i++) {
      perUpdate = 0;
      await frame(mgr);
      maxPerUpdate.push(perUpdate);
    }
    expect(mgr.stats.loaded).toBe(4);
    // 4 chunks × 3×3 vertices, each shaded exactly once, never more than one row (3 vertices) per frame at budget 0.
    expect(rows.length).toBe(4 * 9);
    expect(Math.max(...maxPerUpdate)).toBe(3);
  });
});

describe('ChunkManager wanted list reuse', () => {
  it('reuses the list while the focus stays within a metre and answers fresh after a real move', () => {
    const { mgr } = setup();
    const first = mgr.wanted(SIZE, SIZE, 120);
    expect(first.length).toBe(4);
    expect(mgr.wanted(SIZE + 0.4, SIZE - 0.4, 120)).toBe(first);
    const moved = mgr.wanted(SIZE - 90, SIZE - 90, 120);
    expect(moved).not.toBe(first);
    expect(moved[0]).toBe('0_0');
  });

  it('keeps one list per radius and the right chunks for each', () => {
    const { mgr } = setup();
    const near = mgr.wanted(10, 10, 60);
    const wide = mgr.wanted(10, 10, 500);
    expect(near).toEqual(['0_0']);
    expect(wide.length).toBe(4);
    expect(mgr.wanted(10, 10, 60)).toBe(near);
  });

  it('unloads chunks that fall out of the keep ring after the focus moves', async () => {
    const { mgr } = setup(GENEROUS);
    for (let i = 0; i < 6; i++) await frame(mgr);
    expect(mgr.stats.loaded).toBe(4);
    mgr.update(100_000, 100_000, 500);
    expect(mgr.stats.loaded).toBe(0);
  });
});
