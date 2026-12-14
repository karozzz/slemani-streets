import { describe, expect, it } from 'vitest';
import { noiseSamples } from '../../src/engine/audio/graph';

describe('noise samples (generated before the AudioContext exists)', () => {
  it.each(['white', 'pink', 'brown'] as const)('%s noise has the requested length and stays bounded', (kind) => {
    const s = noiseSamples(kind, 8000, 2);
    expect(s.length).toBe(16_000);
    let peak = 0;
    for (const v of s) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(1.5);
  });

  it('loops without a click: the cross-faded head continues from the tail', () => {
    const s = noiseSamples('brown', 8000, 2);
    const last = s[s.length - 1] ?? 0;
    const first = s[0] ?? 0;
    // Brown noise moves slowly; a seam without the cross-fade would jump by a random amount.
    expect(Math.abs(first - last)).toBeLessThan(0.1);
  });
});
