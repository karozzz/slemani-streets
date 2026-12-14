import { fetchOsm } from './01-fetch-osm.ts';
import { fetchDem } from './02-fetch-dem.ts';
import { normalize } from './04-normalize.ts';
import { buildTerrain } from './05-terrain.ts';
import { infill } from './08-infill.ts';
import { buildJunctionChunks, buildRoads } from './06-roads.ts';
import { buildBuildings } from './07-buildings.ts';
import { buildNav } from './10-nav.ts';
import { buildProps } from './10-props.ts';
import { bake } from './11-chunk-bake.ts';
import { validate } from './12-validate.ts';
import { buildMap } from './13-map.ts';

/** City pipeline v0 orchestrator: `npm run city`. Steps 03, 08–10 arrive in Milestone 2. */
const t0 = performance.now();
const log = (m: string): void => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)}s] ${m}`);

await Promise.all([fetchOsm(log), fetchDem(log)]);
const features = await normalize(log);
const terrain = await buildTerrain(features, log);
features.buildings.push(...infill(features, terrain.bounds, log));
const inSlice = new Set(terrain.chunks.map((c) => `${c.cx}_${c.cz}`));
const keep = (cx: number, cz: number): boolean => inSlice.has(`${cx}_${cz}`);
const roads = buildRoads(features, terrain.ground, keep, log);
const buildings = buildBuildings(features, terrain.ground, keep, log);
const props = buildProps(features, terrain.ground, terrain.raster, terrain.bounds, keep, log);
const nav = buildNav(features, terrain.ground, terrain.bounds, keep, log);
/** Opt-in: bake junction surfaces + crosswalks + stop lines (the runtime overlay then skips those chunks). */
const junctions =
  process.env['CITY_BAKE_JUNCTIONS'] === '1' ? buildJunctionChunks(nav, terrain.ground, keep, log) : undefined;
await bake(terrain, roads, buildings, props, nav, log, junctions);
await buildMap(log);
const ok = await validate(features, log);
process.exitCode = ok ? 0 : 1;
