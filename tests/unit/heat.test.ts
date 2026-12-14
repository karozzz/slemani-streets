import { describe, expect, it } from 'vitest';
import { HEAT_RULES } from '../../src/content/combat';
import { Heat } from '../../src/game/systems/Heat';

/** Steps `update` for `seconds` and returns the first non-'none' event. */
function unseen(h: Heat, seconds: number, px = 0, pz = 0, dt = 0.1): string {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    const e = h.update(dt, false, px, pz);
    if (e !== 'none') return e;
  }
  return 'none';
}

describe('heat: reporting crimes', () => {
  it('starts calm', () => {
    const h = new Heat();
    expect(h.level).toBe(0);
    expect(h.points).toBe(0);
    expect(h.searching).toBe(false);
    expect(h.searchArea).toBeNull();
    expect(h.escapeProgress).toBe(0);
  });

  it('ignores unwitnessed crimes', () => {
    const h = new Heat();
    expect(h.report('murder', false, 5, 5)).toBe('none');
    expect(h.level).toBe(0);
    expect(h.points).toBe(0);
  });

  it('adds the crime points and applies the minimum level of the crime', () => {
    const h = new Heat();
    expect(h.report('gunfire', true, 0, 0)).toBe('raised');
    expect(h.points).toBe(HEAT_RULES.points.gunfire);
    expect(h.level).toBe(1);

    const m = new Heat();
    expect(m.report('murder', true, 0, 0)).toBe('raised');
    expect(m.points).toBe(HEAT_RULES.points.murder);
    expect(m.level).toBe(2);

    const c = new Heat();
    c.report('copMurder', true, 0, 0);
    expect(c.level).toBe(3);
  });

  it('raises the level as points cross the thresholds', () => {
    const h = new Heat();
    const levels: number[] = [];
    for (let i = 0; i < 40; i++) {
      h.report('murder', true, 0, 0);
      levels.push(h.level);
    }
    expect(levels[0]).toBe(2);
    expect(levels.at(-1)).toBe(5);
    for (let i = 1; i < levels.length; i++) expect(levels[i]).toBeGreaterThanOrEqual(levels[i - 1] ?? 0);
    expect(h.points).toBe(40 * HEAT_RULES.points.murder);
    const t = HEAT_RULES.thresholds;
    const exact = new Heat();
    for (let i = 0; i < t[1]; i++) exact.report('gunfire', true, 0, 0);
    expect(exact.points).toBe(t[1]);
    expect(exact.level).toBe(2);
  });

  it('never goes above 5', () => {
    const h = new Heat();
    for (let i = 0; i < 100; i++) h.report('copMurder', true, 0, 0);
    expect(h.level).toBe(5);
  });

  it('never lowers the level on a lesser crime, and reports none when the level is unchanged', () => {
    const h = new Heat();
    h.report('copMurder', true, 0, 0);
    expect(h.level).toBe(3);
    expect(h.report('gunfire', true, 0, 0)).toBe('none');
    expect(h.level).toBe(3);
  });
});

describe('heat: escaping', () => {
  it('clears after escapeSeconds unseen, for each level', () => {
    for (let level = 1; level <= 5; level++) {
      const h = new Heat();
      while (h.level < level) h.report('murder', true, 0, 0);
      const secs = HEAT_RULES.escapeSeconds[h.level - 1] ?? 0;
      expect(unseen(h, secs - 1)).toBe('none');
      expect(h.level).toBeGreaterThan(0);
      expect(unseen(h, 2)).toBe('cleared');
      expect(h.level).toBe(0);
      expect(h.points).toBe(0);
      expect(h.searching).toBe(false);
    }
  });

  it('is searching around the last seen position once sight is lost, with the level radius', () => {
    const h = new Heat();
    h.report('gunfire', true, 10, 20);
    expect(h.searching).toBe(false);
    h.update(0.1, true, 12, 22);
    expect(h.searching).toBe(false);
    h.update(0.1, false, 14, 24);
    expect(h.searching).toBe(true);
    expect(h.searchArea).toEqual({ x: 12, z: 22, radius: HEAT_RULES.searchRadius[0] });
  });

  it('reports escape progress from 0 to 1', () => {
    const h = new Heat();
    h.report('gunfire', true, 0, 0);
    const total = HEAT_RULES.escapeSeconds[0];
    h.update(total / 2, false, 0, 0);
    expect(h.escapeProgress).toBeCloseTo(0.5, 6);
    h.update(total / 4, false, 0, 0);
    expect(h.escapeProgress).toBeCloseTo(0.75, 6);
  });

  it('runs the timer outsideFactor times faster outside the search circle', () => {
    const inside = new Heat();
    inside.report('gunfire', true, 0, 0);
    const outside = new Heat();
    outside.report('gunfire', true, 0, 0);
    const radius = HEAT_RULES.searchRadius[0];
    inside.update(1, false, radius - 1, 0);
    outside.update(1, false, radius + 1, 0);
    expect(outside.escapeProgress).toBeCloseTo(HEAT_RULES.outsideFactor * inside.escapeProgress, 6);

    const total = HEAT_RULES.escapeSeconds[0];
    const fast = new Heat();
    fast.report('gunfire', true, 0, 0);
    expect(unseen(fast, total / 3 + 0.5, radius + 50, 0)).toBe('cleared');
    const slow = new Heat();
    slow.report('gunfire', true, 0, 0);
    expect(unseen(slow, total / 3 + 0.5, 0, 0)).toBe('none');
  });

  it('resets the timer and follows the player while seen', () => {
    const h = new Heat();
    h.report('gunfire', true, 0, 0);
    const total = HEAT_RULES.escapeSeconds[0];
    expect(unseen(h, total - 1)).toBe('none');
    expect(h.escapeProgress).toBeGreaterThan(0.8);
    expect(h.update(0.1, true, 30, 40)).toBe('none');
    expect(h.escapeProgress).toBe(0);
    expect(h.searching).toBe(false);
    expect(unseen(h, total - 1, 30, 40)).toBe('none');
    h.update(0.1, false, 30, 40);
    expect(h.searchArea).toEqual({ x: 30, z: 40, radius: HEAT_RULES.searchRadius[0] });
  });

  it('a new witnessed crime restarts the timer and moves the search centre', () => {
    const h = new Heat();
    h.report('gunfire', true, 0, 0);
    const total = HEAT_RULES.escapeSeconds[0];
    expect(unseen(h, total - 1)).toBe('none');
    h.report('gunfire', true, 100, 100);
    expect(h.escapeProgress).toBe(0);
    h.update(0.1, false, 100, 100);
    expect(h.searchArea?.x).toBe(100);
    expect(h.searchArea?.z).toBe(100);
    expect(unseen(h, total - 1, 100, 100)).toBe('none');
  });

  it('does nothing at level 0 and clear() resets everything', () => {
    const h = new Heat();
    expect(h.update(100, false, 0, 0)).toBe('none');
    h.report('murder', true, 0, 0);
    h.update(1, false, 0, 0);
    h.clear();
    expect(h.level).toBe(0);
    expect(h.points).toBe(0);
    expect(h.searching).toBe(false);
    expect(h.escapeProgress).toBe(0);
  });
});
