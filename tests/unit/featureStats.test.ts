import { beforeEach, describe, expect, it } from 'vitest';
import { NEW_PROGRESS, ProgressSchema } from '../../src/content/character';
import { FeatureSaveSchema, MILESTONES, STAT_DEFS, STAT_IDS, STAT_TUNING } from '../../src/content/features';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import { FeatureLedger } from '../../src/game/features/FeatureLedger';
import { featureStore } from '../../src/game/features/featureStore';
import { SpeedFilter, TravelMeter } from '../../src/game/features/travelMeter';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { migrateProgress, salvageProgress } from '../../src/game/state/SaveMigrations';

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

describe('feature content', () => {
  it('shows every stat once and every milestone uses a known stat', () => {
    expect(new Set(STAT_DEFS.map((d) => d.id)).size).toBe(STAT_DEFS.length);
    expect(STAT_DEFS.map((d) => d.id).sort()).toEqual([...STAT_IDS].sort());
    for (const m of MILESTONES) {
      if (m.stat !== undefined) expect(STAT_IDS).toContain(m.stat);
      else expect(m.found).toMatch(/^[a-z]+$/);
    }
  });

  it('never rewards harm to people or knockouts', () => {
    for (const m of MILESTONES) expect(['knockouts', 'highestHeat']).not.toContain(m.stat);
  });
});

describe('FeatureLedger', () => {
  it('adds totals, keeps peaks and ignores bad amounts', () => {
    const l = new FeatureLedger();
    l.add('walkedM', 12.5);
    l.add('walkedM', -4);
    l.add('walkedM', Number.NaN);
    l.add('walkedM', Number.POSITIVE_INFINITY);
    expect(l.stat('walkedM')).toBe(12.5);
    expect(l.peak('topSpeedKmh', 90)).toBe(true);
    expect(l.peak('topSpeedKmh', 60)).toBe(false);
    l.add('topSpeedKmh', 70);
    expect(l.stat('topSpeedKmh')).toBe(90);
  });

  it('unlocks each milestone once', () => {
    const l = new FeatureLedger();
    l.add('teaCups', 1);
    expect(l.checkMilestones(MILESTONES).map((m) => m.id)).toEqual(['first_tea']);
    expect(l.checkMilestones(MILESTONES)).toHaveLength(0);
    expect(l.isUnlocked('first_tea')).toBe(true);
  });

  it('counts found one-offs by kind and round-trips through the save schema', () => {
    const l = new FeatureLedger();
    expect(l.markFound('page:nali')).toBe(true);
    expect(l.markFound('page:nali')).toBe(false);
    l.markFound('photo:saray');
    l.add('drivenM', 1234.9);
    expect(l.foundCount('page')).toBe(1);
    const save = FeatureSaveSchema.parse(l.toSave());
    expect(save.stats.drivenM).toBe(1234);
    const back = new FeatureLedger(save);
    expect(back.hasFound('photo:saray')).toBe(true);
    expect(back.stat('drivenM')).toBe(1234);
  });

  it('keeps stats it does not know (newer builds)', () => {
    const l = new FeatureLedger({ stats: { futureStat: 7 }, milestones: ['future_one'], found: [] });
    expect(l.toSave()).toEqual({ stats: { futureStat: 7 }, milestones: ['future_one'], found: [] });
  });
});

describe('TravelMeter', () => {
  it('counts walking and driving, re-anchors on teleports and mode changes, never counts flying', () => {
    const m = new TravelMeter(25);
    expect(m.step('foot', 0, 0).walked).toBe(0);
    expect(m.step('foot', 3, 4).walked).toBe(5);
    expect(m.step('foot', 500, 4).walked).toBe(0);
    expect(m.step('drive', 510, 4).driven).toBe(0);
    expect(m.step('drive', 520, 4).driven).toBe(10);
    m.step('fly', 530, 4);
    expect(m.step('fly', 540, 4)).toEqual({ walked: 0, driven: 0 });
  });
});

describe('SpeedFilter', () => {
  it('ignores a one-step spike but follows a held speed', () => {
    const f = new SpeedFilter(0.4);
    expect(f.step(1 / 60, 100)).toBeLessThan(5);
    let v = 0;
    for (let i = 0; i < 180; i++) v = f.step(1 / 60, 40);
    expect(v).toBeCloseTo(40, 1);
  });
});

