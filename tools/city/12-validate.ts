import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { LANDMARKS } from '../../src/content/landmarks.ts';
import { makeProjection } from '../../src/engine/geo/projection.ts';
import { WorldManifestSchema } from '../../src/engine/streaming/Manifest.ts';
import { CHUNK_BUDGET, ORIGIN, PATHS, CITY_BUDGET_BYTES } from './00-config.ts';
import { normalize, type Features, type Names } from './04-normalize.ts';
import { centroid, pointInRings, type XZ } from './lib/geom.ts';

/**
 * Step 12 — validation. Fails on: missing attribution, chunk/slice budget overruns.
 * Landmark positions are reported (expected vs found); see docs/city-validation.md.
 */

const proj = makeProjection(ORIGIN);
const LANDMARK_TOLERANCE_M = 50;

interface Candidate {
  layer: string;
  name: string;
  x: number;
  z: number;
  /** Distance from the expected point to the feature (0 when inside its polygon). */
  dist: (x: number, z: number) => number;
}

function nameMatches(names: Names, patterns: readonly string[]): string | null {
  for (const n of names.all) {
    const low = n.toLowerCase();
    if (patterns.some((p) => low.includes(p.toLowerCase()))) return n;
  }
  return null;
}

function candidates(features: Features, layers: readonly string[], patterns: readonly string[]): Candidate[] {
  const out: Candidate[] = [];
  if (layers.includes('places')) {
    for (const p of features.pois) {
      if (p.layer !== 'places') continue;
      const name = nameMatches(p.names, patterns);
      if (name) out.push({ layer: 'places', name, x: p.x, z: p.z, dist: (x, z) => Math.hypot(x - p.x, z - p.z) });
    }
  }
  const polyLayer = (layer: string, items: ReadonlyArray<{ names: Names; rings: XZ[][] }>): void => {
    for (const it of items) {
      const name = nameMatches(it.names, patterns);
      const outer = it.rings[0];
      if (!name || !outer) continue;
      const [cx, cz] = centroid(outer);
      out.push({
        layer,
        name,
        x: cx,
        z: cz,
        dist: (x, z) => {
          if (pointInRings(x, z, it.rings)) return 0;
          let best = Infinity;
          for (const [px, pz] of outer) best = Math.min(best, Math.hypot(px - x, pz - z));
          return best;
        },
      });
    }
  };
  if (layers.includes('buildings')) polyLayer('buildings', features.buildings);
  if (layers.includes('land_use')) polyLayer('land_use', features.areas);
  if (layers.includes('segments')) {
    for (const r of features.roads) {
      const name = nameMatches(r.names, patterns);
      if (!name) continue;
      const mid = r.points[Math.floor(r.points.length / 2)] as XZ;
      out.push({
        layer: 'segments',
        name,
        x: mid[0],
        z: mid[1],
        dist: (x, z) => Math.min(...r.points.map(([px, pz]) => Math.hypot(px - x, pz - z))),
      });
    }
  }
  return out;
}

export async function validate(features: Features, log: (m: string) => void): Promise<boolean> {
  const errors: string[] = [];
  const manifest = WorldManifestSchema.parse(JSON.parse(await readFile(`${PATHS.out}/manifest.json`, 'utf8')));
  if (!manifest.attribution.some((a) => a.includes('OpenStreetMap')))
    errors.push('manifest attribution lacks OpenStreetMap');
  let total = 0;
  let maxTris = 0;
  let maxBytes = 0;
  for (const c of manifest.chunks) {
    total += c.bytes;
    maxTris = Math.max(maxTris, c.triangles);
    maxBytes = Math.max(maxBytes, c.bytes);
    if (c.triangles > CHUNK_BUDGET.triangles)
      errors.push(`chunk ${c.cx}_${c.cz}: ${c.triangles} tris > ${CHUNK_BUDGET.triangles}`);
    if (c.bytes > CHUNK_BUDGET.bytes) errors.push(`chunk ${c.cx}_${c.cz}: ${c.bytes} B > ${CHUNK_BUDGET.bytes}`);
  }
  if (total > CITY_BUDGET_BYTES) errors.push(`city data ${total} B > ${CITY_BUDGET_BYTES}`);

  const rows: string[] = [];
  rows.push('| landmark | expected (lat, lon) | found (lat, lon) | layer | matched name | Δ m | status |');
  rows.push('|---|---|---|---|---|---|---|');
  let ok = 0;
  for (const lm of LANDMARKS.filter((l) => l.slice === 'A')) {
    const cands = candidates(features, lm.layers, lm.match);
    const exp = lm.expected ? proj.toLocal(lm.expected.lat, lm.expected.lon) : null;
    const ref = exp ?? { x: 0, z: 0 };
    let best: Candidate | null = null;
    let bestD = Infinity;
    for (const c of cands) {
      const d = c.dist(ref.x, ref.z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    const expStr = lm.expected ? `${lm.expected.lat.toFixed(4)}, ${lm.expected.lon.toFixed(4)}` : '—';
    if (!best) {
      rows.push(`| ${lm.id} | ${expStr} | — | — | — | — | MISSING |`);
      continue;
    }
    const g = proj.toGeo(best.x, best.z);
    const status = !exp ? 'FOUND (no expected coord)' : bestD <= LANDMARK_TOLERANCE_M ? 'OK' : 'CHECK';
    if (status === 'OK') ok++;
    rows.push(
      `| ${lm.id} | ${expStr} | ${g.lat.toFixed(5)}, ${g.lon.toFixed(5)} | ${best.layer} | ${best.name.replace(/\|/g, '/')} | ${exp ? bestD.toFixed(0) : '—'} | ${status} |`,
    );
  }

  const report = [
    '# City validation — Sulaymaniyah',
    '',
    `Generated ${new Date().toISOString()} by \`npm run city:validate\` from Overture ${features.release}.`,
    '',
    `Chunks: ${manifest.chunks.length} · total ${(total / 1e6).toFixed(2)} MB (budget ${CITY_BUDGET_BYTES / 1e6} MB) · max chunk ${(maxBytes / 1e3).toFixed(0)} kB / ${maxTris} tris (budget ${CHUNK_BUDGET.bytes / 1e3} kB / ${CHUNK_BUDGET.triangles} tris)`,
    '',
    `Landmarks within ${LANDMARK_TOLERANCE_M} m of the research coordinate: ${ok}. "CHECK" rows need G to confirm which position is right (research coords in Appendix A are approximate).`,
    '',
    ...rows,
    '',
    errors.length ? `## Errors\n\n${errors.map((e) => `- ${e}`).join('\n')}` : 'No budget or attribution errors.',
    '',
  ].join('\n');
  await writeFile('docs/city-validation.md', report);
  log(`12 validate:\n${rows.join('\n')}`);
  if (errors.length) log(`12 validate: FAILED\n${errors.join('\n')}`);
  else log('12 validate: budgets + attribution OK');
  return errors.length === 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const log = (m: string): void => console.log(m);
  const ok = await validate(await normalize(log), log);
  process.exitCode = ok ? 0 : 1;
}
