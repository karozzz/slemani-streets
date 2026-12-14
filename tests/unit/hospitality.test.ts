import { describe, expect, it } from 'vitest';
import { HOSPITALITY, giftFor, guestTea, pantryRest, stockPantry } from '../../src/content/hospitality';

const adult = { child: false, calm: true, shop: false };
const NONE = { spices: 0, tea_pack: 0 };
const FRESH = { day: 0, count: 0 };

describe('hospitality', () => {
  it('offers a gift only to a calm adult passer-by while tea or spices are carried, tea first', () => {
    expect(giftFor(adult, NONE, FRESH, 1)).toBeNull();
    expect(giftFor(adult, { spices: 1, tea_pack: 0 }, FRESH, 1)).toBe('spices');
    expect(giftFor(adult, { spices: 1, tea_pack: 1 }, FRESH, 1)).toBe('tea_pack');
    const held = { spices: 2, tea_pack: 2 };
    expect(giftFor({ ...adult, child: true }, held, FRESH, 1)).toBeNull();
    expect(giftFor({ ...adult, calm: false }, held, FRESH, 1)).toBeNull();
    expect(giftFor({ ...adult, shop: true }, held, FRESH, 1)).toBeNull();
  });

  it('caps gifts per day and opens again the next day', () => {
    const held = { spices: 5, tea_pack: 5 };
    const full = { day: 7, count: HOSPITALITY.giftsPerDay };
    expect(giftFor(adult, held, { day: 7, count: HOSPITALITY.giftsPerDay - 1 }, 7)).toBe('tea_pack');
    expect(giftFor(adult, held, full, 7)).toBeNull();
    expect(giftFor(adult, held, full, 8)).toBe('tea_pack');
  });

  it('adds the guest tea tip only with a tea pack, and uses one', () => {
    expect(guestTea({ spices: 3, tea_pack: 0 })).toEqual({ tip: 0, held: { spices: 3, tea_pack: 0 } });
    expect(guestTea({ spices: 3, tea_pack: 2 })).toEqual({
      tip: HOSPITALITY.guestTeaTip,
      held: { spices: 3, tea_pack: 1 },
    });
  });

  it('stocks the pantry up to its size and each rest uses one good for the bonus', () => {
    const r = stockPantry(HOSPITALITY.pantryMax - 3, { spices: 5, tea_pack: 2 });
    expect(r).toEqual({ pantry: HOSPITALITY.pantryMax, held: { spices: 4, tea_pack: 0 } });
    expect(pantryRest(2)).toEqual({ armor: HOSPITALITY.pantryRestArmor, pantry: 1 });
    expect(pantryRest(0)).toEqual({ armor: 0, pantry: 0 });
  });
});
