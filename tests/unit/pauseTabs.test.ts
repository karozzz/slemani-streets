import { describe, expect, it } from 'vitest';
import { KEY_GROUPS, PAUSE_TABS, getLastTab, nextTabIndex, setLastTab } from '../../src/ui/screens/pauseTabs';

describe('nextTabIndex', () => {
  it('moves right in LTR and wraps', () => {
    expect(nextTabIndex(0, 4, 'ArrowRight', false)).toBe(1);
    expect(nextTabIndex(3, 4, 'ArrowRight', false)).toBe(0);
    expect(nextTabIndex(0, 4, 'ArrowLeft', false)).toBe(3);
  });
  it('flips arrows in RTL', () => {
    expect(nextTabIndex(0, 4, 'ArrowLeft', true)).toBe(1);
    expect(nextTabIndex(0, 4, 'ArrowRight', true)).toBe(3);
  });
  it('handles Home/End and ignores other keys', () => {
    expect(nextTabIndex(2, 4, 'Home', true)).toBe(0);
    expect(nextTabIndex(1, 4, 'End', false)).toBe(3);
    expect(nextTabIndex(1, 4, 'Enter', false)).toBeNull();
    expect(nextTabIndex(0, 0, 'ArrowRight', false)).toBeNull();
  });
});

describe('pause tab state', () => {
  it('remembers the last tab', () => {
    expect(getLastTab()).toBe('game');
    setLastTab('controls');
    expect(getLastTab()).toBe('controls');
    expect(PAUSE_TABS).toContain(getLastTab());
  });
  it('lists unique actions per group', () => {
    for (const g of KEY_GROUPS) {
      const actions = g.rows.map((r) => r.action);
      expect(new Set(actions).size).toBe(actions.length);
    }
  });
});
