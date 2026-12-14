import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import { HOMES, HOME_TUNING, canBuy, canLieLow, homeKey, minutesOfWork, restHour } from '../../src/content/homes';
import { LANDMARKS } from '../../src/content/landmarks';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { makeProjection } from '../../src/engine/geo/projection';
import { landmarkZones } from '../../src/game/combat/noWeaponZones';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import type { HeatView } from '../../src/game/features/host';
import createHomes, { homeCommands, lieLowStore } from '../../src/game/features/modules/homes';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { gameHost } from './helpers/gameHost';

const room = HOMES[0];
const tower = HOMES[2];
if (!room || !tower) throw new Error('homes missing');

describe('home rules', () => {
  it('buys only what is not owned, at the level, with the money', () => {
    expect(canBuy(room, false, 1, room.price)).toBe('ok');
    expect(canBuy(room, true, 1, room.price)).toBe('owned');
    expect(canBuy(room, false, 1, room.price - 1)).toBe('poor');
    expect(canBuy(tower, false, 9, tower.price * 2)).toBe('level');
    expect(canBuy(tower, false, 10, tower.price)).toBe('ok');
  });

  it('lies low only while wanted and unseen', () => {
    expect(canLieLow(0, false)).toBe('notWanted');
    expect(canLieLow(2, false)).toBe('seen');
    expect(canLieLow(2, true)).toBe('ok');
  });

  it('rests until seven or nineteen', () => {
    expect(restHour('morning')).toBe(7);
    expect(restHour('evening')).toBe(19);
  });

  it('keeps prices inside an hour or two, four and ten hours of taxi work', () => {
    const [a, b, c] = HOMES.map((h) => minutesOfWork(h.price));
    expect(a).toBeGreaterThanOrEqual(60);
    expect(a).toBeLessThanOrEqual(120);
    expect(b).toBeGreaterThanOrEqual(180);
    expect(b).toBeLessThanOrEqual(360);
    expect(c).toBeGreaterThanOrEqual(400);
    expect(c).toBeLessThanOrEqual(900);
  });

  it('keeps every door out of the quiet zones', () => {
    const proj = makeProjection({ lat: 36.1898, lon: 44.009 });
    const zones = landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon));
    for (const h of HOMES) {
      const p = proj.toLocal(h.lat, h.lon);
      for (const zn of zones)
        expect(Math.hypot(p.x - zn.x, p.z - zn.z), `${h.id} near ${zn.id}`).toBeGreaterThan(
          zn.r + STREET_EVENT_TUNING.quietMargin,
        );
    }
  });
});

function world(over: Partial<FeatureWorld> = {}): FeatureWorld {
  return {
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
    ...over,
  };
}

describe('homes module', () => {
  it('buys the room, rests there, starts from it, and lies low only when unseen', () => {
    const progress = new PlayerProgress({ ...NEW_PROGRESS, cash: 100_000 });
    let health = 30;
    let hour = 12;
    let heat: HeatView = { level: 0, searching: false, area: null, escapeProgress: 0 };
    let cleared = 0;
    let saves = 0;
    const hub = new FeatureHub(progress, [createHomes()]);
    // Every home's door sits at its world point; the room's is (100, 0).
    hub.bind(
      gameHost(
        {
          root: new Group(),
          humanMaterial: new MeshBasicMaterial(),
          toWorld: (lat) => ({ x: lat === room.lat ? 100 : 5000, z: 0 }),
          toGeo: () => ({ lat: 0, lon: 0 }),
          pavement: (x, z) => ({ x, y: 0, z }),
          settled: () => true,
          inCity: () => true,
          needs: () => ({ health, maxHealth: 100, armor: 0, maxArmor: 100 }),
          heal: (n) => {
            health += n;
          },
          addArmor: () => undefined,
          addCash: (n) => progress.addCash(n),
        },
        {
          cash: () => progress.cash,
          spend: (n) => progress.spend(n),
          level: () => progress.level,
          setHour: (h) => {
            hour = h;
          },
          heat: () => heat,
          clearHeatIfUnseen: () => {
            if (!heat.searching) return false;
            cleared++;
            return true;
          },
          saveNow: () => {
            saves++;
          },
        },
      ),
    );
    const door = world({ x: 101, z: 0 });
    hub.step(1, door);
    hub.step(0.1, door);
    expect(hub.usePlace('home')).toBe(true);
    expect(homeCommands.view()?.buy).toBe('ok');
    expect(homeCommands.buy()).toBe('ok');
    expect(progress.cash).toBe(10_000);
    expect(hub.data.hasFound(homeKey(room.id))).toBe(true);
    expect(homeCommands.buy()).toBe('owned');

    expect(homeCommands.rest('morning')).toBe(true);
    expect([hour, health, hub.data.stat('nights')]).toEqual([HOME_TUNING.morning, 100, 1]);
    expect(saves).toBe(2);

    expect(hub.startPoint()).toBeNull();
    homeCommands.toggleStart();
    expect(hub.startPoint()).toEqual({ x: 100, z: 0 });

    // Seen: refused with the reason. Unseen: three seconds at the door clear the heat.
    heat = { level: 2, searching: false, area: null, escapeProgress: 0 };
    const wanted = world({ x: 101, z: 0, heat: 2 });
    expect(hub.prompt(wanted, true)?.labelKey).toBe('home.lieLowPrompt');
    expect(hub.interact(wanted, true)).toBe(true);
    expect(lieLowStore.getState().state?.kind).toBe('seen');
    heat = { level: 2, searching: true, area: { x: 0, z: 0, radius: 200 }, escapeProgress: 0.2 };
    expect(hub.interact(wanted, true)).toBe(true);
    hub.step(1.5, wanted);
    expect(cleared).toBe(0);
    hub.step(1.6, wanted);
    expect(cleared).toBe(1);
    expect(lieLowStore.getState().state?.kind).toBe('clear');
  });
});
