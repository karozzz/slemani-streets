import { resultTransferables, runChunkJob, type ChunkJob } from './chunkDecode';
import type { PropClearing, PropSource } from './mergeProps';

/** Messages the main thread sends: the prop library once, then one job per chunk. */
export type ChunkWorkerRequest =
  | {
      readonly type: 'init';
      readonly propSources: ReadonlyArray<PropSource | null>;
      readonly propClearings: readonly PropClearing[];
    }
  | ({ readonly type: 'job'; readonly id: number } & ChunkJob)
  /** The chunk left the ring: stop its downloads; no reply is expected. */
  | { readonly type: 'cancel'; readonly id: number };

let propSources: ReadonlyArray<PropSource | null> = [];
let propClearings: readonly PropClearing[] = [];
const running = new Map<number, AbortController>();

/** Off-main-thread chunk preparation: fetch, inflate, decode, build terrain arrays, merge props. */
self.onmessage = async (e: MessageEvent<ChunkWorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    propSources = msg.propSources;
    propClearings = msg.propClearings;
    return;
  }
  if (msg.type === 'cancel') {
    running.get(msg.id)?.abort(new Error('chunk request cancelled'));
    return;
  }
  const controller = new AbortController();
  running.set(msg.id, controller);
  try {
    const result = await runChunkJob(msg, propSources, propClearings, controller.signal);
    self.postMessage({ id: msg.id, result }, { transfer: resultTransferables(result) });
  } catch (err) {
    self.postMessage({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
  } finally {
    running.delete(msg.id);
  }
};
