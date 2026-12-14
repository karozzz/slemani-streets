import { gameHost } from './helpers/gameHost';
import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { readFileSync } from 'node:fs';
import { NEW_PROGRESS } from '../../src/content/character';
import { MILESTONES } from '../../src/content/features';
import { PAGES_PER_POET, POEM_PAGES, POETS } from '../../src/content/poemPages';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import { featureStore } from '../../src/game/features/featureStore';
import type { FeatureHost } from '../../src/game/features/host';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';

function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 90_600);
}

describe('poem page content', () => {
  it('has three pages per poet, unique ids, all far from the Great Mosque and Amna Suraka', () => {
    expect(PAGES_PER_POET).toBe(3);
    expect(new Set(POEM_PAGES.map((p) => p.id)).size).toBe(POEM_PAGES.length);
    for (const poet of POETS) expect(POEM_PAGES.filter((p) => p.poet === poet.id)).toHaveLength(3);
    for (const p of POEM_PAGES) {
      expect(metres(p, { lat: 35.5581, lon: 45.4406 })).toBeGreaterThan(250);
      expect(metres(p, { lat: 35.5622, lon: 45.4258 })).toBeGreaterThan(250);
    }
    expect(MILESTONES.find((m) => m.id === 'all_pages')?.atLeast).toBe(POEM_PAGES.length);
  });

  it('only poets who are no longer living, each named in every language', () => {
    for (const p of POETS) expect(p.deceased).toBe(true);
    const banned = /party|movement|حزب|پارت|بزووتنەوە/i;
    for (const lang of ['en', 'ckb', 'ar']) {
      const json = JSON.parse(readFileSync(`public/locales/${lang}/features.json`, 'utf8')) as {
        poet: Record<string, { name: string; line: string }>;
      };
      for (const p of POETS) {
        expect(json.poet[p.id]?.name).toBeTruthy();
        expect(json.poet[p.id]?.line).toBeTruthy();
        expect(`${json.poet[p.id]?.name} ${json.poet[p.id]?.line}`).not.toMatch(banned);
      }
      expect(json.poet.goran?.name).not.toMatch(/^\S+$/);
    }
  });
});

describe('finding poem pages', () => {
  it('places, finds once on foot, counts per poet and survives a save round trip', () => {
    const first = POEM_PAGES[0];
    if (!first) throw new Error('no pages');
    const host: FeatureHost = {
      root: new Group(),
      humanMaterial: new MeshBasicMaterial(),
      toWorld: (lat, lon) => (lat === first.lat && lon === first.lon ? { x: 0, z: 0 } : { x: 9000, z: 9000 }),
      toGeo: () => ({ lat: 0, lon: 0 }),
      pavement: (x, z) => ({ x, y: 0, z }),
      settled: () => true,
      inCity: () => true,
      needs: () => ({ health: 100, maxHealth: 100, armor: 100, maxArmor: 100 }),
      heal: () => undefined,
      addArmor: () => undefined,
      addCash: () => undefined,
    };
    const progress = new PlayerProgress(NEW_PROGRESS);
    const hub = new FeatureHub(progress);
    hub.bind(gameHost(host));
    const w: FeatureWorld = {
      mode: 'drive',
      x: 0.5,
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
    };
    hub.step(1 / 60, w);
    expect(hub.data.stat('pages')).toBe(0);
    hub.step(1 / 60, { ...w, mode: 'foot' });
    hub.step(1 / 60, { ...w, mode: 'foot' });
    expect(hub.data.stat('pages')).toBe(1);
    expect(featureStore.getState().page).toMatchObject({ poet: first.poet, found: 1 });
    expect(featureStore.getState().pages[first.poet]).toBe(1);
    expect(hub.data.isUnlocked('first_page')).toBe(true);
    expect(progress.toJSON().extras?.found).toContain(`page:${first.id}`);
    expect(hub.pageProbe).toHaveLength(0);
  });
});
