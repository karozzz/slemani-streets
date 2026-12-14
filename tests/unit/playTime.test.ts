import { describe, expect, it } from 'vitest';
import { NEW_PROGRESS, PROGRESS_LIMITS, ProgressSchema } from '../../src/content/character';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { salvageProgress } from '../../src/game/state/SaveMigrations';

describe('play time', () => {
  it('accumulates without counting as a change until a minute is unsaved', () => {
    const p = new PlayerProgress(NEW_PROGRESS);
    const v = p.version;
    p.addPlayTime(30);
    expect(p.version).toBe(v);
    p.addPlayTime(31);
    expect(p.version).toBe(v + 1);
    expect(p.playSeconds).toBe(61);
    expect(p.toJSON().playSeconds).toBe(61);
    expect(ProgressSchema.safeParse(p.toJSON()).success).toBe(true);
  });

  it('ignores nonsense and stops at the limit', () => {
    const p = new PlayerProgress({ ...NEW_PROGRESS, playSeconds: PROGRESS_LIMITS.playSeconds - 1 });
    p.addPlayTime(-5);
    p.addPlayTime(Number.NaN);
    expect(p.playSeconds).toBe(PROGRESS_LIMITS.playSeconds - 1);
    p.addPlayTime(100);
    expect(p.playSeconds).toBe(PROGRESS_LIMITS.playSeconds);
  });

  it('loads saves from before play time existed as zero', () => {
    const p = new PlayerProgress({ cash: 10, xp: 0, completed: [] });
    expect(p.playSeconds).toBe(0);
    p.load({ cash: 10, xp: 0, completed: [], playSeconds: 7200 });
    expect(p.playSeconds).toBe(7200);
  });

  it('salvages play time from a damaged save and keeps old saves clean', () => {
    expect(salvageProgress({ cash: 1, xp: 2, completed: [] }).repaired).toBe(false);
    expect(salvageProgress({ cash: 1, xp: 2, completed: [] }).progress.playSeconds).toBeUndefined();
    const fixed = salvageProgress({ cash: 1, xp: 2, completed: [], playSeconds: '90.4' });
    expect(fixed.progress.playSeconds).toBe(90);
    expect(fixed.repaired).toBe(true);
    expect(salvageProgress({ cash: 1, xp: 2, completed: [], playSeconds: 300 }).progress.playSeconds).toBe(300);
  });
});
