/** Exponential retry backoff for streamed files. Pure: the clock and the random source are injected. */

export interface BackoffOptions {
  /** Delay after the first failure, milliseconds. */
  readonly baseMs: number;
  /** Upper bound of any delay, milliseconds. */
  readonly capMs: number;
  /** Relative jitter, 0.2 means the delay varies by +-20%. */
  readonly jitter: number;
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 1000, capMs: 30000, jitter: 0.2 };

/**
 * Delay before retry number `failures` (1 = after the first failure): `baseMs * 2^(failures - 1)`, jittered by
 * `+- jitter` using `rnd()` in [0, 1), and never above `capMs`.
 */
export function retryDelayMs(failures: number, opts: BackoffOptions, rnd: () => number): number {
  const exponent = Math.max(0, Math.floor(failures) - 1);
  const raw = Math.min(opts.capMs, opts.baseMs * 2 ** exponent);
  const factor = 1 + opts.jitter * (2 * rnd() - 1);
  return Math.min(opts.capMs, Math.max(0, raw * factor));
}

/** Whether a failure count deserves a console warning: the first one and then every fifth. */
export function shouldWarn(failures: number): boolean {
  return failures === 1 || failures % 5 === 0;
}

interface FailureRecord {
  readonly count: number;
  readonly retryAt: number;
}

/** Per-key failure counts with a "not before" time; entries live until the key succeeds or is forgotten. */
export class RetryTracker {
  private readonly records = new Map<string, FailureRecord>();

  constructor(
    private readonly opts: BackoffOptions,
    private readonly now: () => number,
    private readonly rnd: () => number,
  ) {}

  /** Number of keys that are currently failing (waiting for a retry or running on a fallback). */
  get size(): number {
    return this.records.size;
  }

  failures(key: string): number {
    return this.records.get(key)?.count ?? 0;
  }

  /** True while `key` must not be requested again yet. */
  isBlocked(key: string): boolean {
    const r = this.records.get(key);
    return r !== undefined && this.now() < r.retryAt;
  }

  /** Records a failure and returns the new failure count. */
  fail(key: string): number {
    const count = this.failures(key) + 1;
    this.records.set(key, { count, retryAt: this.now() + retryDelayMs(count, this.opts, this.rnd) });
    return count;
  }

  clear(key: string): void {
    this.records.delete(key);
  }

  /** Forgets every key not in `keep` (runs every frame, so it allocates nothing). */
  retainOnly(keep: ReadonlySet<string>): void {
    if (this.records.size === 0) return;
    // Deleting the current entry while iterating a Map is well defined.
    for (const key of this.records.keys()) if (!keep.has(key)) this.records.delete(key);
  }
}

/**
 * Runs `task` up to `attempts` times, waiting `retryDelayMs` between failures; rethrows the last error. `sleep` and
 * `rnd` are injectable so the policy is testable without a clock.
 */
export async function retryAsync<T>(
  task: () => Promise<T>,
  attempts: number,
  opts: BackoffOptions,
  onFail: (failures: number, err: unknown) => void = () => undefined,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  rnd: () => number = Math.random,
): Promise<T> {
  for (let failures = 1; ; failures++) {
    try {
      return await task();
    } catch (err) {
      onFail(failures, err);
      if (failures >= attempts) throw err;
      await sleep(retryDelayMs(failures, opts, rnd));
    }
  }
}
