/**
 * Prints each landmark arrival view's check (blocked rays, top/base angles) and, for a failing one, the best walk
 * spot within 30–350 m that passes: `npx tsx tools/landmarks/views-probe.ts [id…]`. Numbers only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { LANDMARK_OVERRIDES } from '../../src/content/landmarkModels.ts';
import { LANDMARK_PLACES } from '../../src/content/map.ts';
import { clearWalks } from '../../src/engine/nav/clearWalks.ts';
import { decodeNav, type NavData } from '../../src/engine/nav/NavData.ts';
import { pedestrianNav } from '../../src/engine/nav/pedestrianNav.ts';
import { distanceToPolygonEdge, insideFootprint } from '../../src/engine/geo/polygon.ts';
import { ARRIVAL_PITCH_MAX, checkView, headingTo, inFrame, manifest, proj, viewTarget } from './views.ts';

const pedestrianAreas = LANDMARK_OVERRIDES.flatMap((o) =>
  o.areas
    .filter((a) => a.pedestrian)
    .map((a) => ({ polygon: a.outline, margin: a.margin, links: a.walkLinks, laneWalks: a.laneWalks })),
);
const crowdClearings = LANDMARK_OVERRIDES.flatMap((o) =>
  o.areas.filter((a) => a.clearCrowd).map((a) => ({ polygon: a.outline, margin: a.margin })),
);
function chunkNav(cx: number, cz: number): NavData | null {
  const file = `public/city/nav/${cx}_${cz}.binz`;
  const b = existsSync(file) ? gunzipSync(readFileSync(file)) : null;
  const nav = b ? decodeNav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : null;
  return nav && clearWalks(pedestrianNav(nav, pedestrianAreas, manifest.chunkSize), crowdClearings);
}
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
const OPEN = new Set(['erbil_citadel', 'erbil_citadel_inside', 'shar_park', 'qaysari_bazaar']);
const f = (n: number): string => n.toFixed(1);
const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));

for (const place of LANDMARK_PLACES) {
  const lm = place.landmark;
  if (!lm || (ids.length && !ids.includes(place.id))) continue;
  const t = await viewTarget(place);
  const at = proj.toLocal(lm.view.lat, lm.view.lon);
  const pitch0 = lm.view.pitch ?? -0.12 * (180 / Math.PI);
  const c = await checkView(t, at.x, at.z, lm.view.heading, pitch0);
  const ok = c.blockedRays === 0 && inFrame(c);
  console.log(
    `${place.id} top ${f(t.topY - t.baseY)}m d ${f(c.distance)} hdg ${f(lm.view.heading)}→${f(c.heading)} pitch ${f(pitch0)} blocked ${c.blockedRays}/${c.rays} top ${f(c.topDeg)} base ${f(c.baseDeg)} best ${f(c.bestPitch)} ${ok ? 'OK' : 'FAIL'}`,
  );
  if (OPEN.has(t.id)) continue;
  // The same spot facing the centre with the framing pitch.
  const keepH =
    Math.abs(((c.heading - lm.view.heading + 540) % 360) - 180) < 6 ? lm.view.heading : Math.round(c.heading);
  const keepP = Math.round(Math.max(-30, Math.min(ARRIVAL_PITCH_MAX, c.bestPitch)) * 2) / 2;
  const k = await checkView(t, at.x, at.z, keepH, keepP);
  if (k.blockedRays === 0 && inFrame(k)) {
    console.log(`  keep -> [${lm.view.lat}, ${lm.view.lon}, ${keepH}, ${keepP}] span ${f(k.topDeg - k.baseDeg)}`);
    continue;
  }
  // Candidate spots: crowd-walk points within 30–350 m, off carriageways, outside non-open models.
  const models = LANDMARK_OVERRIDES.filter((o) => lm.models.includes(o.id));
  const outlines = models.flatMap((o) => [o.footprint, ...o.areas.map((a) => a.outline)]);
  const S = manifest.chunkSize;
  const navs: NavData[] = [];
  for (let i = Math.floor((t.cx - 350) / S); i <= Math.floor((t.cx + 350) / S); i++)
    for (let j = Math.floor((t.cz - 350) / S); j <= Math.floor((t.cz + 350) / S); j++) {
      const n = chunkNav(i, j);
      if (n) navs.push(n);
    }
  let best: { x: number; z: number; score: number; line: string } | null = null;
  for (const nav of navs)
    for (const w of nav.walks)
      for (let k = 0; k < w.pointCount; k++) {
        const x = nav.points[(w.pointStart + k) * 3] ?? 0;
        const z = nav.points[(w.pointStart + k) * 3 + 2] ?? 0;
        const d = Math.hypot(x - t.cx, z - t.cz);
        if (d < 30 || d > 350) continue;
        if (Math.min(...outlines.map((o) => distanceToPolygonEdge(x, z, o))) > 190) continue;
        if (LANDMARK_OVERRIDES.some((o) => !OPEN.has(o.id) && insideFootprint(x, z, o.footprint, o.margin + 1)))
          continue;
        let road = Infinity;
        for (const n of navs)
          for (const e of n.edges)
            road = Math.min(road, toLine(n.points, e.pointStart, e.pointCount, x, z) - e.width / 2);
        if (road < 1.5) continue;
        const h = headingTo(x, z, t.cx, t.cz);
        let ch = await checkView(t, x, z, h, 0);
        const p = Math.round(Math.max(-30, Math.min(ARRIVAL_PITCH_MAX, ch.bestPitch)) * 2) / 2;
        ch = await checkView(t, x, z, h, p);
        if (ch.blockedRays > 0 || !inFrame(ch)) continue;
        // Fill ~70 % of the frame's height; nearer the old spot breaks ties.
        const span = ch.topDeg - ch.baseDeg;
        const score = Math.abs(span - 40) + Math.hypot(x - at.x, z - at.z) / 50;
        if (!best || score < best.score) {
          const ll = proj.toGeo(x, z);
          best = {
            x,
            z,
            score,
            line: `  -> [${ll.lat.toFixed(6)}, ${ll.lon.toFixed(6)}, ${Math.round(h)}, ${p.toFixed(1)}] d ${f(ch.distance)} span ${f(span)} road ${f(road)}`,
          };
        }
      }
  console.log(best ? best.line : '  -> no passing walk spot');
}
