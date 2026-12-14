import { describe, expect, it } from 'vitest';
import { WORKSHOP } from '../../src/content/workshop';
import { vehicleClass } from '../../src/content/vehicles';
import { paintsFor, repairPrice, resprayQuote } from '../../src/game/features/workshopRules';

const SEDAN = vehicleClass('saray_sedan').liveries.map((l) => l.id);

describe('workshop (G10)', () => {
  it('charges 60 a missing point, at least 1,000, nothing for a whole car', () => {
    expect(repairPrice(40)).toBe(3600);
    expect(repairPrice(99)).toBe(1000);
    expect(repairPrice(0)).toBe(6000);
    expect(repairPrice(100)).toBe(0);
    expect(repairPrice(99.6)).toBe(1000);
  });

  it('resprays plainly when not wanted, double and clearing heat when unseen, never when seen', () => {
    expect(resprayQuote({ level: 0, searching: false })).toEqual({ refused: null, price: 3000, clearsHeat: false });
    expect(resprayQuote({ level: 2, searching: true })).toEqual({ refused: null, price: 6000, clearsHeat: true });
    expect(resprayQuote({ level: 2, searching: false })).toEqual({ refused: 'seen' });
  });

  it('sells twelve paints, never the taxi, the finer ones from levels 2–4', () => {
    const shelf = paintsFor(1, SEDAN);
    expect(shelf).toHaveLength(12);
    expect(shelf.some((p) => p.id === 'taxi')).toBe(false);
    expect(shelf.filter((p) => p.locked).map((p) => p.id)).toEqual([
      'champagne',
      'graphite',
      'pearl',
      'olive',
      'sky',
      'copper',
    ]);
    expect(
      paintsFor(3, SEDAN)
        .filter((p) => p.locked)
        .map((p) => p.id),
    ).toEqual(['copper']);
    expect(paintsFor(4, SEDAN).every((p) => !p.locked)).toBe(true);
    expect(SEDAN).toContain('taxi');
    expect(WORKSHOP.paints.every((p) => SEDAN.includes(p.id))).toBe(true);
  });
});
