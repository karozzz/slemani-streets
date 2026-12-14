import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { STAT_IDS } from '../../src/content/features';
import { LANDMARKS } from '../../src/content/landmarks';
import { ROUTE } from '../../src/content/map';
import { RACE_ROUTES, RACE_TUNING } from '../../src/content/races';
import { STREET_EVENT_TUNING } from '../../src/content/streetEvents';
import { makeProjection } from '../../src/engine/geo/projection';
import { decodeMap } from '../../src/engine/streaming/MapFormat';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest';
import { landmarkZones } from '../../src/game/combat/noWeaponZones';
import { FeatureLedger } from '../../src/game/features/FeatureLedger';
import { RaceDirector, medalFor, nextBest, raceBlocked, toCentis } from '../../src/game/features/raceDirector';
import { salvageProgress } from '../../src/game/state/SaveMigrations';
import { buildRouteGraph, nearestEdge } from '../../src/ui/map/RouteGraph';
import { MODULES_OFF } from '../../src/content/cityModules';

const CITY = 'public/city';
const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${CITY}/manifest.json`, 'utf8')));
const proj = makeProjection(manifest.origin);
const world = (routeIndex: number) =>
  (RACE_ROUTES[routeIndex]?.checkpoints ?? []).map(([lat, lon]) => proj.toLocal(lat, lon));

describe('race director', () => {
  const pts = [
    { x: 0, z: 0 },
    { x: 100, z: 0 },
    { x: 200, z: 0 },
  ];
  it('counts down, then takes the checkpoints in order only and finishes with the elapsed time', () => {
    const d = new RaceDirector(14);
    d.start(pts, 3);
    expect(d.step(1, 200, 0)).toBeNull();
    expect(d.step(2, 0, 0)).toEqual({ kind: 'go' });
    // Standing on the last checkpoint first does not count: checkpoint 1 is still next.
    expect(d.step(1, 200, 0)).toBeNull();
    expect(d.next).toBe(1);
    expect(d.step(1, 110, 5)).toEqual({ kind: 'checkpoint', index: 1 });
    expect(d.step(1, 120, 0)).toBeNull();
    expect(d.step(1, 190, 0)).toEqual({ kind: 'finish', seconds: 4 });
    expect(d.phase).toBe('idle');
  });

  it('misses a checkpoint passed outside the radius', () => {
    const d = new RaceDirector(14);
    d.start(pts, 1);
    d.step(1, 0, 0);
    expect(d.step(1, 100, 15)).toBeNull();
  });
});

describe('start gate', () => {
  it('refuses while a job, an errand or a story chapter runs', () => {
    expect(raceBlocked({ missionActive: false })).toBe(false);
    expect(raceBlocked({ missionActive: true })).toBe(true);
    expect(raceBlocked({ missionActive: false, jobActive: true })).toBe(true);
    expect(raceBlocked({ missionActive: false, jobActive: false, errandActive: true })).toBe(true);
  });
});

describe('medals and best time', () => {
  const m = { gold: 100, silver: 120, bronze: 150 };
  it('gives each medal up to and including its time', () => {
    expect(medalFor(100, m)).toBe(3);
    expect(medalFor(100.01, m)).toBe(2);
    expect(medalFor(120, m)).toBe(2);
    expect(medalFor(150, m)).toBe(1);
    expect(medalFor(150.01, m)).toBe(0);
  });
  it('only ever improves the saved best', () => {
    expect(nextBest(0, 9000)).toBe(9000);
    expect(nextBest(9000, 9500)).toBe(9000);
    expect(nextBest(9000, 8800)).toBe(8800);
    expect(toCentis(0.001)).toBe(1);
  });
  it('saves the best and medal in the profile and keeps them through a save round trip', () => {
    for (const r of RACE_ROUTES) {
      expect(STAT_IDS).toContain(`lap_${r.id}_cs`);
      expect(STAT_IDS).toContain(`lap_${r.id}_m`);
    }
    const ledger = new FeatureLedger(null);
    ledger.set('lap_gulan_cs', nextBest(ledger.stat('lap_gulan_cs'), toCentis(321.456)));
    ledger.set('lap_gulan_m', 2);
    const raw: unknown = JSON.parse(JSON.stringify({ cash: 0, xp: 0, completed: [], extras: ledger.toSave() }));
    const back = new FeatureLedger(salvageProgress(raw).progress.extras ?? null);
    expect(back.stat('lap_gulan_cs')).toBe(32146);
    expect(back.stat('lap_gulan_m')).toBe(2);
  });
});

// Placed in Erbil: skipped while this city has the module off (src/content/cityModules.ts).
describe.skipIf(MODULES_OFF.has('races'))('race routes', () => {
  it('keeps every checkpoint outside the quiet zones and their margin', () => {
    const zones = landmarkZones(LANDMARKS, (lat, lon) => proj.toLocal(lat, lon));
    expect(zones.length).toBeGreaterThan(0);
    RACE_ROUTES.forEach((r, i) => {
      world(i).forEach((p, j) => {
        for (const zn of zones) {
          expect(Math.hypot(p.x - zn.x, p.z - zn.z), `${r.id} #${j} in ${zn.id}`).toBeGreaterThan(
            zn.r + STREET_EVENT_TUNING.quietMargin + RACE_TUNING.passRadius,
          );
        }
      });
    });
  });

  it('leaves no stretch of more than 1.1 km between two checkpoints', () => {
    RACE_ROUTES.forEach((r, i) => {
      const w = world(i);
      w.slice(1).forEach((p, j) => {
        const q = w[j];
        if (q) expect(Math.hypot(p.x - q.x, p.z - q.z), `${r.id} #${j}→#${j + 1}`).toBeLessThan(1100);
      });
    });
  });

  it('puts every checkpoint on a road of the GPS route graph', () => {
    const b = gunzipSync(readFileSync(`${CITY}/map.binz`));
    const map = decodeMap(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
    const graph = buildRouteGraph(map, ROUTE.classCost, ROUTE.snapM);
    const hit = { edge: 0, t: 0, dist: 0 };
    RACE_ROUTES.forEach((r, i) => {
      world(i).forEach((p, j) => {
        expect(nearestEdge(graph, p.x, p.z, 8, hit), `${r.id} #${j} off the road`).toBe(true);
      });
    });
  });
});
