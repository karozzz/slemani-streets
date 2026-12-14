import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferAttribute, BufferGeometry } from 'three/webgpu';
import {
  decodeChunkPayload,
  resultTransferables,
  runChunkJob,
  type ChunkDecodeInput,
} from '../../src/engine/streaming/chunkDecode';
import { ChunkDecoder, decoderPoolSize } from '../../src/engine/streaming/ChunkDecoder';
import { encodeProps, encodeTerrainTile, type TerrainTile } from '../../src/engine/streaming/ChunkFormat';
import type { PropSource } from '../../src/engine/streaming/mergeProps';
import { encodeNav, type NavData } from '../../src/engine/nav/NavData';
import { buildTerrainGeometry, terrainGridArrays } from '../../src/engine/render/TerrainMesh';

const fetchMock = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../../src/engine/streaming/fetchBinary', () => ({
  fetchBinary: (url: string): Promise<ArrayBuffer> => fetchMock.fn(url) as Promise<ArrayBuffer>,
}));

function bumpyTile(n = 9): TerrainTile {
  const heights = new Float32Array(n * n);
  const ground = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      heights[j * n + i] = Math.round((Math.sin(i * 0.9) * 6 + Math.cos(j * 0.7) * 4 + i * 0.5) * 10) / 10;
      ground[j * n + i] = (i + j) % 7;
    }
  }
  return { n, cell: 12.5, heights, ground };
}

const quad: PropSource = {
  position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  color: null,
  colorSize: 4,
  facade: null,
  index: new Uint32Array([0, 1, 2]),
};

const nav: NavData = {
  originX: 100,
  originZ: 200,
  points: new Float32Array([100, 5, 200, 110, 5, 205]),
  edges: [{ a: 1, b: 2, pointStart: 0, pointCount: 2, cls: 4, lanes: 2, width: 6, speedKmh: 30 }],
  walks: [{ pointStart: 0, pointCount: 2, density: 100, kind: 0 }],
};

const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

function input(tile: TerrainTile, withExtras: boolean): ChunkDecodeInput {
  return {
    terrain: buf(encodeTerrainTile(tile)),
    props: withExtras ? buf(encodeProps([{ type: 0, yaw: 1, scale: 1, x: 5, y: 2, z: 7 }])) : null,
    nav: withExtras ? buf(encodeNav(nav)) : null,
    x0: 300,
    z0: 400,
    propSources: [quad],
  };
}

afterEach(() => {
  fetchMock.fn.mockReset();
  vi.unstubAllGlobals();
});

describe('terrainGridArrays', () => {
  it('matches the arrays buildTerrainGeometry produces, normals within 1e-4 of computeVertexNormals', () => {
    const tile = bumpyTile();
    const adjust = (x: number, z: number, h: number): number => h + Math.sin(x * 0.1) * 0.3 + z * 0.001;
    for (const adj of [undefined, adjust]) {
      const g = terrainGridArrays(tile, 300, 400, adj);
      const old = buildTerrainGeometry(tile, 300, 400, () => undefined, adj);
      old.computeVertexNormals();
      const pos = old.getAttribute('position') as BufferAttribute;
      const nrm = old.getAttribute('normal') as BufferAttribute;
      const idx = old.getIndex() as BufferAttribute;
      expect(Array.from(g.position)).toEqual(Array.from(pos.array as Float32Array));
      expect(g.index.constructor).toBe(idx.array.constructor);
      expect(Array.from(g.index)).toEqual(Array.from(idx.array as ArrayLike<number>));
      let worst = 0;
      for (let i = 0; i < g.normal.length; i++)
        worst = Math.max(worst, Math.abs((g.normal[i] ?? 0) - ((nrm.array as Float32Array)[i] ?? 0)));
      expect(worst).toBeLessThan(1e-4);
    }
  });

  it('uses 32-bit indices for grids over 65535 vertices', () => {
    const n = 257;
    const g = terrainGridArrays({ n, cell: 1, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) }, 0, 0);
    expect(g.index).toBeInstanceOf(Uint32Array);
  });

  it('gives flat ground an up normal', () => {
    const n = 4;
    const g = terrainGridArrays({ n, cell: 5, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) }, 0, 0);
    for (let v = 0; v < n * n; v++) {
      expect(g.normal[v * 3]).toBeCloseTo(0);
      expect(g.normal[v * 3 + 1]).toBeCloseTo(1);
      expect(g.normal[v * 3 + 2]).toBeCloseTo(0);
    }
  });
});

