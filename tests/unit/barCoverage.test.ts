import { describe, expect, it } from 'vitest';
import { barCoverage } from '../../src/game/world/barCoverage';
import { STREET_DRESSING } from '../../src/content/streetDressing';

const P = STREET_DRESSING.bars;

describe('barCoverage', () => {
  it('is solid on a bar centre and empty in a gap when close', () => {
    expect(barCoverage(3.5, 0.01, P)).toBe(1);
    expect(barCoverage(3.0, 0.01, P)).toBe(0);
  });
  it('anti-aliases the bar edge', () => {
    const edge = barCoverage(3.5 + P.share / 2, 0.05, P);
    expect(edge).toBeGreaterThan(0.3);
    expect(edge).toBeLessThan(0.7);
  });
  it('averages to the configured share at a distance for any phase', () => {
    for (const phase of [0, 0.2, 0.5, 0.77]) expect(barCoverage(phase, 2, P)).toBeCloseTo(P.share, 6);
  });
  it('mean coverage over a period stays near the share while fading', () => {
    for (const w of [0.02, 0.1, 0.3, 0.6]) {
      let sum = 0;
      const n = 400;
      for (let i = 0; i < n; i++) sum += barCoverage(i / n, w, P);
      expect(sum / n).toBeGreaterThan(P.share - 0.06);
      expect(sum / n).toBeLessThan(P.share + 0.06);
    }
  });
});
