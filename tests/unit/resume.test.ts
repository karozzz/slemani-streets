import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { NEW_PROGRESS, type Progress } from '../../src/content/character';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import type { FeatureHost } from '../../src/game/features/host';
import createResume from '../../src/game/features/modules/resume';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';
import { RESUME, ResumePointSchema, resumeStart, worthWriting } from '../../src/game/state/ResumePoint';
import { gameHost } from './helpers/gameHost';

const inCity = (x: number, z: number): boolean => Math.abs(x) < 6000 && Math.abs(z) < 6000;
const point = { x: 120, z: -40, yaw: 1, mode: 'foot' as const, hour: 18.5, health: 70, armor: 10 };

describe('resume point', () => {
  it('parses a good point and rejects damaged ones', () => {
    expect(ResumePointSchema.safeParse(point).success).toBe(true);
    expect(ResumePointSchema.safeParse(null).success).toBe(true);
    for (const bad of [
      { ...point, x: Number.NaN },
      { ...point, hour: 30 },
      { ...point, mode: 'fly' },
      { ...point, health: -5 },
      { x: 1 },
      'here',
    ])
      expect(ResumePointSchema.safeParse(bad).success).toBe(false);
  });

  it('falls back (null) outside the city and never resumes nearly dead', () => {
    expect(resumeStart({ ...point, x: 9000 }, inCity)).toBeNull();
    expect(resumeStart(null, inCity)).toBeNull();
    expect(resumeStart(point, inCity)).toEqual({
      x: 120,
      z: -40,
      yaw: 1,
      mode: 'foot',
      hour: 18.5,
      health: 70,
      armor: 10,
    });
    expect(resumeStart({ ...point, mode: 'drive' }, inCity)?.mode).toBe('drive');
    expect(resumeStart({ ...point, health: 3 }, inCity)?.health).toBe(RESUME.minHealth);
  });

  it('writes only after a real change', () => {
    expect(worthWriting(null, point)).toBe(true);
    expect(worthWriting(point, { ...point, x: point.x + 0.5 })).toBe(false);
    expect(worthWriting(point, { ...point, x: point.x + 3 })).toBe(true);
    expect(worthWriting(point, { ...point, hour: point.hour + 0.1 })).toBe(true);
    expect(worthWriting(point, { ...point, health: 40 })).toBe(true);
  });
});

const base: FeatureHost = {
  root: new Group(),
  humanMaterial: new MeshBasicMaterial(),
  toWorld: () => ({ x: 0, z: 0 }),
  toGeo: () => ({ lat: 0, lon: 0 }),
  pavement: () => null,
  settled: () => false,
  inCity,
  needs: () => ({ health: 64, maxHealth: 100, armor: 20, maxArmor: 100 }),
  heal: () => undefined,
  addArmor: () => undefined,
  addCash: () => undefined,
};

function world(over: Partial<FeatureWorld>): FeatureWorld {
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

function hubFor(saved: Progress): FeatureHub {
  const hub = new FeatureHub(new PlayerProgress(saved), [createResume()]);
  hub.bind(gameHost(base));
  return hub;
}

describe('resume module', () => {
  it('saves the last outdoor spot and gives it back on Continue after a reload', () => {
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress, [createResume()]);
    hub.bind(gameHost(base));
    expect(hub.startPoint()).toBeNull();
    hub.step(0.1, world({ x: 210, z: 35, hour: 21.25 }));
    // Fast travel and rooms never become the resume point.
    hub.step(0.1, world({ x: 900, z: 900, travelling: true }));
    hub.step(0.1, world({ x: 5, z: 5, indoors: true }));
    hub.beforeSave();
    expect(hubFor(progress.toJSON()).startPoint()).toEqual({
      x: 210,
      z: 35,
      yaw: 0,
      mode: 'foot',
      hour: 21.25,
      health: 64,
      armor: 20,
    });
  });

  it('starts at the default spot when the saved point is damaged', () => {
    const saved: Progress = {
      ...NEW_PROGRESS,
      extras: { stats: {}, milestones: [], found: [], slices: { resume: { x: 'far', z: 2 } } },
    };
    expect(hubFor(saved).startPoint()).toBeNull();
  });
});
