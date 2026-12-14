import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { LANDMARKS } from '../../src/content/landmarks';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { SHOP_CARRY_MAX, SHOP_GOODS, buyShopGood, type ShopGoodId } from '../../src/content/bazaarShop';
import { ERBIL_INTERIORS, SHOP_OPENS_AT, interiorOpen } from '../../src/content/interiors';
import { insideZone, landmarkZones, quietZones } from '../../src/game/combat/noWeaponZones';
import { makeProjection } from '../../src/engine/geo/projection';
import { Physics } from '../../src/engine/physics/Physics';
import { Interiors } from '../../src/game/world/Interiors';
import { MODULES_OFF } from '../../src/content/cityModules';

const erbil = makeProjection({ lat: 36.1898, lon: 44.009 });
const shop = ERBIL_INTERIORS.find((d) => d.id === 'erbil_spice_shop');
if (!shop) throw new Error('no spice shop');
const good = (id: ShopGoodId) => {
  const g = SHOP_GOODS.find((x) => x.id === id);
  if (!g) throw new Error(id);
  return g;
};
const EMPTY = { spices: 0, tea_pack: 0 };

// Placed in Erbil: skipped while this city has the module off (src/content/cityModules.ts).
describe.skipIf(MODULES_OFF.has('bazaarShop'))('bazaar spice shop', () => {
  it('sits near the Qaysari Bazaar, outside every quiet zone, and its room overlaps no other room', () => {
    const zones = landmarkZones(LANDMARKS, (lat, lon) => erbil.toLocal(lat, lon));
    const quiet = quietZones(zones, STREET_EVENT_TUNING.quietMargin).map((q) => ({ x: q.x, z: q.z, r: q.radius }));
    const p = erbil.toLocal(shop.door.lat, shop.door.lon);
    expect(insideZone(quiet, p.x, p.z)).toBe(false);
    const bazaar = zones.find((z) => z.id === 'qaysari_bazaar');
    if (!bazaar) throw new Error('no bazaar zone');
    expect(Math.hypot(bazaar.x - p.x, bazaar.z - p.z)).toBeLessThan(bazaar.r + 250);
    for (const other of ERBIL_INTERIORS) {
      if (other === shop) continue;
      const o = erbil.toLocal(other.door.lat, other.door.lon);
      expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThan(other.size.d / 2 + shop.size.d / 2 + 2);
    }
  });

  it('keeps shop hours 9 to 21 and names 09:00 on the closed door; the shopkeeper stands', async () => {
    expect(interiorOpen(shop, 8.99)).toBe(false);
    expect(interiorOpen(shop, 9)).toBe(true);
    expect(interiorOpen(shop, 20.99)).toBe(true);
    expect(interiorOpen(shop, 21)).toBe(false);
    expect(SHOP_OPENS_AT).toBe('09:00');
    expect(shop.seats.every((s) => s.stand)).toBe(true);

    const root = new Group();
    const interiors = new Interiors(root, await Physics.create(), erbil, () => 100, [shop], new MeshBasicMaterial());
    const door = erbil.toLocal(shop.door.lat, shop.door.lon);
    interiors.update(0.016, door.x, 100, door.z, 22);
    expect(interiors.lockedDoorAt(door.x, 101, door.z)?.hours).toBe('shop');
    interiors.update(0.016, door.x, 100, door.z, 10);
    expect(interiors.lockedDoorAt(door.x, 101, door.z)).toBeNull();
    expect(interiors.doorNear(door.x, 101, door.z)).toEqual({ id: shop.id, kind: 'enter' });
    expect(root.children.some((o) => o.name.startsWith(`interior-patrons:${shop.id}`))).toBe(true);
    interiors.dispose();
  });

  it('deducts the price, heals capped at the maximum, and caps carried goods', () => {
    const honey = buyShopGood(10000, 80, 100, EMPTY, 12, good('honey'));
    expect(honey).toEqual({ ok: true, cash: 4000, health: 100, held: EMPTY, paid: 6000 });
    expect(buyShopGood(10000, 100, 100, EMPTY, 12, good('kleicha'))).toEqual({ ok: false, reason: 'full' });
    expect(buyShopGood(1000, 50, 100, EMPTY, 12, good('spices'))).toEqual({ ok: false, reason: 'poor' });
    expect(buyShopGood(9000, 50, 100, EMPTY, 22, good('spices'))).toEqual({ ok: false, reason: 'closed' });

    let held = EMPTY;
    let cash = 100000;
    for (let i = 0; i < SHOP_CARRY_MAX; i++) {
      const r = buyShopGood(cash, 100, 100, held, 12, good('tea_pack'));
      if (!r.ok) throw new Error(r.reason);
      expect(r.cash).toBe(cash - good('tea_pack').price);
      ({ held, cash } = r);
    }
    expect(held.tea_pack).toBe(SHOP_CARRY_MAX);
    expect(buyShopGood(cash, 100, 100, held, 12, good('tea_pack'))).toEqual({ ok: false, reason: 'carrying' });
  });
});
