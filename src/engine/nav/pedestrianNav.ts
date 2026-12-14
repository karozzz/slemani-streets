import { insideFootprint, type XZ } from '../geo/polygon';
import { clearWalks } from './clearWalks';
import { WalkKind, type NavData, type NavEdge, type NavWalk } from './NavData';

/** A car-free landmark precinct (landmark `areas` with `pedestrian`). */
export interface PedestrianArea {
  readonly polygon: readonly XZ[];
  readonly margin: number;
  /** Extra walks (world x, y, z points), each added to the chunk its first point lies in. */
  readonly links: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>>;
  /** False: its lanes leave the traffic graph without becoming walks (they lie under the model; its links carry the crowd). */
  readonly laneWalks: boolean;
}

/** Crowd density of the alley walks a pedestrian area makes from its lanes (the bake's footway weight, 0.7 × 255). */
export const PEDESTRIAN_LANE_DENSITY = 180;

/**
 * One chunk's nav data with its pedestrian areas applied. Lane edges whose half-length point is inside an area leave
 * the traffic graph and become footway walks along the same centreline (footway, not pedestrian: the dressing plants
 * bollard rows at pedestrian-walk ends), unless the area says `laneWalks: false`; sidewalk and pedestrian walks are cut out of the areas (the model's own
 * surface replaces the ground they were baked on, so its links carry them); each area's links are added to the chunk
 * (`chunkSize` cells) that holds their first point. Pure; unit-tested.
 */
export function pedestrianNav(nav: NavData, areas: readonly PedestrianArea[], chunkSize: number): NavData {
  if (areas.length === 0) return nav;
  const p = nav.points;
  const areaAt = (x: number, z: number): PedestrianArea | undefined =>
    areas.find((a) => insideFootprint(x, z, a.polygon, a.margin));
  const edges: NavEdge[] = [];
  const lanes: NavWalk[] = [];
  for (const e of nav.edges) {
    const [x, z] = halfway(p, e.pointStart, e.pointCount);
    const area = areaAt(x, z);
    if (!area) {
      edges.push(e);
      continue;
    }
    if (area.laneWalks)
      lanes.push({
        pointStart: e.pointStart,
        pointCount: e.pointCount,
        density: PEDESTRIAN_LANE_DENSITY,
        kind: WalkKind.footway,
      });
  }
  const cx = Math.round(nav.originX / chunkSize);
  const cz = Math.round(nav.originZ / chunkSize);
  const links = areas
    .flatMap((a) => a.links)
    .filter((l) => {
      const first = l[0];
      return !!first && Math.floor(first[0] / chunkSize) === cx && Math.floor(first[2] / chunkSize) === cz;
    });
  let points = p;
  const linkWalks: NavWalk[] = [];
  if (links.length > 0) {
    const extra = links.reduce((n, l) => n + l.length, 0);
    points = new Float32Array(p.length + extra * 3);
    points.set(p);
    let k = p.length / 3;
    for (const l of links) {
      linkWalks.push({ pointStart: k, pointCount: l.length, density: PEDESTRIAN_LANE_DENSITY, kind: WalkKind.footway });
      for (const [x, y, z] of l) points.set([x, y, z], k++ * 3);
    }
  }
  const kept = clearWalks(nav, areas, [WalkKind.sidewalk, WalkKind.pedestrian]).walks;
  return { ...nav, points, edges, walks: [...kept, ...lanes, ...linkWalks] };
}

/** World x/z of the point half-way along a polyline in `points` (`stride` numbers per point, x first, z last). */
export function halfway(points: ArrayLike<number>, start: number, count: number, stride = 3): XZ {
  const at = (i: number): XZ => [points[i * stride] ?? 0, points[i * stride + stride - 1] ?? 0];
  const seg = (i: number): number => {
    const [ax, az] = at(i - 1);
    const [bx, bz] = at(i);
    return Math.hypot(bx - ax, bz - az);
  };
  let total = 0;
  for (let i = 1; i < count; i++) total += seg(start + i);
  let left = total / 2;
  for (let i = 1; i < count; i++) {
    const l = seg(start + i);
    if (left <= l && l > 0) {
      const t = left / l;
      const [ax, az] = at(start + i - 1);
      const [bx, bz] = at(start + i);
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    }
    left -= l;
  }
  return at(start);
}
