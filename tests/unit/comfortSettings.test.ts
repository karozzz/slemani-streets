import { describe, expect, it } from 'vitest';
import { latch } from '../../src/engine/input/latch';
import { DEFAULT_SETTINGS, migrateSettings, parseSettings } from '../../src/game/state/Settings';

describe('settings read back from storage (G19)', () => {
  it('a save from before the comfort settings keeps its values and gains the new keys at their defaults', () => {
    const old = { quality: 'low', volume: 0.4, sensitivity: 2, storyMissions: false };
    const s = parseSettings(old);
    expect(s.quality).toBe('low');
    expect(s.volume).toBe(0.4);
    expect(s.sensitivity).toBe(2);
    expect(s.invertLook).toBe(false);
    expect(s.sprintMode).toBe('hold');
    expect(s.crouchMode).toBe('toggle');
    expect(s.sfxVolume).toBe(1);
    expect(s.leftHanded).toBe(false);
    expect(s.reducedViolence).toBe(false);
    expect(s.showTips).toBe(true);
  });

  it('a bad value falls back alone; the good ones next to it stay', () => {
    const s = parseSettings({
      invertLook: true,
      sprintMode: 'sometimes',
      sfxVolume: 3,
      leftHanded: 'yes',
      largeText: true,
      showTips: 'no',
    });
    expect(s.showTips).toBe(true);
    expect(s.invertLook).toBe(true);
    expect(s.largeText).toBe(true);
    expect(s.sprintMode).toBe('hold');
    expect(s.sfxVolume).toBe(1);
    expect(s.leftHanded).toBe(false);
  });

  it('anything that is not a settings object gives the defaults', () => {
    for (const junk of [null, 42, 'x', [], undefined]) expect(parseSettings(junk)).toEqual(DEFAULT_SETTINGS);
  });

  it('the reduced-violence default is today’s behaviour until G decides', () => {
    expect(DEFAULT_SETTINGS.reducedViolence).toBe(false);
  });
});

describe('latch (hold / toggle)', () => {
  it('hold follows the button', () => {
    expect(latch('hold', false, true, true)).toBe(true);
    expect(latch('hold', true, false, true)).toBe(true);
    expect(latch('hold', true, false, false)).toBe(false);
  });

  it('toggle flips on each fresh press and ignores holding and letting go', () => {
    let on = false;
    on = latch('toggle', on, true, true);
    expect(on).toBe(true);
    on = latch('toggle', on, false, true);
    expect(on).toBe(true);
    on = latch('toggle', on, false, false);
    expect(on).toBe(true);
    on = latch('toggle', on, true, true);
    expect(on).toBe(false);
  });
});

describe('settings migration (v1 → v2)', () => {
  it('a v1 save with the stats panel on turns the debug section on; graphics keys gain defaults', () => {
    const s = parseSettings({ showStats: true, quality: 'medium' });
    expect(s.debug).toBe(true);
    expect(s.showStats).toBe(true);
    expect(s.resolution).toBe('auto');
    expect(s.shadows).toBe('auto');
    expect(s.crowd).toBe('full');
    expect(s.drawDistance).toBe('normal');
  });
  it('a v2 save keeps its own debug choice', () => {
    expect(parseSettings({ v: 2, showStats: true, debug: false }).debug).toBe(false);
    expect(migrateSettings({ v: 2, debug: false })).toEqual({ v: 4, debug: false, keys: {} });
  });
});
