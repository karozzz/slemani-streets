import { describe, expect, it } from 'vitest';
import { DEFAULT_CHARACTER } from '../../src/content/character';
import { SHOP_PRICES, SHOP_SPOTS, shopPrice, shopResult } from '../../src/content/shops';

describe('tailor and barber', () => {
  const base = { ...DEFAULT_CHARACTER, top: 0, bottom: 0, shoes: 0, hairColor: 0, moustache: false };

  it('the tailor charges an outfit and each recoloured piece, never hair', () => {
    const wanted = { ...base, top: 2, shoes: 3, hairColor: 4 };
    const after = shopResult('tailor', base, wanted);
    expect(after.hairColor).toBe(base.hairColor);
    expect(shopPrice('tailor', base, after)).toBe(2 * SHOP_PRICES.colour);
  });

  it('the barber charges style, colour and moustache, never clothes', () => {
    const wanted = { ...base, hairColor: 3, moustache: true, top: 5 };
    const after = shopResult('barber', base, wanted);
    expect(after.top).toBe(base.top);
    expect(shopPrice('barber', base, after)).toBe(SHOP_PRICES.hairColor + SHOP_PRICES.moustache);
  });

  it('no change costs nothing and the name and skin never change', () => {
    expect(shopPrice('tailor', base, base)).toBe(0);
    const after = shopResult('barber', base, { ...base, name: 'Other', skin: base.skin + 1 });
    expect(after.name).toBe(base.name);
    expect(after.skin).toBe(base.skin);
  });

  it('has one tailor and one barber, with unique ids', () => {
    expect(SHOP_SPOTS.map((s) => s.kind).sort()).toEqual(['barber', 'tailor']);
    expect(new Set(SHOP_SPOTS.map((s) => s.id)).size).toBe(SHOP_SPOTS.length);
  });
  it('charges the barber once per facial hair change and the tailor for a new build', () => {
    const shaven = { ...DEFAULT_CHARACTER, moustache: false, beard: false };
    const bearded = { ...shaven, moustache: true, beard: true, build: 2 };
    expect(shopPrice('barber', shaven, shopResult('barber', shaven, bearded))).toBe(SHOP_PRICES.moustache);
    expect(shopResult('barber', shaven, bearded).build).toBe(shaven.build);
    expect(shopPrice('tailor', shaven, shopResult('tailor', shaven, bearded))).toBe(SHOP_PRICES.build);
    expect(shopResult('tailor', shaven, bearded).beard).toBe(false);
  });
});
