import { describe, expect, it } from 'vitest';
import { MAP_STYLE } from '../../src/content/map';
import { applyPalette, autoCentreYaw, clampUiScale, livePalette, paletteFor } from '../../src/game/a11y';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, migrateSettings, parseSettings } from '../../src/game/state/Settings';

const GAMEPLAY = ['objective', 'job', 'waypoint', 'enemy', 'route', 'checkpoint', 'gate'] as const;

describe('colour-blind palette table', () => {
  it('off is today’s colours; every preset keeps the gameplay colours apart from each other', () => {
    expect(paletteFor('off').objective).toBe('#ffc04a');
    expect(paletteFor('off').heat).toHaveLength(5);
    for (const mode of ['deuteranopia', 'protanopia', 'tritanopia'] as const) {
      const p = paletteFor(mode);
      expect(p.heat).toHaveLength(5);
      expect(p.roads).toHaveLength(8);
      // Objective, job, waypoint and enemy blips must never share a colour.
      expect(new Set([p.objective, p.job, p.waypoint, p.enemy]).size).toBe(4);
      expect(p.enemy).not.toBe(paletteFor('off').enemy);
      for (const k of GAMEPLAY) expect(p[k]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('applying a preset rewrites the map style in place and bumps the version; off restores it', () => {
    const before = livePalette.version;
    applyPalette('tritanopia');
    expect(MAP_STYLE.enemy).toBe(paletteFor('tritanopia').enemy);
    expect(MAP_STYLE.roads[0]?.color).toBe(paletteFor('tritanopia').roads[0]);
    expect(livePalette.version).toBe(before + 1);
    applyPalette('tritanopia');
    expect(livePalette.version).toBe(before + 1);
    applyPalette('off');
    expect(MAP_STYLE.enemy).toBe('#e8453c');
    expect(MAP_STYLE.route.objective).toBe('#3fd0ff');
  });
});

describe('text size and camera', () => {
  it('ui scale is held to 90–150 % in 5 % steps', () => {
    expect(clampUiScale(0.5)).toBe(0.9);
    expect(clampUiScale(2)).toBe(1.5);
    expect(clampUiScale(1.123)).toBe(1.1);
    expect(clampUiScale(Number.NaN)).toBe(1);
    expect(parseSettings({ uiScale: 9 }).uiScale).toBe(1.5);
    expect(parseSettings({ uiScale: 'big' }).uiScale).toBe(1);
  });

  it('auto-centre waits for idle look, then eases toward behind the player the short way round', () => {
    expect(autoCentreYaw(0, 1, 0.5, 0.1)).toBe(0);
    const y = autoCentreYaw(3, -3, 2, 0.1);
    expect(y).toBeGreaterThan(3);
  });
});

describe('settings v3 → v4', () => {
  it('large text carries into the large caption size; the new keys arrive at their defaults', () => {
    expect(SETTINGS_VERSION).toBe(4);
    expect(migrateSettings({ v: 3, largeText: true, keys: {} })).toEqual({
      v: 4,
      largeText: true,
      keys: {},
      subtitleSize: 'large',
    });
    const s = parseSettings({ v: 3, largeText: false, quality: 'low' });
    expect(s.subtitleSize).toBe('medium');
    expect(s.quality).toBe('low');
    expect(s.colourBlind).toBe('off');
    expect(s.subtitles).toBe(true);
    expect(s.uiScale).toBe(DEFAULT_SETTINGS.uiScale);
    // A v4 save's own caption size is kept.
    expect(parseSettings({ v: 4, largeText: true, subtitleSize: 'small' }).subtitleSize).toBe('small');
  });
});
