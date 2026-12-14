import type { NavData, NavWalk } from './NavData';

/** A small solid (lamp pole, trunk, bollard) a walker must go around: vertical cylinder, centre (x, z), floor y0, top y1. */
export interface WalkObstacle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly y0: number;
  readonly y1: number;
}

const WALKER_HEIGHT_M = 1.8;

/**
 * Walks bent around `obstacles`: a vertex closer than `r + clearance` to one is pushed out to that distance, and a
 * segment that still passes inside gets a two-point detour on the side it already leans to. Walkers walking a lamp
 * post's line step round it instead of through it. Walks that touch nothing keep their points; if no walk changes the
 * same nav is returned (callers compare by identity). Pure; unit-tested.
 */
export function dodgeProps(nav: NavData, obstacles: readonly WalkObstacle[], clearance: number): NavData {
  if (obstacles.length === 0) return nav;
  const p = nav.points;
  const extra: number[] = [];
  const base = p.length / 3;
  const walks: NavWalk[] = [];
  let changed = false;
  for (const w of nav.walks) {
    const pts: number[] = [];
    for (let i = 0; i < w.pointCount; i++) {
      const o = (w.pointStart + i) * 3;
      pts.push(p[o] ?? 0, p[o + 1] ?? 0, p[o + 2] ?? 0);
    }
    const out = bend(pts, obstacles, clearance);
    if (!out) {
      walks.push(w);
      continue;
    }
    changed = true;
    walks.push({ ...w, pointStart: base + extra.length / 3, pointCount: out.length / 3 });
    for (const v of out) extra.push(v);
  }
  if (!changed) return nav;
  const points = new Float32Array(p.length + extra.length);
  points.set(p);
  points.set(extra, p.length);
  return { ...nav, points, walks };
}

/** The bent copy of one polyline (x, y, z triples), or null when no obstacle is in the way. */
function bend(pts: readonly number[], obstacles: readonly WalkObstacle[], clearance: number): number[] | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    minX = Math.min(minX, pts[i] as number);
    maxX = Math.max(maxX, pts[i] as number);
    minZ = Math.min(minZ, pts[i + 2] as number);
    maxZ = Math.max(maxZ, pts[i + 2] as number);
  }
  const near = obstacles.filter((o) => {
    const R = o.r + clearance;
    return o.x >= minX - R && o.x <= maxX + R && o.z >= minZ - R && o.z <= maxZ + R;
  });
  if (near.length === 0) return null;
  const v = pts.slice();
  let changed = false;
  // Vertices first, so a segment never starts inside a pad.
  for (let i = 0; i < v.length; i += 3) {
    for (const o of near) {
      if (!blocksAt(o, v[i + 1] as number)) continue;
      const R = o.r + clearance;
      const dx = (v[i] as number) - o.x;
      const dz = (v[i + 2] as number) - o.z;
      const d = Math.hypot(dx, dz);
      if (d >= R) continue;
      const nx = d > 1e-3 ? dx / d : 1;
      const nz = d > 1e-3 ? dz / d : 0;
      v[i] = o.x + nx * (R + 0.02);
      v[i + 2] = o.z + nz * (R + 0.02);
      changed = true;
    }
  }
  const out: number[] = [v[0] as number, v[1] as number, v[2] as number];
  for (let i = 3; i < v.length; i += 3) {
    const ax = v[i - 3] as number;
    const ay = v[i - 2] as number;
    const az = v[i - 1] as number;
    const bx = v[i] as number;
    const by = v[i + 1] as number;
    const bz = v[i + 2] as number;
    const len = Math.hypot(bx - ax, bz - az);
    if (len > 1e-3) {
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const hits: { s: number; o: WalkObstacle; side: number }[] = [];
      for (const o of near) {
        if (!blocksAt(o, (ay + by) / 2)) continue;
        const s = (o.x - ax) * ux + (o.z - az) * uz;
        const t = Math.min(len, Math.max(0, s));
        const lateral = (o.x - (ax + ux * t)) * -uz + (o.z - (az + uz * t)) * ux;
        if (Math.hypot(o.x - (ax + ux * t), o.z - (az + uz * t)) >= o.r + clearance) continue;
        // lateral > 0: the pole is left of the walk, so go round on the right.
        hits.push({ s, o, side: lateral > 0 ? -1 : 1 });
      }
      hits.sort((h, k) => h.s - k.s);
      for (const { s, o, side } of hits) {
        const R = o.r + clearance;
        const cx = o.x + -uz * side * (R + 0.02);
        const cz = o.z + ux * side * (R + 0.02);
        const y = ay + (by - ay) * Math.min(1, Math.max(0, s / len));
        out.push(cx - ux * R, y, cz - uz * R, cx + ux * R, y, cz + uz * R);
        changed = true;
      }
    }
    out.push(bx, by, bz);
  }
  return changed ? out : null;
}

function blocksAt(o: WalkObstacle, y: number): boolean {
  return y < o.y1 && y + WALKER_HEIGHT_M > o.y0;
}
