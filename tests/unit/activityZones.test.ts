import { describe, expect, it } from 'vitest';
import { FOOD_STALLS } from '../../src/content/food';
import { FRONT_DOOR } from '../../src/content/frontDoor';
import { LANDMARKS } from '../../src/content/landmarks';
import { SHOP_SPOTS } from '../../src/content/shops';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { WORKSHOP } from '../../src/content/workshop';
import { makeProjection } from '../../src/engine/geo/projection';
import { landmarkZones } from '../../src/game/combat/noWeaponZones';

describe('paid activities stay out of the quiet zones', () => {
  it('keeps every shop, food stall and workshop bay outside a protected landmark and its margin', () => {
    const proj = makeProjection({ lat: 36.1898, lon: 44.009 });
    const zones = landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon));
    const spots = [
      ...SHOP_SPOTS.map((s) => ({ id: `shop ${s.id}`, lat: s.lat, lon: s.lon })),
      ...FOOD_STALLS.map((s) => ({ id: `food ${s.id}`, lat: s.lat, lon: s.lon })),
      ...WORKSHOP.yards.map((y) => ({ id: `yard ${y.id}`, lat: y.lat, lon: y.lon })),
    ];
    for (const s of spots) {
      const p = proj.toLocal(s.lat, s.lon);
      for (const zn of zones)
        expect(Math.hypot(p.x - zn.x, p.z - zn.z), `${s.id} in ${zn.id}`).toBeGreaterThan(
          zn.r + STREET_EVENT_TUNING.quietMargin,
        );
    }
  });

  it('starts a new game outside every quiet zone, with room for the snap to the nearest walk', () => {
    const proj = makeProjection({ lat: 36.1898, lon: 44.009 });
    const p = proj.toLocal(FRONT_DOOR.start.lat, FRONT_DOOR.start.lon);
    // The player lands on the nearest walk end; city walks lie well within this of any street point.
    const snap = 30;
    for (const zn of landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon)))
      expect(Math.hypot(p.x - zn.x, p.z - zn.z), `start in ${zn.id}`).toBeGreaterThan(
        zn.r + STREET_EVENT_TUNING.quietMargin + snap,
      );
  });
});
