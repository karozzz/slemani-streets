import { mkdir, writeFile, access } from 'node:fs/promises';
import { BUILD_AREA, FETCH_MARGIN_DEG, OVERTURE_RELEASE, PATHS, type BBox } from './00-config.ts';
import { readOvertureType } from './lib/overture.ts';

/**
 * Step 01 — fetch OSM-derived map data for the slice (+ margin) from Overture Maps (ADR-021).
 * Raw rows are cached in data/overture/*.json; delete the folder to refetch.
 */
const LAYERS: ReadonlyArray<{ file: string; theme: string; type: string; columns: string[] }> = [
  {
    file: 'segments',
    theme: 'transportation',
    type: 'segment',
    columns: [
      'subtype',
      'class',
      'subclass',
      'names',
      'road_flags',
      'level_rules',
      'width_rules',
      'road_surface',
      'speed_limits',
    ],
  },
  /** One-way rules (`access_restrictions` with `when.heading`), cached apart so the main segment cache stays valid. */
  { file: 'segment_access', theme: 'transportation', type: 'segment', columns: ['access_restrictions'] },
  {
    file: 'buildings',
    theme: 'buildings',
    type: 'building',
    columns: ['names', 'class', 'subtype', 'height', 'num_floors', 'roof_shape', 'is_underground', 'sources'],
  },
  { file: 'land_use', theme: 'base', type: 'land_use', columns: ['subtype', 'class', 'names', 'surface'] },
  { file: 'land', theme: 'base', type: 'land', columns: ['subtype', 'class', 'names'] },
  { file: 'water', theme: 'base', type: 'water', columns: ['subtype', 'class', 'names', 'is_intermittent'] },
  { file: 'infrastructure', theme: 'base', type: 'infrastructure', columns: ['subtype', 'class', 'names'] },
  { file: 'places', theme: 'places', type: 'place', columns: ['names', 'categories', 'confidence', 'basic_category'] },
];

export function fetchBBox(): BBox {
  return {
    minLat: BUILD_AREA.minLat - FETCH_MARGIN_DEG,
    minLon: BUILD_AREA.minLon - FETCH_MARGIN_DEG,
    maxLat: BUILD_AREA.maxLat + FETCH_MARGIN_DEG,
    maxLon: BUILD_AREA.maxLon + FETCH_MARGIN_DEG,
  };
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export async function fetchOsm(log: (m: string) => void): Promise<void> {
  await mkdir(PATHS.raw, { recursive: true });
  const bbox = fetchBBox();
  for (const layer of LAYERS) {
    const out = `${PATHS.raw}/${layer.file}.json`;
    if (await exists(out)) {
      log(`01 fetch: ${layer.file} cached`);
      continue;
    }
    const rows = await readOvertureType(layer.theme, layer.type, bbox, layer.columns, (m) => log(`01 fetch: ${m}`));
    await writeFile(
      out,
      JSON.stringify({ release: OVERTURE_RELEASE, fetchedAt: new Date().toISOString(), bbox, rows }),
    );
  }
}
