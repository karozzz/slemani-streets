import type { WalkPath } from '../../engine/nav/NavWorld';

/** Result object reused by `nearestOnWalks` (copy the fields to keep them). */
export interface WalkPoint {
  x: number;
  y: number;
  z: number;
  found: boolean;
}

/**
 * Closest point on any walk polyline (pavement, footway, bazaar lane) within `radius` of (x, z), with the walk's
 * height there. Pure; polylines whose first point is farther than `radius + length` are skipped without a scan.
 */
export function nearestOnWalks(
  walks: readonly WalkPath[],
  x: number,
  z: number,
  radius: number,
  out: WalkPoint,
): WalkPoint {
  let best = radius * radius;
  out.found = false;
  for (const w of walks) {
    const p = w.points;
    const n = p.length / 3;
    if (n < 1) continue;
    const reach = radius + w.length;
    const fx = (p[0] ?? 0) - x;
    const fz = (p[2] ?? 0) - z;
    if (fx * fx + fz * fz > reach * reach) continue;
    for (let i = 0; i < n; i++) {
      const ax = p[i * 3] ?? 0;
      const ay = p[i * 3 + 1] ?? 0;
      const az = p[i * 3 + 2] ?? 0;
      const j = Math.min(i + 1, n - 1);
      const bx = p[j * 3] ?? 0;
      const by = p[j * 3 + 1] ?? 0;
      const bz = p[j * 3 + 2] ?? 0;
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
      const qx = ax + dx * t;
      const qz = az + dz * t;
      const d2 = (qx - x) * (qx - x) + (qz - z) * (qz - z);
      if (d2 < best) {
        best = d2;
        out.x = qx;
        out.y = ay + (by - ay) * t;
        out.z = qz;
        out.found = true;
      }
    }
  }
  return out;
}
