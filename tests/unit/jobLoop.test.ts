import { describe, expect, it } from 'vitest';
import { JOB_KINDS } from '../../src/content/jobs';
import { DEFAULT_CHARACTER } from '../../src/content/character';
import {
  DAILY_GOAL,
  JOB_LOOP,
  JOB_XP,
  NEW_JOB_SLICE,
  dailyJob,
  finishJob,
  jobPay,
  jobSliceOf,
  jobUnlockLevel,
  payMultiplier,
} from '../../src/content/progression';
import { outfitLockLevel } from '../../src/content/shops';
import { salvageProgress } from '../../src/game/state/SaveMigrations';

describe('side-job loop', () => {
  it('adds the streak bonus from the second job on, capped, and boosts the job of the day', () => {
    expect(jobPay(1000, 1, 1, false)).toEqual({ amount: 1000, streakBonus: 0 });
    expect(jobPay(1000, 1, 3, false).streakBonus).toBe(Math.round(1000 * 2 * JOB_LOOP.streakStep));
    expect(jobPay(1000, 1, 99, false).streakBonus).toBe(Math.round(1000 * JOB_LOOP.streakCap));
    expect(jobPay(1000, 6, 0, true).amount).toBe(Math.round(1000 * payMultiplier(6) * (1 + JOB_LOOP.dailyBoost)));
  });

  it('cycles every job as job of the day within five days, never the same two days running', () => {
    const week = Array.from({ length: JOB_KINDS.length }, (_, d) => dailyJob(20000 + d));
    expect(new Set(week).size).toBe(JOB_KINDS.length);
    for (let d = 0; d < 30; d++) expect(dailyJob(d)).not.toBe(dailyJob(d + 1));
  });

  it('opens the guest ride at level 2 and the bread round at level 4; the rest from the start', () => {
    expect(JOB_KINDS.map(jobUnlockLevel)).toEqual([1, 1, 1, 4, 2]);
  });

  it('keeps the streak and the day count through a save, and starts fresh on an old or damaged one', () => {
    const slice = { streak: 4, day: 20400, done: 2 };
    const raw = {
      cash: 0,
      xp: 0,
      completed: [],
      extras: { stats: {}, milestones: [], found: [], slices: { jobs: slice } },
    };
    const loaded = salvageProgress(JSON.parse(JSON.stringify(raw))).progress.extras?.slices?.jobs;
    expect(jobSliceOf(loaded)).toEqual(slice);
    expect(jobSliceOf(undefined)).toEqual(NEW_JOB_SLICE);
    expect(jobSliceOf({ streak: -1, day: 1, done: 0 })).toEqual(NEW_JOB_SLICE);
  });

  it('pays the daily goal once, on the day the third job is finished, and counts a new day from zero', () => {
    let s = NEW_JOB_SLICE;
    const bonuses: number[] = [];
    for (let i = 0; i < DAILY_GOAL.jobs + 1; i++) {
      const r = finishJob(s, 100);
      s = r.slice;
      bonuses.push(r.bonus);
    }
    expect(bonuses).toEqual([0, 0, DAILY_GOAL.bonus, 0]);
    expect(finishJob(s, 101)).toEqual({ slice: { ...s, day: 101, done: 1 }, bonus: 0 });
  });

  it('gives more XP for more effort and keeps the suit for level 5', () => {
    expect(JOB_XP.guest).toBeGreaterThan(JOB_XP.taxi);
    expect(JOB_XP.bread).toBeGreaterThan(JOB_XP.delivery);
    expect(JOB_XP.delivery).toBeGreaterThan(JOB_XP.tea);
    const suit = { ...DEFAULT_CHARACTER, outfit: 'm_formal' as const };
    expect(outfitLockLevel(4, DEFAULT_CHARACTER, suit)).toBe(5);
    expect(outfitLockLevel(5, DEFAULT_CHARACTER, suit)).toBe(0);
    expect(outfitLockLevel(1, suit, suit)).toBe(0);
  });
});
