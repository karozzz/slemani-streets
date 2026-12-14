import { FEATURE_MODULE_IDS } from '../../src/game/features/moduleIds';
import { beforeEach, describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import { DAILY_POOL, DAY_LIST } from '../../src/content/dayList';
import { localDay } from '../../src/content/progression';
import { allBits, pickTasks, streakOnNewDay, taskProgress } from '../../src/game/features/dayList';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import createDayList, { listView } from '../../src/game/features/modules/dayList';
import { gameStore } from '../../src/game/state/GameStore';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { gameHost } from './helpers/gameHost';
import { MODULES_OFF } from '../../src/content/cityModules';

const DAY_MS = 86_400_000;

describe('day list maths', () => {
  it('starts a day at local midnight', () => {
    const utcMidnight = 20_000 * DAY_MS;
    expect(localDay(utcMidnight, 0)).toBe(20_000);
    expect(localDay(utcMidnight - 1, 0)).toBe(19_999);
    // Erbil is UTC+3 (offset -180): 21:00 UTC is already the next local day.
    expect(localDay(utcMidnight - 3 * 3_600_000, -180)).toBe(20_000);
    expect(localDay(utcMidnight - 3 * 3_600_000 - 1, -180)).toBe(19_999);
  });

  it('draws the same three different tasks for the same day and seed', () => {
    for (let day = 20_000; day < 20_050; day++) {
      const a = pickTasks(day, DAY_LIST.seed, DAILY_POOL, 3).map((t) => t.id);
      expect(pickTasks(day, DAY_LIST.seed, DAILY_POOL, 3).map((t) => t.id)).toEqual(a);
      expect(new Set(a).size).toBe(3);
    }
    const days = new Set<string>();
    for (let day = 20_000; day < 20_010; day++)
      days.add(
        pickTasks(day, DAY_LIST.seed, DAILY_POOL, 3)
          .map((t) => t.id)
          .join(),
      );
    expect(days.size).toBeGreaterThan(5);
  });

  it('keeps a streak only after a finished yesterday', () => {
    const full = allBits(3);
    expect(streakOnNewDay({ day: 9, done: full, streak: 4 }, 10, 3)).toBe(4);
    expect(streakOnNewDay({ day: 9, done: 0b011, streak: 4 }, 10, 3)).toBe(0);
    expect(streakOnNewDay({ day: 8, done: full, streak: 4 }, 10, 3)).toBe(0);
    expect(taskProgress(7, 3)).toBe(4);
    expect(taskProgress(2, 3)).toBe(0);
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

// Placed in Erbil: skipped while this city has the module off (src/content/cityModules.ts).
describe.skipIf(MODULES_OFF.has('dayList'))('dayList module', () => {
  beforeEach(() => gameStore.setState({ waypoint: null }));

  it('walks a new profile through the welcome list, then three tasks a day with a streak', () => {
    let clock = 20_000 * DAY_MS + 12 * 3_600_000;
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress, [createDayList(() => clock)]);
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
          needs: () => ({ health: 100, maxHealth: 100, armor: 0, maxArmor: 100 }),
          heal: () => undefined,
          addArmor: () => undefined,
          addCash: (n) => progress.addCash(n),
        },
        { addXp: (n) => void progress.addXp(n), waypoint: () => gameStore.getState().waypoint },
      ),
    );
    const tick = (over: Partial<FeatureWorld> = {}): void => hub.step(0.6, world(over));

    tick();
    expect(listView.getState().mode).toBe('welcome');
    expect(listView.getState().rows.map((r) => r.id)).toEqual(['tea', 'car', 'waypoint', 'eat', 'photo', 'job']);
    hub.record('teaCups', 1);
    tick();
    expect(listView.getState().rows.find((r) => r.id === 'tea')?.done).toBe(true);
    expect(progress.xp).toBe(20);

    const cash = progress.cash;
    tick({ mode: 'drive' });
    gameStore.setState({ waypoint: { x: 10, z: 20 } });
    hub.record('meals', 1);
    hub.record('photos', 1);
    hub.record('deliveries', 1);
    tick();
    expect(hub.data.stat('welcome')).toBe(63);
    expect(progress.cash).toBe(cash + DAY_LIST.welcomeReward);
    expect(hub.data.unlockedList()).toContain('welcome_done');
    const day1 = listView.getState();
    expect(day1.mode).toBe('today');
    expect(day1.rows).toHaveLength(3);

    // Finish today's three by growing each task's stats.
    const today = pickTasks(
      20_000,
      DAY_LIST.seed,
      DAILY_POOL.filter((t) => !t.requires || FEATURE_MODULE_IDS.has(t.requires)),
      3,
    );
    expect(day1.rows.map((r) => r.id)).toEqual(today.map((t) => t.id));
    const before = progress.cash;
    for (const t of today) hub.record(t.stats[0] ?? 'teaCups', t.amount);
    tick();
    const reward = today.reduce((n, t) => n + t.reward, 0) + DAY_LIST.allDoneBonus;
    expect(progress.cash).toBe(before + reward);
    expect(listView.getState().streak).toBe(1);

    // Next day: new tasks, streak kept. The day after a skipped one: back to zero.
    clock += DAY_MS;
    tick();
    expect(hub.data.stat('d_day')).toBe(20_001);
    expect(listView.getState().done).toBe(0);
    expect(listView.getState().streak).toBe(1);
    clock += 2 * DAY_MS;
    tick();
    expect(listView.getState().streak).toBe(0);
  });
});
