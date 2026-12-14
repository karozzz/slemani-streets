import { describe, expect, it } from 'vitest';
import {
  STEP_LONGEST,
  STEP_PATCHES,
  STEP_SHORTEST,
  footstepInterval,
  footstepWeight,
  type StepSurface,
} from '../../src/engine/audio/mapping';
import type { FeatureWorld } from '../../src/game/features/FeatureHub';
import type { ModuleHost } from '../../src/game/features/host';
import createFootsteps, { footfall, stepSurface } from '../../src/game/features/modules/footsteps';

describe('footstep cadence (G22)', () => {
  it('standing still makes no steps', () => {
    expect(footstepInterval(0)).toBe(Infinity);
    expect(footstepInterval(0.2)).toBe(Infinity);
    expect(footstepInterval(Number.NaN)).toBe(Infinity);
  });

  it('at run speed a step comes at least every 0.6 s', () => {
    expect(footstepInterval(4.2)).toBeLessThanOrEqual(0.6);
  });

  it('faster means shorter steps, never past the bounds', () => {
    let prev = Infinity;
    for (let v = 0.5; v <= 20; v += 0.25) {
      const i = footstepInterval(v);
      expect(i).toBeLessThanOrEqual(prev);
      expect(i).toBeGreaterThanOrEqual(STEP_SHORTEST);
      expect(i).toBeLessThanOrEqual(STEP_LONGEST);
      prev = i;
    }
  });

  it('slow is soft, walking is a walk, running and sprinting land heavy', () => {
    expect(footstepWeight(1)).toBe('soft');
    expect(footstepWeight(1.8)).toBe('walk');
    expect(footstepWeight(4.2)).toBe('run');
    expect(footstepWeight(6.8)).toBe('run');
  });

  it('every ground class maps to a patch, and the surface follows indoors and pavement', () => {
    for (const s of [
      'pavement',
      'asphalt',
      'grass',
      'earth',
      'stone',
      'indoor',
    ] as const satisfies readonly StepSurface[]) {
      expect(STEP_PATCHES[s].level).toBeGreaterThan(0);
      expect(STEP_PATCHES[s].decay).toBeGreaterThan(0);
    }
    expect(stepSurface(true, true)).toBe('indoor');
    expect(stepSurface(false, true)).toBe('pavement');
    expect(stepSurface(false, false)).toBe('asphalt');
    expect(stepSurface(false, false, 'grass')).toBe('grass');
    expect(stepSurface(false, true, 'grass')).toBe('pavement');
    expect(stepSurface(false, false, 'earth')).toBe('earth');
    // Stairs and landmark precincts are stone, except on their lawns; indoors still wins.
    expect(stepSurface(false, true, 'other', true)).toBe('stone');
    expect(stepSurface(false, false, 'grass', true)).toBe('grass');
    expect(stepSurface(true, false, 'other', true)).toBe('indoor');
  });
});

describe('footsteps follow the animated feet', () => {
  it('sound once per foot put down, not on a timer of their own', () => {
    const sounds: string[] = [];
    const host = {
      sound: (id: string) => sounds.push(id),
      pavement: () => null,
      ground: () => 'other',
      zones: () => [],
      dust: () => undefined,
    } as unknown as ModuleHost;
    const steps = createFootsteps();
    steps.bind(host);
    const w = {
      mode: 'foot',
      x: 0,
      y: 0,
      z: 0,
      speed: 4.2,
      travelling: false,
      knockedOut: false,
      indoors: false,
    } as FeatureWorld;
    // a run at 1.4 cycles/s for 3 s: a foot lands at pi/2 + k*pi, so 2 * 1.4 * 3 = 8.4 footfalls
    const dt = 1 / 60;
    for (let i = 0; i <= 180; i++) {
      w.gaitPhase = 2 * Math.PI * 1.4 * i * dt;
      steps.step?.(dt, w);
    }
    expect(sounds).toHaveLength(8);
    expect(footfall(Math.PI / 2 - 1e-6)).toBe(-1);
    expect(footfall(Math.PI / 2)).toBe(0);
  });
});
