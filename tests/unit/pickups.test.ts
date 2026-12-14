import { gameHost } from './helpers/gameHost';
import { describe, expect, it } from 'vitest';
import { Group, MeshBasicMaterial } from 'three/webgpu';
import { PICKUP_RULES, PICKUP_SPOTS, PICKUP_TUNING } from '../../src/content/pickups';
import { NEW_PROGRESS } from '../../src/content/character';
import { FeatureHub, type FeatureWorld } from '../../src/game/features/FeatureHub';
import type { FeatureHost } from '../../src/game/features/host';
import { PickupField, useful, type PlayerNeeds } from '../../src/game/features/pickupField';
import { featureStore } from '../../src/game/features/featureStore';
import { nearestOnWalks } from '../../src/game/features/walkSnap';
import { PlayerProgress } from '../../src/game/state/PlayerProgress';

const HURT: PlayerNeeds = { health: 40, maxHealth: 100, armor: 0, maxArmor: 100 };
const FULL: PlayerNeeds = { health: 100, maxHealth: 100, armor: 100, maxArmor: 100 };

describe('pickup content', () => {
  it('has every kind, sane rules, and keeps every pickup (even snapped) away from the Great Mosque and Amna Suraka', () => {
    const kinds = new Set(PICKUP_SPOTS.map((p) => p.kind));
    expect([...kinds].sort()).toEqual(['armour', 'firstAid', 'tea']);
    for (const r of Object.values(PICKUP_RULES)) expect(r.health + r.armor).toBeGreaterThan(0);
    const memorials = [
      { lat: 35.5581, lon: 45.4406 },
      { lat: 35.5622, lon: 45.4258 },
    ];
    for (const p of PICKUP_SPOTS) {
      const limit = (p.kind === 'armour' ? 400 : 150) + PICKUP_TUNING.snapRadius;
      for (const m of memorials) {
        const metres = Math.hypot((p.lat - m.lat) * 111_000, (p.lon - m.lon) * 90_600);
        expect(metres).toBeGreaterThan(limit);
      }
    }
  });
});

describe('PickupField', () => {
  it('only gives what helps', () => {
    expect(useful('tea', HURT)).toBe(true);
    expect(useful('tea', FULL)).toBe(false);
    expect(useful('armour', { ...FULL, armor: 30 })).toBe(true);
  });

  it('claims within reach once placed, then respawns after the kind time', () => {
    const f = new PickupField([{ id: 'a', kind: 'tea', lat: 35.55, lon: 45.43 }], () => ({ x: 0, z: 0 }));
    const p = f.items[0];
    if (!p) throw new Error('no item');
    expect(f.claimable(0, 0, 0, 1.5, HURT)).toBeNull();
    Object.assign(p, { x: 1, y: 0, z: 0, placed: true });
    expect(f.claimable(0, 0, 0, 1.5, FULL)).toBeNull();
    expect(f.claimable(0, 5, 0, 1.5, HURT)).toBeNull();
    expect(f.claimable(0, 0, 0, 1.5, HURT)).toBe(p);
    f.take(p);
    expect(f.claimable(0, 0, 0, 1.5, HURT)).toBeNull();
    f.tick(PICKUP_RULES.tea.respawnSeconds - 1);
    expect(f.claimable(0, 0, 0, 1.5, HURT)).toBeNull();
    f.tick(1);
    expect(f.claimable(0, 0, 0, 1.5, HURT)).toBe(p);
  });
});

describe('pickups through the feature hub', () => {
  it('places on walkable ground, heals on foot only, counts tea and shows the chip', () => {
    const spot = PICKUP_SPOTS.find((s) => s.kind === 'tea');
    if (!spot) throw new Error('no tea');
    let health = 40;
    const healed: number[] = [];
    const host: FeatureHost = {
      root: new Group(),
      humanMaterial: new MeshBasicMaterial(),
      toGeo: () => ({ lat: 0, lon: 0 }),
      toWorld: (lat, lon) => (lat === spot.lat && lon === spot.lon ? { x: 10, z: 10 } : { x: 5000, z: 5000 }),
      pavement: (x, z) => ({ x: x + 1, y: 2, z }),
      settled: () => true,
      inCity: () => true,
      needs: () => ({ health, maxHealth: 100, armor: 0, maxArmor: 100 }),
      heal: (n) => {
        healed.push(n);
        health += n;
      },
      addArmor: () => undefined,
      addCash: () => undefined,
    };
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.bind(gameHost(host));
    const w: FeatureWorld = {
      mode: 'drive',
      x: 11,
      y: 2,
      z: 10,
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
    expect(healed).toEqual([]);
    hub.step(1 / 60, { ...w, mode: 'foot' });
    expect(healed).toEqual([PICKUP_RULES.tea.health]);
    expect(hub.data.stat('teaCups')).toBe(1);
    expect(featureStore.getState().pickup?.kind).toBe('tea');
    hub.step(1 / 60, { ...w, mode: 'foot' });
    expect(healed).toHaveLength(1);
    hub.render(1 / 60, 11, 10);
  });

  it('waits for the area to settle before placing', () => {
    let settled = false;
    const host: FeatureHost = {
      root: new Group(),
      humanMaterial: new MeshBasicMaterial(),
      toWorld: () => ({ x: 0, z: 0 }),
      toGeo: () => ({ lat: 0, lon: 0 }),
      pavement: (x, z) => ({ x, y: 0, z }),
      settled: () => settled,
      inCity: () => true,
      needs: () => HURT,
      heal: () => undefined,
      addArmor: () => undefined,
      addCash: () => undefined,
    };
    const hub = new FeatureHub(new PlayerProgress(NEW_PROGRESS));
    hub.bind(gameHost(host));
    const w: FeatureWorld = {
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
    };
    hub.step(1 / 60, w);
    expect(hub.pickupProbe).toHaveLength(0);
    settled = true;
    for (let i = 0; i < 40; i++) hub.step(1 / 60, w);
    expect(hub.pickupProbe.length).toBe(PICKUP_SPOTS.length);
  });
});

describe('nearestOnWalks', () => {
  it('finds the closest point on any polyline with its height, within the radius only', () => {
    const walk = (pts: number[]) => ({
      id: 0,
      chunk: 'c',
      points: new Float32Array(pts),
      lengths: new Float32Array(pts.length / 3),
      length: Math.hypot((pts[3] ?? 0) - (pts[0] ?? 0), (pts[5] ?? 0) - (pts[2] ?? 0)),
      density: 0,
      kind: 0,
    });
    const walks = [walk([0, 1, 0, 10, 2, 0]), walk([0, 5, 5, 10, 5, 5])];
    const out = { x: 0, y: 0, z: 0, found: false };
    nearestOnWalks(walks, 5, 1, 20, out);
    expect(out).toEqual({ x: 5, y: 1.5, z: 0, found: true });
    nearestOnWalks(walks, 5, 4, 20, out);
    expect(out.z).toBe(5);
    expect(nearestOnWalks(walks, 50, 50, 5, out).found).toBe(false);
  });
});