describe('FeatureHub', () => {
  beforeEach(() => featureStore.setState({ stats: {}, milestones: [], unlock: null, playMinutes: 0 }));

  it('measures walking and unlocks a milestone that is saved at once', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    for (let i = 0; i <= 260; i++) hub.step(1 / 60, world({ x: i * 2 }));
    expect(hub.data.stat('walkedM')).toBeCloseTo(520, 5);
    expect(featureStore.getState().unlock?.milestone).toBe('first_steps');
    const saved = ProgressSchema.parse(progress.toJSON());
    expect(saved.extras?.milestones).toContain('first_steps');
  });

  it('marks distance as a change only every flushSeconds; a save-time flush rides along quietly', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    const v = progress.version;
    hub.step(0.5, world({ x: 0 }));
    hub.step(0.5, world({ x: 10 }));
    expect(progress.version).toBe(v);
    hub.step(STAT_TUNING.flushSeconds, world({ x: 20 }));
    expect(progress.version).toBe(v + 1);
    expect(progress.extras?.stats.walkedM).toBe(20);
    hub.step(0.5, world({ x: 30 }));
    hub.flush();
    expect(progress.version).toBe(v + 1);
    expect(progress.extras?.stats.walkedM).toBe(30);
  });

  it('counts police escapes from the combat counter, not from heat being cleared by a retry', () => {
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.step(0.1, world({ heat: 2, escapes: 4 }));
    hub.step(0.1, world({ heat: 0, escapes: 4 }));
    expect(hub.data.stat('heatEscapes')).toBe(0);
    hub.step(0.1, world({ heat: 0, escapes: 5 }));
    expect(hub.data.stat('heatEscapes')).toBe(1);
  });

  it('seeds chapters and side jobs from an old save without extras', () => {
    const progress = new PlayerProgress({ ...NEW_PROGRESS, completed: ['ch1_homecoming', 'ch2_collectors'] });
    const hub = new FeatureHub(progress);
    expect(hub.data.stat('chapters')).toBe(2);
    expect(hub.data.isUnlocked('homecoming')).toBe(true);
  });

  it('seeds chapters from an old save loaded over a new game (the way the game boots)', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    progress.load({ ...NEW_PROGRESS, completed: ['ch1_homecoming', 'ch2_collectors'] });
    hub.sync();
    expect(hub.data.stat('chapters')).toBe(2);
    expect(hub.data.isUnlocked('homecoming')).toBe(true);
  });

  it('publishes a recorded event at once (the game may be paused)', () => {
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.record('teaCups', 2);
    expect(featureStore.getState().stats.teaCups).toBe(2);
  });

  it('counts missions, cash, top speed and knockouts', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    hub.onMissionComplete(true, 1500);
    hub.onMissionComplete(false, 200);
    for (let i = 0; i < 300; i++) hub.step(1 / 60, world({ mode: 'drive', carSpeed: 30 }));
    hub.step(0.1, world({ knockedOut: true }));
    hub.step(0.1, world({ knockedOut: true }));
    const d = hub.data;
    expect([d.stat('chapters'), d.stat('sideJobs'), d.stat('cashEarned')]).toEqual([1, 1, 1700]);
    expect(d.stat('topSpeedKmh')).toBe(108);
    expect(d.stat('knockouts')).toBe(1);
    expect(d.isUnlocked('homecoming')).toBe(true);
  });

  it('starts over from a save loaded elsewhere and never writes stale data back', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    hub.record('teaCups', 3);
    progress.load({ ...NEW_PROGRESS, extras: { stats: { teaCups: 40 }, milestones: [], found: [] } });
    expect(hub.data.stat('teaCups')).toBe(40);
    hub.record('teaCups', 1);
    hub.flush();
    expect(progress.extras?.stats.teaCups).toBe(41);
    progress.load(NEW_PROGRESS);
    expect(hub.data.stat('teaCups')).toBe(0);
  });

  it('counts nothing while fast travelling', () => {
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.step(0.1, world({ x: 0 }));
    hub.step(0.1, world({ x: 10, travelling: true }));
    hub.step(0.1, world({ x: 20 }));
    expect(hub.data.stat('walkedM')).toBe(0);
  });
});

describe('save migration of extras', () => {
  const extras = { stats: { walkedM: 10 }, milestones: ['first_tea'], found: ['page:nali'] };

  it('keeps extras through migration with and without a checkpoint', () => {
    expect(migrateProgress({ ...NEW_PROGRESS, extras }).extras).toEqual(extras);
    expect(
      migrateProgress({ ...NEW_PROGRESS, checkpoint: { mission: 'ch1_homecoming', step: 1 }, extras }).extras,
    ).toEqual(extras);
  });

  it('salvage keeps good extras and drops a damaged block without losing the rest', () => {
    expect(salvageProgress({ cash: 5, xp: 1, completed: [], extras })).toEqual({
      progress: { cash: 5, xp: 1, completed: [], extras },
      repaired: false,
    });
    const bad = salvageProgress({ cash: 5, xp: 1, completed: [], extras: { stats: { walkedM: -1 } } });
    expect(bad.repaired).toBe(true);
    expect(bad.progress).toEqual({ cash: 5, xp: 1, completed: [] });
  });
});
