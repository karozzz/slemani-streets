import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import { FOOD_ITEMS, FOOD_STALLS, FOOD_TUNING, buyFood, type FoodItem } from '../../src/content/food';
import { LANDMARKS } from '../../src/content/landmarks';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { makeProjection } from '../../src/engine/geo/projection';
import { landmarkZones } from '../../src/game/combat/noWeaponZones';
import { FeatureHub } from '../../src/game/features/FeatureHub';
import createFood, { foodCommands } from '../../src/game/features/modules/food';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import type { FeatureWorld } from '../../src/game/features/FeatureHub';
import { gameHost } from './helpers/gameHost';
import { MODULES_OFF } from '../../src/content/cityModules';

const STILL: FeatureWorld = {
  mode: 'foot',
  x: 0,
  y: 0,
  z: 0,
  carSpeed: 0,
  heat: 0,
  escapes: 0,
  knockedOut: false,
  travelling: false,
  missionActive: false,
  indoors: false,
  hour: 12,
  speed: 0,
  yaw: 0,
};

function item(id: FoodItem['id']): FoodItem {
  const found = FOOD_ITEMS.find((i) => i.id === id);
  if (!found) throw new Error(`no ${id}`);
  return found;
}

describe('buyFood', () => {
  it('sells a kebab at 3,000 IQD and 40 health: 500 left, 90 health', () => {
    expect(buyFood(3000, 40, 100, 12, item('kebab'))).toEqual({ ok: true, cash: 500, health: 90, paid: 2500 });
  });

  it('refuses a second kebab for money, takes nothing at full health, and is closed before seven', () => {
    expect(buyFood(500, 90, 100, 12, item('kebab'))).toEqual({ ok: false, reason: 'poor' });
    expect(buyFood(9000, 100, 100, 12, item('tea'))).toEqual({ ok: false, reason: 'full' });
    expect(buyFood(9000, 10, 100, 3, item('tea'))).toEqual({ ok: false, reason: 'closed' });
    expect(buyFood(9000, 10, 100, 7, item('tea')).ok).toBe(true);
  });

  it('caps healing at max health', () => {
    expect(buyFood(9000, 95, 100, 12, item('kebab'))).toMatchObject({ ok: true, health: 100 });
    expect(buyFood(9000, 1, 100, 12, item('dolma'))).toMatchObject({ ok: true, health: 100, cash: 4000 });
  });
});

// Placed in Erbil: skipped while this city has the module off (src/content/cityModules.ts).
describe.skipIf(MODULES_OFF.has('food'))('food stalls', () => {
  it('keeps every stall out of the quiet zones and 80 m clear of sacred places and memorials', () => {
    const proj = makeProjection({ lat: 36.1898, lon: 44.009 });
    const zones = landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon));
    expect(zones.length).toBeGreaterThan(3);
    for (const s of FOOD_STALLS) {
      const p = proj.toLocal(s.lat, s.lon);
      for (const zn of zones) {
        const gap = zn.flags.some((f) => f === 'sacred' || f === 'memorial')
          ? FOOD_TUNING.sacredGapM
          : STREET_EVENT_TUNING.quietMargin;
        expect(Math.hypot(p.x - zn.x, p.z - zn.z), `${s.id} near ${zn.id}`).toBeGreaterThan(zn.r + gap);
      }
    }
  });

  it('charges, heals and counts a meal through the module', () => {
    let cash = 3000;
    let health = 40;
    const sounds: string[] = [];
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS), [createFood()]);
    hub.bind(
      gameHost(
        {
          root: new Group(),
          humanMaterial: new MeshBasicMaterial(),
          toWorld: () => ({ x: 0, z: 0 }),
          toGeo: () => ({ lat: 0, lon: 0 }),
          pavement: () => null,
          settled: () => false,
          inCity: () => true,
          needs: () => ({ health, maxHealth: 100, armor: 0, maxArmor: 100 }),
          heal: (n) => {
            health += n;
          },
          addArmor: () => undefined,
          addCash: () => undefined,
        },
        {
          cash: () => cash,
          spend: (n) => {
            if (n > cash) return false;
            cash -= n;
            return true;
          },
          sound: (kind) => void sounds.push(kind),
        },
      ),
    );
    expect(foodCommands.buy('kebab')).toMatchObject({ ok: true });
    expect([cash, health, hub.data.stat('meals')]).toEqual([500, 90, 1]);
    // The panel pauses the game: the meal sounds once play resumes.
    expect(sounds).toEqual([]);
    hub.step(0.1, { ...STILL, x: 9e6 });
    expect(sounds).toEqual(['coin', 'sip']);
    expect(foodCommands.buy('kebab')).toEqual({ ok: false, reason: 'poor' });
    expect([cash, health, hub.data.stat('meals')]).toEqual([500, 90, 1]);
  });
});
