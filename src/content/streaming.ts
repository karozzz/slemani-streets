import { z } from 'zod';

/** Chunk and LOD streaming tunables: request timeout, retry backoff and the greybox fallback (consumed by `City`). */
export const StreamingSchema = z.object({
  retry: z.object({
    /** Delay after the first failed request, milliseconds. */
    baseMs: z.number().positive(),
    /** Longest wait between two attempts, milliseconds. */
    capMs: z.number().positive(),
    /** Relative random spread of each delay (0.2 = +-20%). */
    jitter: z.number().min(0).max(0.9),
  }),
  /** A file request (headers, body and inflating) that takes longer than this fails, so it is retried; milliseconds. */
  fetchTimeoutMs: z.number().positive(),
  /** Attempts for a character model (geometry + textures) before the procedural stand-in stays for good. */
  modelAttempts: z.number().int().positive(),
  /** Play waits at most this long for the player's own model; it swaps in when it arrives later (ms). */
  playerModelWaitMs: z.number().positive(),
  /** A landmark's loaded full model waits this long for the camera to look away before it swaps in over the LOD (ms). */
  landmarkSwapWaitMs: z.number().nonnegative(),
  /** Failures of one chunk after which a flat greybox terrain stands in for it (the real chunk keeps retrying). */
  fallbackAfter: z.number().int().positive(),
  /** Vertices per side of the greybox terrain tile. */
  fallbackVertices: z.number().int().min(2),
  /**
   * Play starts once every chunk within this distance of the spawn is in (capped by the tier's chunk radius); the rest
   * of the ring and the far city stream in while playing (m).
   */
  startRadiusM: z.number().positive(),
  /** Chunk requests (fetch + decode) in flight at once. */
  maxConcurrent: z.number().int().positive(),
  /** Decode workers: (hardwareConcurrency - reserved) / perWorker, between 1 and max. */
  decodeWorkers: z.object({
    reserved: z.number().int().min(0),
    perWorker: z.number().int().positive(),
    max: z.number().int().positive(),
  }),
  /** Chunks handed to the scene per frame while playing (each costs a GPU upload on its first draw). */
  attachPerFrame: z.number().int().positive(),
  /** Request order: nearest to where the focus will be, favouring chunks in view / travel direction. */
  prefetch: z.object({
    /** Seconds of travel the request focus leads the player by. */
    leadSeconds: z.number().min(0),
    /** Longest lead as a fraction of the chunk radius (keeps prefetched chunks inside the keep ring). */
    maxLeadFraction: z.number().min(0).max(0.3),
    /** Extra distance factor for a chunk straight behind (0 = direction ignored). */
    behindPenalty: z.number().min(0),
    /** A focus jump longer than this in one frame is a teleport, not travel (m). */
    teleportM: z.number().positive(),
  }),
});
export type StreamingConfig = z.infer<typeof StreamingSchema>;

export const STREAMING: StreamingConfig = StreamingSchema.parse({
  retry: { baseMs: 1000, capMs: 30000, jitter: 0.2 },
  fetchTimeoutMs: 20000,
  modelAttempts: 6,
  playerModelWaitMs: 8000,
  landmarkSwapWaitMs: 4000,
  fallbackAfter: 3,
  fallbackVertices: 17,
  startRadiusM: 350,
  maxConcurrent: 6,
  decodeWorkers: { reserved: 2, perWorker: 2, max: 4 },
  attachPerFrame: 1,
  prefetch: { leadSeconds: 2, maxLeadFraction: 0.3, behindPenalty: 0.6, teleportM: 60 },
});
