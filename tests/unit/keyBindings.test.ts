import { describe, expect, it } from 'vitest';
import { bindingsFrom, findConflicts, keyLabel, rebound, sanitizeOverrides } from '../../src/engine/input/bindings';
import { axisCurve } from '../../src/engine/input/GamepadInput';
import { parseSettings, migrateSettings, SETTINGS_VERSION } from '../../src/game/state/Settings';

describe('key bindings', () => {
  it('has no conflicts in the default layout (foot and drive may share Space, R and C)', () => {
    expect(findConflicts(bindingsFrom({}))).toEqual({});
  });

  it('flags a clash in the same context, a clash with a both-context action, and reserved keys', () => {
    const c = findConflicts(bindingsFrom({ jump: 'KeyR', horn: 'KeyF', fists: 'KeyM' }));
    expect(c.jump).toBe('reload');
    expect(c.reload).toBe('jump');
    expect(c.horn).toBe('interact');
    expect(c.fists).toBe('reserved');
    // Drive and foot never clash: horn on Space next to jump on Space is fine.
    expect(findConflicts(bindingsFrom({ horn: 'Space', handbrake: 'KeyX' }))).toEqual({});
  });

  it('replaces the primary key, keeps the extras, and drops an override set back to default', () => {
    expect(bindingsFrom({ forward: 'KeyI' }).forward).toEqual(['KeyI', 'ArrowUp']);
    expect(bindingsFrom({ forward: 'ArrowUp' }).forward).toEqual(['ArrowUp']);
    expect(rebound({ jump: 'KeyX' }, 'jump', 'Space')).toEqual({});
    expect(rebound({}, 'jump', 'KeyX')).toEqual({ jump: 'KeyX' });
  });

  it('drops unknown actions and malformed codes from storage', () => {
    expect(sanitizeOverrides({ jump: 'KeyX', nope: 'KeyY', horn: '<script>', toString: 'KeyZ' })).toEqual({
      jump: 'KeyX',
    });
  });

  it('labels codes as key caps', () => {
    expect(['KeyW', 'Digit3', 'ShiftLeft', 'ControlLeft', 'ArrowUp', 'Space'].map(keyLabel)).toEqual([
      'W',
      '3',
      'Shift',
      'Ctrl',
      '↑',
      'Space',
    ]);
  });
});

describe('settings migration for keys', () => {
  it('brings a v2 save to v3 with the default layout and keeps a v3 layout', () => {
    expect(migrateSettings({ v: 2, volume: 0.5 })).toMatchObject({ v: SETTINGS_VERSION, keys: {} });
    expect(parseSettings({ v: 2 }).keys).toEqual({});
    expect(parseSettings({ v: 3, keys: { jump: 'KeyX', bogus: 'KeyY' } }).keys).toEqual({ jump: 'KeyX' });
    expect(parseSettings({ v: 3, keys: 'broken' }).keys).toEqual({});
  });
});

describe('steering curve', () => {
  it('ignores the dead zone, keeps the sign, reaches full lock and is gentle near centre', () => {
    expect(axisCurve(0.05)).toBe(0);
    expect(axisCurve(1)).toBeCloseTo(1);
    expect(axisCurve(-1)).toBeCloseTo(-1);
    const half = axisCurve(0.54);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.5);
    expect(axisCurve(-0.54)).toBeCloseTo(-half);
  });
});
