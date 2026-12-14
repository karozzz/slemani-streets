import { LANDMARK_OVERRIDES } from '../../content/landmarkModels';
import type { CityMap } from '../../engine/streaming/MapFormat';
import { halfway } from '../../engine/nav/pedestrianNav';
import { insideFootprint, type XZ } from '../../engine/geo/polygon';

interface Area {
  readonly outline: readonly XZ[];
  readonly margin: number;
}

const PEDESTRIAN_AREAS: readonly Area[] = LANDMARK_OVERRIDES.flatMap((o) => o.areas.filter((a) => a.pedestrian));

/**
 * The map without the road edges whose half-way point lies in a car-free landmark area (ADR-043), the rule that takes
 * their lanes out of the traffic graph: the minimap, the world map and the GPS then show and route no street where the
 * model has lanes and alleys instead. Pure; unit-tested.
 */
export function carFreeMap(map: CityMap, areas: readonly Area[] = PEDESTRIAN_AREAS): CityMap {
  const roads = map.roads.filter((r) => {
    const [x, z] = halfway(map.points, r.pointStart, r.pointCount, 2);
    return !areas.some((a) => insideFootprint(x, z, a.outline, a.margin));
  });
  return roads.length === map.roads.length ? map : { ...map, roads };
}
