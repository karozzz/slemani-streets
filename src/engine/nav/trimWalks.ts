import type { NavData, NavWalk } from './NavData';

/** Walk pieces shorter than this (m) are dropped: a stub in front of a wall is worse than no path. */
const MIN_PIECE_M = 2;

/**
 * Walks with every stretch where `blocked(x, y, z)` holds cut out, clipped at the blocked boundary: each segment is
 * sampled every `step` metres and only its free runs stay (ends within `step` of the boundary). Pieces are copied
 * to the end of `points` (lane edges keep the original points); pieces under `MIN_PIECE_M` go. Pure; unit-tested.
 */
export function trimWalks(nav: NavData, blocked: (x: number, y: number, z: number) => boolean, step: number): NavData {
  const p = nav.points;
  const extra: number[] = [];
  const base = p.length / 3;
  const walks: NavWalk[] = [];
  let changed = false;
  for (const w of nav.walks) {
    let cur: number[] = [];
    const emit = (): void => {
      let len = 0;
      for (let i = 3; i < cur.length; i += 3)
        len += Math.hypot((cur[i] ?? 0) - (cur[i - 3] ?? 0), (cur[i + 2] ?? 0) - (cur[i - 1] ?? 0));
      if (cur.length >= 6 && len >= MIN_PIECE_M) {
        walks.push({ ...w, pointStart: base + extra.length / 3, pointCount: cur.length / 3 });
        for (const v of cur) extra.push(v);
      }
      cur = [];
    };
    const first = w.pointStart * 3;
    if (blocked(p[first] ?? 0, p[first + 1] ?? 0, p[first + 2] ?? 0)) changed = true;
    else cur.push(p[first] ?? 0, p[first + 1] ?? 0, p[first + 2] ?? 0);
    for (let i = 1; i < w.pointCount; i++) {
      const a = (w.pointStart + i - 1) * 3;
      const b = a + 3;
      const ax = p[a] ?? 0;
      const ay = p[a + 1] ?? 0;
      const az = p[a + 2] ?? 0;
      const bx = p[b] ?? 0;
      const by = p[b + 1] ?? 0;
      const bz = p[b + 2] ?? 0;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
      let lastFree: [number, number, number] = [ax, ay, az];
      for (let j = 1; j <= n; j++) {
        const t = j / n;
        const x = ax + (bx - ax) * t;
        const y = ay + (by - ay) * t;
        const z = az + (bz - az) * t;
        const free = !blocked(x, y, z);
        if (!free) changed = true;
        const open = cur.length > 0;
        if (free && open) {
          lastFree = [x, y, z];
          if (j === n) cur.push(x, y, z);
        } else if (free) {
          cur.push(x, y, z);
          lastFree = [x, y, z];
        } else if (open) {
          const n3 = cur.length;
          if (cur[n3 - 3] !== lastFree[0] || cur[n3 - 1] !== lastFree[2]) cur.push(...lastFree);
          emit();
        }
      }
    }
    emit();
  }
  // Nothing blocked: hand the same nav back (callers compare by identity).
  if (!changed) return nav;
  const points = new Float32Array(p.length + extra.length);
  points.set(p);
  points.set(extra, p.length);
  return { ...nav, points, walks };
}
