import { describe, expect, it, vi } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS } from '../../src/content/character';
import { STAT_IDS } from '../../src/content/features';
import { XP_PER_STAT, payMultiplier, perksAt, perksBetween, xpFor } from '../../src/content/progression';
import { FeatureHub } from '../../src/game/features/FeatureHub';
import createXp from '../../src/game/features/modules/xp';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { gameHost } from './helpers/gameHost';

describe('progression table', () => {
  it('gives XP for thanks and none for harm', () => {
    // Side jobs give JOB_XP per finished job instead (jobLoop.test.ts).
    expect(xpFor('fares', 1)).toBe(0);
    expect(xpFor('streetHelp', 1)).toBe(20);
    expect(xpFor('dominoWins', 1)).toBe(15);
    expect(xpFor('streetHelp', 0)).toBe(0);
    for (const harm of ['knockouts', 'highestHeat', 'heatEscapes'] as const) expect(xpFor(harm, 5)).toBe(0);
    // Missions grant their own XP on completion; counting them here would pay twice.
    for (const own of ['chapters', 'sideJobs'] as const) expect(XP_PER_STAT[own]).toBeUndefined();
    for (const id of Object.keys(XP_PER_STAT)) expect(STAT_IDS).toContain(id);
  });

  it('opens perks by level', () => {
    expect(perksAt(1)).toEqual([]);
    expect(perksAt(3)).toEqual(['guestJob', 'paints', 'smg']);
    expect(perksAt(10)).toHaveLength(9);
    expect(perksBetween(4, 6)).toEqual(['shotgun', 'smartWear', 'flat2']);
    expect(perksBetween(6, 6)).toEqual([]);
  });

  it('raises job pay 2 % a level, 10 % at level 6, capped at 20 %', () => {
    expect(payMultiplier(1)).toBe(1);
    expect(payMultiplier(6)).toBeCloseTo(1.1, 10);
    expect(payMultiplier(11)).toBeCloseTo(1.2, 10);
    expect(payMultiplier(50)).toBeCloseTo(1.2, 10);
  });
});

describe('xp module', () => {
  it('awards XP when a fare is recorded and announces the perks of a level crossed', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const notify = vi.fn();
    const hub = new FeatureHub(progress, [createXp()]);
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
          addCash: () => undefined,
        },
        { addXp: (n) => void progress.addXp(n), level: () => progress.level, notify },
      ),
    );
    hub.record('streetHelp', 1);
    expect(progress.xp).toBe(20);
    hub.record('walkedM', 500);
    expect(progress.xp).toBe(20);
    // Level 3 needs 100 + 255 XP: 18 street helps cross it.
    for (let i = 0; i < 17; i++) hub.record('streetHelp', 1);
    expect(progress.level).toBe(3);
    expect(notify.mock.calls.map((c) => c[0])).toEqual(['xp.perk.guestJob', 'xp.perk.paints', 'xp.perk.smg']);
  });
});
