import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LANDMARK_OVERRIDES } from '../../src/content/landmarkModels';
import { LANDMARK_PLACES } from '../../src/content/map';
import { clearWalks } from '../../src/engine/nav/clearWalks';
import { decodeNav, type NavData } from '../../src/engine/nav/NavData';
import { pedestrianNav } from '../../src/engine/nav/pedestrianNav';
import { distanceToPolygonEdge, insideFootprint } from '../../src/engine/geo/polygon';
import { makeProjection } from '../../src/engine/geo/projection';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest';

const CITY = 'public/city';
const manifest = WorldManifestSchema.parse(JSON.parse(readFileSync(`${CITY}/manifest.json`, 'utf8')));
const proj = makeProjection(manifest.origin);
const pedestrianAreas = LANDMARK_OVERRIDES.flatMap((o) =>
  o.areas
    .filter((a) => a.pedestrian)
    .map((a) => ({ polygon: a.outline, margin: a.margin, links: a.walkLinks, laneWalks: a.laneWalks })),
);
const crowdClearings = LANDMARK_OVERRIDES.flatMap((o) =>
  o.areas.filter((a) => a.clearCrowd).map((a) => ({ polygon: a.outline, margin: a.margin })),
);

/** A chunk's nav as the game has it once loaded (City: pedestrian precincts, then crowd clearings). */
const navs = new Map<string, NavData | null>();
function chunkNav(cx: number, cz: number): NavData | null {
  const file = `${CITY}/nav/${cx}_${cz}.binz`;
  if (!navs.has(file)) {
    const b = existsSync(file) ? gunzipSync(readFileSync(file)) : null;
    const nav = b ? decodeNav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : null;
    navs.set(file, nav && clearWalks(pedestrianNav(nav, pedestrianAreas, manifest.chunkSize), crowdClearings));
  }
  return navs.get(file) ?? null;
}

/** Distance from (x, z) to a polyline's points [start, start + count) in `p` (x, y, z triplets). */
function toLine(p: Float32Array, start: number, count: number, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < count; i++) {
    const ax = p[(start + i) * 3] ?? 0;
    const az = p[(start + i) * 3 + 2] ?? 0;
    const dx = (p[(start + i + 1) * 3] ?? 0) - ax;
    const dz = (p[(start + i + 1) * 3 + 2] ?? 0) - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** Landmarks whose footprint is open ground people walk on, not a building's walls. */
const OPEN_SITES = new Set(['erbil_citadel', 'erbil_citadel_inside', 'shar_park', 'qaysari_bazaar']);

const strings = (lang: string): Record<string, string> =>
  (JSON.parse(readFileSync(`public/locales/${lang}/common.json`, 'utf8')) as { place: Record<string, string> }).place;

// Landmark markers (named places with an on-foot arrival view) are placed per city; Slemani's are not placed yet.
describe.skipIf(LANDMARK_PLACES.length === 0)('landmarks on the map', () => {
  it('gives every hand-modelled landmark exactly one marker', () => {
    const owners = new Map<string, string[]>();
    for (const p of LANDMARK_PLACES)
      for (const m of p.landmark?.models ?? []) owners.set(m, [...(owners.get(m) ?? []), p.id]);
    for (const o of LANDMARK_OVERRIDES) expect(owners.get(o.id), o.id).toHaveLength(1);
    for (const m of owners.keys())
      expect(
        LANDMARK_OVERRIDES.some((o) => o.id === m),
        m,
      ).toBe(true);
  });

  it('names every landmark in Sorani, English and Arabic', () => {
    const [en, ckb, ar] = ['en', 'ckb', 'ar'].map(strings);
    for (const p of LANDMARK_PLACES) {
      const key = p.nameKey.slice('place.'.length);
      expect(en?.[key], p.id).toMatch(/^[A-Z]/);
      // Arabic script, not an English fallback.
      expect(ckb?.[key], p.id).toMatch(/[؀-ۿ]/);
      expect(ar?.[key], p.id).toMatch(/[؀-ۿ]/);
    }
  });

  it('lands the player on a crowd walk, off the carriageway and outside buildings, near the landmark', () => {
    for (const p of LANDMARK_PLACES) {
      const lm = p.landmark;
      if (!lm) continue;
      const { x, z } = proj.toLocal(lm.view.lat, lm.view.lon);
      const cx = Math.floor(x / manifest.chunkSize);
      const cz = Math.floor(z / manifest.chunkSize);
      let walk = Infinity;
      let road = Infinity;
      for (let i = cx - 1; i <= cx + 1; i++)
        for (let j = cz - 1; j <= cz + 1; j++) {
          const nav = chunkNav(i, j);
          if (!nav) continue;
          for (const w of nav.walks) walk = Math.min(walk, toLine(nav.points, w.pointStart, w.pointCount, x, z));
          for (const e of nav.edges)
            road = Math.min(road, toLine(nav.points, e.pointStart, e.pointCount, x, z) - e.width / 2);
        }
      expect(walk, `${p.id}: metres to the nearest crowd walk`).toBeLessThan(1.5);
      expect(road, `${p.id}: metres off the nearest carriageway`).toBeGreaterThan(0.5);
      // Never inside a building's footprint; open sites (a park or bazaar outline, the Citadel's paved top) are fine.
      const onPrecinct = pedestrianAreas.some((a) => insideFootprint(x, z, a.polygon, a.margin));
      for (const o of LANDMARK_OVERRIDES)
        if (!OPEN_SITES.has(o.id))
          expect(insideFootprint(x, z, o.footprint, o.margin), `${p.id} in ${o.id}`).toBe(false);
      const models = LANDMARK_OVERRIDES.filter((o) => lm.models.includes(o.id));
      // A park's footprint is one small part (Sami: the memorial): its areas cover the rest.
      const outlines = models.flatMap((o) => [o.footprint, ...o.areas.map((a) => a.outline)]);
      const near = onPrecinct ? 0 : Math.min(...outlines.map((o) => distanceToPolygonEdge(x, z, o)));
      expect(near, `${p.id}: metres to its model`).toBeLessThan(200);
    }
  }, 60_000);
});
