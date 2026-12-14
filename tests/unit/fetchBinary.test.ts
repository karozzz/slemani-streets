import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAMING, StreamingSchema } from '../../src/content/streaming';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchBinary } from '../../src/engine/streaming/fetchBinary';

/** A fetch that never answers on its own but rejects when its signal aborts, like the real one. */
function hangingFetch(): typeof fetch {
  return ((_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as typeof fetch;
}

describe('fetchBinary', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has a validated timeout tunable', () => {
    expect(StreamingSchema.safeParse(STREAMING).success).toBe(true);
    expect(StreamingSchema.safeParse({ ...STREAMING, fetchTimeoutMs: 0 }).success).toBe(false);
    expect(DEFAULT_FETCH_TIMEOUT_MS).toBe(STREAMING.fetchTimeoutMs);
  });

  it('rejects a request that never answers once the timeout passes', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const result = fetchBinary('/city/chunks/1_2.binz').then(
      () => 'resolved',
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    );
    await vi.advanceTimersByTimeAsync(STREAMING.fetchTimeoutMs - 1);
    await expect(Promise.race([result, Promise.resolve('pending')])).resolves.toBe('pending');
    await vi.advanceTimersByTimeAsync(2);
    await expect(result).resolves.toContain('no response');
  });

  it('rejects when the body stalls after the headers arrive', async () => {
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      });
      return Promise.resolve(new Response(body));
    });
    const result = fetchBinary('/city/lod/0_0.bin', 500).then(
      () => 'resolved',
      () => 'rejected',
    );
    await vi.advanceTimersByTimeAsync(501);
    await expect(result).resolves.toBe('rejected');
  });

  it('returns the bytes and leaves no timer behind on success', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array([1, 2, 3]))));
    const bytes = await fetchBinary('/city/manifest.bin');
    expect(Array.from(new Uint8Array(bytes))).toEqual([1, 2, 3]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still reports HTTP errors and clears its timer', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('nope', { status: 404 })));
    await expect(fetchBinary('/city/missing.bin')).rejects.toThrow('HTTP 404');
    expect(vi.getTimerCount()).toBe(0);
  });
});
