import { runChunkJob, type ChunkJob, type ChunkJobResult, type ChunkUrls } from './chunkDecode';
import type { ChunkWorkerRequest } from './chunkWorker';
import type { PropClearing, PropSource } from './mergeProps';

/** Fetches and decodes chunk files off the main thread where possible. */
export interface ChunkDecoderLike {
  /** Rejects with the signal's reason once `signal` aborts (the chunk is no longer wanted). */
  decode(job: ChunkJob, signal?: AbortSignal): Promise<ChunkJobResult>;
  dispose(): void;
}

interface Pending {
  readonly job: ChunkJob;
  readonly resolve: (r: ChunkJobResult) => void;
  readonly reject: (e: Error) => void;
  readonly worker: Worker;
  readonly signal: AbortSignal | undefined;
}

type WorkerReply =
  { readonly id: number; readonly result: ChunkJobResult } | { readonly id: number; readonly error: string };

/** Number of decode workers for `cores` logical cores: cores left after `reserved` (main thread, GPU process), split by `perWorker`, within one and `max`. */
export function decoderPoolSize(cores: number, pool: { reserved: number; perWorker: number; max: number }): number {
  return Math.min(pool.max, Math.max(1, Math.floor((cores - pool.reserved) / pool.perWorker)));
}

/** A small pool of chunk workers; runs the same work inline when workers are unavailable or fail to start. */
export class ChunkDecoder implements ChunkDecoderLike {
  private readonly workers: Worker[] = [];
  private readonly load = new Map<Worker, number>();
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(
    private readonly propSources: ReadonlyArray<PropSource | null>,
    private readonly propClearings: readonly PropClearing[] = [],
    size = 1,
  ) {
    if (typeof Worker === 'undefined') return;
    try {
      for (let i = 0; i < size; i++) this.workers.push(this.spawn());
    } catch {
      for (const w of this.workers.splice(0)) w.terminate();
    }
  }

  /** Number of live workers (0 means jobs run inline). */
  get workerCount(): number {
    return this.workers.length;
  }

  decode(job: ChunkJob, signal?: AbortSignal): Promise<ChunkJobResult> {
    if (this.disposed) return Promise.reject(new Error('chunk decoder disposed'));
    if (signal?.aborted) return Promise.reject(asError(signal.reason));
    return new Promise<ChunkJobResult>((resolve, reject) => this.dispatch(job, resolve, reject, signal));
  }

  dispose(): void {
    this.disposed = true;
    for (const w of this.workers.splice(0)) w.terminate();
    for (const p of this.pending.values()) p.reject(new Error('chunk decoder disposed'));
    this.pending.clear();
    this.load.clear();
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('./chunkWorker.ts', import.meta.url), { type: 'module' });
    const init: ChunkWorkerRequest = { type: 'init', propSources: this.propSources, propClearings: this.propClearings };
    worker.postMessage(init);
    worker.onmessage = (e: MessageEvent<WorkerReply>) => this.settle(worker, e.data);
    worker.onerror = (e) => this.retire(worker, e.message || 'chunk worker failed');
    // A reply that can't be deserialised carries no job id: without this its job would never settle.
    worker.onmessageerror = () => this.retire(worker, 'chunk worker reply could not be read');
    this.load.set(worker, 0);
    return worker;
  }

  /** Hands the job to the least loaded worker, or runs it inline when none is left. */
  private dispatch(
    job: ChunkJob,
    resolve: (r: ChunkJobResult) => void,
    reject: (e: Error) => void,
    signal: AbortSignal | undefined,
  ): void {
    const worker = this.leastLoaded();
    if (!worker) {
      runChunkJob(job, this.propSources, this.propClearings, signal).then(resolve, reject);
      return;
    }
    const id = this.nextId++;
    this.pending.set(id, { job, resolve, reject, worker, signal });
    this.load.set(worker, (this.load.get(worker) ?? 0) + 1);
    const msg: ChunkWorkerRequest = { type: 'job', id, ...job, urls: absoluteUrls(job.urls) };
    worker.postMessage(msg);
    signal?.addEventListener('abort', () => this.cancel(id, signal), { once: true });
  }

  /** Frees the job's worker slot at once and tells the worker to stop its downloads; its late reply is ignored. */
  private cancel(id: number, signal: AbortSignal): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    this.load.set(p.worker, Math.max(0, (this.load.get(p.worker) ?? 1) - 1));
    const msg: ChunkWorkerRequest = { type: 'cancel', id };
    p.worker.postMessage(msg);
    p.reject(asError(signal.reason));
  }

  private leastLoaded(): Worker | null {
    let best: Worker | null = null;
    let bestLoad = Infinity;
    for (const w of this.workers) {
      const l = this.load.get(w) ?? 0;
      if (l < bestLoad) {
        best = w;
        bestLoad = l;
      }
    }
    return best;
  }

  private settle(worker: Worker, reply: WorkerReply): void {
    const p = this.pending.get(reply.id);
    if (!p) return;
    this.pending.delete(reply.id);
    this.load.set(worker, Math.max(0, (this.load.get(worker) ?? 1) - 1));
    if ('error' in reply) p.reject(new Error(reply.error));
    else p.resolve(reply.result);
  }

  /**
   * A crashed worker (or one whose script failed to load) leaves the pool, which empties to inline decoding. Its jobs
   * move to the remaining workers or run inline, so a worker that never starts costs no failed chunks or retries.
   */
  private retire(worker: Worker, reason: string): void {
    const i = this.workers.indexOf(worker);
    if (i < 0) return;
    this.workers.splice(i, 1);
    worker.terminate();
    this.load.delete(worker);
    if (this.workers.length === 0) console.warn(`chunk worker unavailable (${reason}); decoding on the main thread`);
    for (const [id, p] of Array.from(this.pending)) {
      if (p.worker !== worker) continue;
      this.pending.delete(id);
      if (p.signal?.aborted) p.reject(asError(p.signal.reason));
      else this.dispatch(p.job, p.resolve, p.reject, p.signal);
    }
  }
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason ?? 'chunk request cancelled'));
}

/**
 * The page's URLs made absolute: inside a worker a relative URL resolves against the worker script (under
 * `assets/`), not against the page as it does for the inline path.
 */
function absoluteUrls(urls: ChunkUrls): ChunkUrls {
  const base = typeof document === 'undefined' ? null : document.baseURI;
  if (!base) return urls;
  const abs = (u: string): string => new URL(u, base).href;
  return {
    terrain: abs(urls.terrain),
    mesh: urls.mesh === null ? null : abs(urls.mesh),
    props: urls.props === null ? null : abs(urls.props),
    nav: urls.nav === null ? null : abs(urls.nav),
  };
}
