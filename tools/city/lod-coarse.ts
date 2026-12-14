import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { WorldManifestSchema, type WorldManifest } from '../../src/engine/streaming/Manifest.ts';
import { PATHS } from './00-config.ts';
import { normalize } from './04-normalize.ts';
import { buildTerrain } from './05-terrain.ts';
import { buildBuildings } from './07-buildings.ts';
import { infill } from './08-infill.ts';
import { COARSE_LOD_DIR, createIo, meshWriter, writeLodTiles } from './11-chunk-bake.ts';

/**
 * `npm run city:lod-coarse`: re-bakes only the coarse LOD tiles of an existing bake (steps 04, 05, 07, 08 in memory,
 * then `lod2/` + the manifest's `lod.coarse`), so the far-LOD level can change without a full city bake.
 */
const t0 = performance.now();
const log = (m: string): void => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)}s] ${m}`);

const manifestPath = `${PATHS.out}/manifest.json`;
// Patch the raw JSON (validated first) so fields the schema does not list survive the rewrite.
const raw: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
WorldManifestSchema.parse(raw);
const manifest = raw as WorldManifest;
const features = await normalize(log);
const terrain = await buildTerrain(features, log);
features.buildings.push(...infill(features, terrain.bounds, log));
const inSlice = new Set(terrain.chunks.map((c) => `${c.cx}_${c.cz}`));
const buildings = buildBuildings(features, terrain.ground, (cx, cz) => inSlice.has(`${cx}_${cz}`), log);
await rm(`${PATHS.out}/${COARSE_LOD_DIR}`, { recursive: true, force: true });
await mkdir(`${PATHS.out}/${COARSE_LOD_DIR}`, { recursive: true });
const coarse = await writeLodTiles(meshWriter(await createIo()), buildings.coarse, COARSE_LOD_DIR);
manifest.lod.coarse = { dir: COARSE_LOD_DIR, tiles: coarse.tiles };
await writeFile(manifestPath, JSON.stringify(manifest));
log(`coarse LOD: ${coarse.tiles.length} tiles, ${(coarse.bytes / 1e6).toFixed(2)} MB (gzipped)`);