describe('decodeChunkPayload', () => {
  it('round-trips terrain, props and nav', () => {
    const tile = bumpyTile();
    const inp = input(tile, true);
    const r = decodeChunkPayload(inp);
    expect(r.tile.n).toBe(tile.n);
    expect(r.tile.cell).toBe(tile.cell);
    expect(Array.from(r.tile.heights)).toEqual(Array.from(tile.heights));
    expect(Array.from(r.tile.ground)).toEqual(Array.from(tile.ground));
    expect(Array.from(r.grid.position)).toEqual(Array.from(terrainGridArrays(r.tile, 300, 400).position));
    expect(r.props?.position.length).toBe(9);
    expect(r.props?.index.length).toBe(3);
    expect(r.nav?.originX).toBe(100);
    expect(r.nav?.edges).toHaveLength(1);
    expect(r.nav?.walks).toHaveLength(1);
    expect(Array.from(r.nav?.points ?? [])).toEqual(Array.from(nav.points));
  });

  it('returns null props and nav when absent or empty', () => {
    const r = decodeChunkPayload(input(bumpyTile(), false));
    expect(r.props).toBeNull();
    expect(r.nav).toBeNull();
    const empty = decodeChunkPayload({ ...input(bumpyTile(), false), props: buf(encodeProps([])) });
    expect(empty.props).toBeNull();
  });

  it('lists each transferable buffer once, and the result survives a structured clone', () => {
    const r = decodeChunkPayload(input(bumpyTile(), true));
    const mesh = new ArrayBuffer(8);
    const list = resultTransferables({ ...r, mesh });
    expect(new Set(list).size).toBe(list.length);
    expect(list).toContain(mesh);
    expect(list).toContain(r.grid.position.buffer);
    expect(list).toContain(r.nav?.points.buffer);
    const cloned = structuredClone(r, { transfer: list.filter((b) => b !== mesh) });
    expect(cloned.nav?.edges[0]?.width).toBe(6);
    expect(cloned.grid.normal.length).toBe(9 * 9 * 3);
    expect(cloned.tile.n).toBe(9);
  });
});

describe('ChunkDecoder inline fallback', () => {
  it('computes pool size from cores', () => {
    const pool = { reserved: 2, perWorker: 2, max: 4 };
    expect(decoderPoolSize(1, pool)).toBe(1);
    expect(decoderPoolSize(4, pool)).toBe(1);
    expect(decoderPoolSize(8, pool)).toBe(3);
    expect(decoderPoolSize(64, pool)).toBe(4);
  });

  it('decodes inline when Worker is unavailable', async () => {
    const tile = bumpyTile();
    fetchMock.fn.mockImplementation((url: string) => {
      const inp = input(tile, true);
      if (url.endsWith('t')) return Promise.resolve(inp.terrain);
      if (url.endsWith('p')) return Promise.resolve(inp.props);
      if (url.endsWith('n')) return Promise.resolve(inp.nav);
      return Promise.resolve(new ArrayBuffer(4));
    });
    const dec = new ChunkDecoder([quad]);
    expect(dec.workerCount).toBe(0);
    const r = await dec.decode({ urls: { terrain: 't', mesh: 'm', props: 'p', nav: 'n' }, x0: 300, z0: 400 });
    expect(r.tile.n).toBe(tile.n);
    expect(r.mesh?.byteLength).toBe(4);
    expect(r.props?.index.length).toBe(3);
    expect(r.nav?.edges).toHaveLength(1);
    dec.dispose();
    await expect(
      dec.decode({ urls: { terrain: 't', mesh: null, props: null, nav: null }, x0: 0, z0: 0 }),
    ).rejects.toThrow('disposed');
  });

  it('falls back inline when creating a worker throws', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('no workers here');
        }
      },
    );
    fetchMock.fn.mockResolvedValue(input(bumpyTile(), false).terrain);
    const dec = new ChunkDecoder([]);
    expect(dec.workerCount).toBe(0);
    const r = await runChunkJob({ urls: { terrain: 't', mesh: null, props: null, nav: null }, x0: 0, z0: 0 }, []);
    expect(r.mesh).toBeNull();
    expect(
      (await dec.decode({ urls: { terrain: 't', mesh: null, props: null, nav: null }, x0: 0, z0: 0 })).tile.n,
    ).toBe(9);
  });

  it('survives a failed neighbour nav, warning once per url', async () => {
    const terrain = input(bumpyTile(), false).terrain;
    fetchMock.fn.mockImplementation((u: string) =>
      u === 'bad' ? Promise.reject(new Error('HTTP 500')) : Promise.resolve(terrain),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const job = { urls: { terrain: 't', mesh: null, props: null, nav: null, neighbourNavs: ['bad'] }, x0: 0, z0: 0 };
    expect((await runChunkJob(job, [])).tile.n).toBe(9);
    await runChunkJob(job, []);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('bad');
  });

  it('propagates fetch errors', async () => {
    fetchMock.fn.mockRejectedValue(new Error('HTTP 404'));
    const dec = new ChunkDecoder([]);
    await expect(
      dec.decode({ urls: { terrain: 't', mesh: null, props: null, nav: null }, x0: 0, z0: 0 }),
    ).rejects.toThrow('HTTP 404');
  });
});

