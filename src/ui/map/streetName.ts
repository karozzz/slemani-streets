import type { CityMap, StreetName } from '../../engine/streaming/MapFormat';
import type { RoadIndex } from './RoadIndex';

/** How far past a road's edge (m) the player still counts as on it; the shown name holds for `HOLD_M` more. */
const REACH_M = 4;
const HOLD_M = 6;

/**
 * The name to show in `lang`: that language, then Sorani, English, Arabic; a bare street number goes through
 * `streetNumber` ("Street 13"). Null when the source has no name.
 */
export function pickStreetName(
  name: StreetName | undefined,
  lang: string,
  streetNumber: (n: string) => string,
): string | null {
  if (!name) return null;
  for (const l of [lang, 'ckb', 'en', 'ar']) {
    const s = l === 'ckb' || l === 'en' || l === 'ar' ? name[l] : undefined;
    if (s) return s;
  }
  return name.number ? streetNumber(name.number) : null;
}

function distanceToRoad(map: CityMap, road: number, x: number, z: number): number {
  const r = map.roads[road];
  if (!r) return Infinity;
  let best = Infinity;
  for (let k = r.pointStart + 1; k < r.pointStart + r.pointCount; k++) {
    const ax = map.points[(k - 1) * 2] ?? 0;
    const az = map.points[(k - 1) * 2 + 1] ?? 0;
    const dx = (map.points[k * 2] ?? 0) - ax;
    const dz = (map.points[k * 2 + 1] ?? 0) - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best - r.width / 2;
}

/**
 * Name index of the street at (x, z), -1 off-road or on an unnamed road. Keeps `current` while the player is still
 * near a road of that name, so the label doesn't flicker at junctions.
 */
export function streetAt(map: CityMap, roads: RoadIndex, x: number, z: number, current: number): number {
  const r = REACH_M + HOLD_M + 15;
  let best = -1;
  let bestD = REACH_M;
  for (const i of roads.roadsIn(x - r, z - r, x + r, z + r)) {
    const name = map.roads[i]?.name ?? -1;
    const d = distanceToRoad(map, i, x, z);
    if (name === current && current >= 0 && d <= REACH_M + HOLD_M) return current;
    if (d <= bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}
