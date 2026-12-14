import { insideFootprint } from '../geo/polygon';
import type { PropClearing } from '../streaming/mergeProps';
import type { NavData, NavWalk } from './NavData';

/**
 * Crowd walks with every stretch inside a clearing cut out (landmark `areas` with `clearCrowd`, e.g. pools a baked
 * footway crosses): a walk splits where it enters a clearing, and pieces under two points go. A segment is cut when
 * either end or its midpoint is inside. Lane edges stay. Pure; unit-tested.
 */
// ponytail: endpoints + midpoint per segment; a clearing narrower than half a segment can slip through, densify then.
export function clearWalks(
  nav: NavData,
  clearings: readonly PropClearing[],
  /** Only walks of these kinds are cut (all kinds when omitted). */
  kinds?: readonly number[],
): NavData {
  if (clearings.length === 0 || nav.walks.length === 0) return nav;
  const p = nav.points;
  // Most walk points are nowhere near a landmark: the bounding box (grown by the margin) rejects them before the ring scan.
  const boxes = clearings.map((c) => {
    const xs = c.polygon.map((q) => q[0]);
    const zs = c.polygon.map((q) => q[1]);
    return {
      c,
      x0: Math.min(...xs) - c.margin,
      x1: Math.max(...xs) + c.margin,
      z0: Math.min(...zs) - c.margin,
      z1: Math.max(...zs) + c.margin,
    };
  });
  const cleared = (x: number, z: number): boolean =>
    boxes.some(
      (b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && insideFootprint(x, z, b.c.polygon, b.c.margin),
    );
  const walks: NavWalk[] = [];
  for (const w of nav.walks) {
    if (kinds && !kinds.includes(w.kind)) {
      walks.push(w);
      continue;
    }
    let start = -1;
    const flush = (end: number): void => {
      if (start >= 0 && end - start >= 2)
        walks.push({ ...w, pointStart: w.pointStart + start, pointCount: end - start });
      start = -1;
    };
    for (let i = 0; i < w.pointCount; i++) {
      const k = (w.pointStart + i) * 3;
      const x = p[k] ?? 0;
      const z = p[k + 2] ?? 0;
      if (cleared(x, z)) {
        flush(i);
        continue;
      }
      if (start >= 0) {
        const mx = ((p[k - 3] ?? 0) + x) / 2;
        const mz = ((p[k - 1] ?? 0) + z) / 2;
        if (cleared(mx, mz)) flush(i);
      }
      if (start < 0) start = i;
    }
    flush(w.pointCount);
  }
  return { ...nav, walks };
}
