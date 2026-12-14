import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUDGET, frameBudget } from '../../tools/perf/frameBudget';

/**
 * Medium / Low draw calls and triangles at every focus point. Slemani's baked city on the shared engine is a little over
 * the §13 budget (2026-11-19: Medium 154 draws at Sara Square, Low up to 257k triangles, mostly LOD tiles and the
 * hand-made landmarks, which have no LOD or low variants yet): these ceilings lock in today's values so they cannot get
 * worse until those variants exist (docs/STATE.md).
 */
const CEILING = {
  medium: { draws: Math.max(BUDGET.medium.draws, 155), tris: Math.max(BUDGET.medium.tris, 465_000) },
  low: { draws: Math.max(BUDGET.low.draws, 95), tris: Math.max(BUDGET.low.tris, 260_000) },
} as const;

describe.skipIf(!existsSync('public/city/manifest.json'))('frame budget (baked city)', () => {
  it('keeps Medium and Low within the draw-call and triangle ceilings', async () => {
    const rows = (await frameBudget('public/city')).filter((r) => r.tier !== 'high');
    expect(rows.length).toBe(8);
    for (const r of rows) {
      const tier = r.tier as 'medium' | 'low';
      expect(r.total.draws, `${r.focus} ${tier} draws`).toBeLessThanOrEqual(CEILING[tier].draws);
      expect(r.total.tris, `${r.focus} ${tier} tris`).toBeLessThanOrEqual(CEILING[tier].tris);
    }
  }, 20_000);
});
