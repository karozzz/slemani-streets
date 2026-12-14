import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BACKOFF,
  RetryTracker,
  retryAsync,
  retryDelayMs,
  shouldWarn,
} from '../../src/engine/streaming/backoff';

const noJitter = { baseMs: 1000, capMs: 30000, jitter: 0 };

describe('retryDelayMs', () => {
  it('doubles from the base delay', () => {
    const d = [1, 2, 3, 4, 5].map((n) => retryDelayMs(n, noJitter, () => 0.5));
    expect(d).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it('is capped, even for absurd failure counts', () => {
    expect(retryDelayMs(6, noJitter, () => 0.5)).toBe(30000);
    expect(retryDelayMs(5000, DEFAULT_BACKOFF, () => 0.99)).toBeLessThanOrEqual(30000);
  });

  it('keeps jitter within +-20% of the exponential delay', () => {
    const opts = { baseMs: 1000, capMs: 30000, jitter: 0.2 };
    expect(retryDelayMs(3, opts, () => 0)).toBeCloseTo(3200);
    expect(retryDelayMs(3, opts, () => 0.5)).toBeCloseTo(4000);
    expect(retryDelayMs(3, opts, () => 0.999999)).toBeCloseTo(4800, 0);
    for (let i = 0; i <= 100; i++) {
      const v = retryDelayMs(2, opts, () => i / 100);
      expect(v).toBeGreaterThanOrEqual(1600);
      expect(v).toBeLessThanOrEqual(2400);
    }
  });

  it('treats a count below one as the first failure', () => {
    expect(retryDelayMs(0, noJitter, () => 0.5)).toBe(1000);
  });
});

describe('shouldWarn', () => {
  it('warns on the first failure and every fifth', () => {
    const warned = Array.from({ length: 12 }, (_, i) => i + 1).filter(shouldWarn);
    expect(warned).toEqual([1, 5, 10]);
  });
});

describe('RetryTracker', () => {
  it('blocks a key until its retry time and clears on success', () => {
    let t = 0;
    const tracker = new RetryTracker(
      noJitter,
      () => t,
      () => 0.5,
    );
    expect(tracker.isBlocked('a')).toBe(false);
    expect(tracker.fail('a')).toBe(1);
    expect(tracker.isBlocked('a')).toBe(true);
    t = 999;
    expect(tracker.isBlocked('a')).toBe(true);
    t = 1000;
    expect(tracker.isBlocked('a')).toBe(false);
    expect(tracker.fail('a')).toBe(2);
    t = 2999;
    expect(tracker.isBlocked('a')).toBe(true);
    t = 3000;
    expect(tracker.isBlocked('a')).toBe(false);
    tracker.clear('a');
    expect(tracker.size).toBe(0);
    expect(tracker.failures('a')).toBe(0);
  });

  it('forgets keys that are no longer wanted', () => {
    const tracker = new RetryTracker(
      noJitter,
      () => 0,
      () => 0.5,
    );
    tracker.fail('a');
    tracker.fail('b');
    tracker.retainOnly(new Set(['b']));
    expect(tracker.size).toBe(1);
    expect(tracker.failures('b')).toBe(1);
  });

  it('never gives up: a long outage keeps a bounded retry interval', () => {
    let t = 0;
    const tracker = new RetryTracker(
      noJitter,
      () => t,
      () => 0.5,
    );
    for (let i = 0; i < 50; i++) tracker.fail('a');
    t = 30000;
    expect(tracker.isBlocked('a')).toBe(false);
  });
});

describe('retryAsync', () => {
  const noSleep = (): Promise<void> => Promise.resolve();

  it('retries until the task succeeds, backing off between attempts', async () => {
    const waits: number[] = [];
    let calls = 0;
    const out = await retryAsync(
      () => (++calls < 3 ? Promise.reject(new Error('net')) : Promise.resolve('ok')),
      5,
      noJitter,
      undefined,
      (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      () => 0.5,
    );
    expect(out).toBe('ok');
    expect(waits).toEqual([1000, 2000]);
  });

  it('rethrows the last error after the attempts run out', async () => {
    let calls = 0;
    await expect(
      retryAsync(() => Promise.reject(new Error(`fail ${++calls}`)), 3, noJitter, undefined, noSleep),
    ).rejects.toThrow('fail 3');
    expect(calls).toBe(3);
  });
});
