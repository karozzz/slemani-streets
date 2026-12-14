import { describe, expect, it } from 'vitest';
import { NEW_FEATURE_SAVE } from '../../src/content/features';
import { ProgressSchema } from '../../src/content/character';
import { PlayerProgress, levelForXp, levelProgress, xpForLevel } from '../../src/game/state/PlayerProgress';

describe('levels', () => {
  it('starts at level 1 and needs more XP for every level', () => {
    expect(levelForXp(0)).toBe(1);
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(100);
    let prevStep = 0;
    for (let l = 2; l < 20; l++) {
      const step = xpForLevel(l + 1) - xpForLevel(l);
      expect(step).toBeGreaterThan(prevStep);
      prevStep = step;
      expect(levelForXp(xpForLevel(l))).toBe(l);
      expect(levelForXp(xpForLevel(l) - 1)).toBe(l - 1);
    }
    expect(levelProgress(50)).toBeCloseTo(0.5, 5);
  });
});

describe('player progress (money, XP, missions)', () => {
  it('earns, spends, levels up and remembers missions', () => {
    const p = new PlayerProgress({ cash: 500, xp: 0, completed: [] });
    p.addCash(1500);
    expect(p.cash).toBe(2000);
    expect(p.spend(5000)).toBe(false);
    expect(p.spend(800)).toBe(true);
    expect(p.cash).toBe(1200);
    expect(p.addXp(40)).toBeNull();
    expect(p.addXp(80)).toBe(2);
    p.complete('welcome_home');
    expect(p.hasCompleted('welcome_home')).toBe(true);
    expect(p.toJSON()).toEqual({
      cash: 1200,
      xp: 120,
      completed: ['welcome_home'],
      playSeconds: 0,
      extras: NEW_FEATURE_SAVE,
    });
    const v = p.version;
    p.addCash(1);
    expect(p.version).toBeGreaterThan(v);
  });

  it('holds a checkpoint, bumps the version only on change, and saves it only when set', () => {
    const p = new PlayerProgress({ cash: 1, xp: 0, completed: [] });
    expect(p.toJSON()).not.toHaveProperty('checkpoint');
    const v = p.version;
    p.setCheckpoint(null);
    expect(p.version).toBe(v);
    p.setCheckpoint({ mission: 'ch2_collectors', step: 3 });
    expect(p.version).toBe(v + 1);
    p.setCheckpoint({ mission: 'ch2_collectors', step: 3 });
    expect(p.version).toBe(v + 1);
    const json = p.toJSON();
    expect(json.checkpoint).toEqual({ mission: 'ch2_collectors', step: 3 });
    expect(ProgressSchema.safeParse(json).success).toBe(true);
    const back = new PlayerProgress(json);
    expect(back.checkpoint).toEqual({ mission: 'ch2_collectors', step: 3 });
    p.setCheckpoint(null);
    expect(p.toJSON()).not.toHaveProperty('checkpoint');
    back.load({ cash: 1, xp: 0, completed: [] });
    expect(back.checkpoint).toBeNull();
  });

  it('never goes negative or past the save limits', () => {
    const p = new PlayerProgress({ cash: 10, xp: 0, completed: [] });
    p.addCash(-100);
    expect(p.cash).toBe(0);
    p.addCash(5e12);
    expect(p.cash).toBe(1_000_000_000);
  });
});

describe('character content', () => {
  it('keeps the skin tone count in sync with the ped palette', async () => {
    const { SKIN_TONE_COUNT } = await import('../../src/content/character');
    const { SKIN_TONES } = await import('../../src/content/pedestrians');
    expect(SKIN_TONE_COUNT).toBe(SKIN_TONES.length);
  });
});