/** Stand-in for a module Worker: records what it is sent and lets a test raise its events. */
class FakeWorker {
  static all: FakeWorker[] = [];
  readonly sent: unknown[] = [];
  terminated = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(msg: unknown): void {
    this.sent.push(msg);
  }
  terminate(): void {
    this.terminated = true;
  }
}

describe('ChunkDecoder worker pool', () => {
  const job = { urls: { terrain: 'city/t.trnz', mesh: null, props: '/city/p.binz', nav: null }, x0: 0, z0: 0 };

  function pool(): ChunkDecoder {
    FakeWorker.all = [];
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
    vi.stubGlobal('document', { baseURI: 'https://game.test/play/' });
    return new ChunkDecoder([]);
  }

  it('sends the worker absolute URLs (a worker resolves relative ones against its own script)', () => {
    const dec = pool();
    void dec.decode(job).catch(() => undefined);
    const msg = FakeWorker.all[0]?.sent.at(-1) as { urls: { terrain: string; props: string | null } };
    expect(msg.urls.terrain).toBe('https://game.test/play/city/t.trnz');
    expect(msg.urls.props).toBe('https://game.test/city/p.binz');
    dec.dispose();
  });

  it('cancels an aborted job: rejects at once, frees its slot and tells the worker to stop', async () => {
    const dec = pool();
    const abort = new AbortController();
    const pending = dec.decode(job, abort.signal);
    abort.abort(new Error('left the ring'));
    await expect(pending).rejects.toThrow('left the ring');
    const sent = FakeWorker.all[0]?.sent.at(-1) as { type: string; id: number };
    expect(sent.type).toBe('cancel');
    // The worker's late reply for the cancelled id is ignored.
    FakeWorker.all[0]?.onmessage?.({ data: { id: sent.id, error: 'aborted' } });
    dec.dispose();
  });

  it('moves the jobs of a worker that fails (or whose reply cannot be read) inline, without failing them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock.fn.mockResolvedValue(input(bumpyTile(), false).terrain);
    for (const fail of [
      (w: FakeWorker | undefined) => w?.onerror?.({ message: 'script failed to load' }),
      (w: FakeWorker | undefined) => w?.onmessageerror?.(),
    ]) {
      const dec = pool();
      const pending = dec.decode({ ...job, urls: { ...job.urls, props: null } });
      fail(FakeWorker.all[0]);
      expect((await pending).tile.n).toBe(9);
      expect(FakeWorker.all[0]?.terminated).toBe(true);
      expect(dec.workerCount).toBe(0);
      dec.dispose();
    }
    expect(vi.mocked(console.warn)).toHaveBeenCalledTimes(2);
  });

  it('rejects jobs in flight on dispose', async () => {
    const dec = pool();
    const pending = dec.decode(job);
    dec.dispose();
    await expect(pending).rejects.toThrow('disposed');
    expect(FakeWorker.all.every((w) => w.terminated)).toBe(true);
  });
});

describe('BufferGeometry from decoded arrays', () => {
  it('accepts the grid arrays as attributes', () => {
    const r = decodeChunkPayload(input(bumpyTile(), false));
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(r.grid.position, 3));
    g.setIndex(new BufferAttribute(r.grid.index, 1));
    expect(g.getIndex()?.count).toBe(8 * 8 * 6);
  });
});
