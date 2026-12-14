import type { XZ } from './geom.ts';

/**
 * The Citadel's tell, put back into the ground. GLO-30 is a 30 m surface model and the ground estimate opens and
 * blurs it, which melts the 26–32 m mound with its steep sides into a soft 20 m hump spread over the lower town.
 * Inside the crown outline the ground becomes a plateau, outside it falls as a steep earth slope to the lower
 * town, which is levelled to the plain's height and eased back into the DEM further out.
 */
export interface Tell {
  /** Crown outline (the ring of facade houses on the edge), local metres, x east / z south. */
  readonly ring: readonly XZ[];
  /** Plateau height (local metres) at the crown edge; the centre rises `dome` above it. */
  readonly top: number;
  readonly dome: number;
  /** Slope gradient below the crown (rise / run). */
  readonly slope: number;
  /** Distance outside the crown where the levelled lower town starts easing back into the DEM, and ends. */
  readonly flatTo: number;
  readonly blendTo: number;
  /** Ramps climbing the slope from the lower town (first point) to a gate on the crown (last point). */
  readonly ramps: ReadonlyArray<{ readonly path: readonly XZ[]; readonly width: number }>;
}

/** Overture's "Citadel of Erbil" wall outline (data/overture/infrastructure.json), projected. */
export const ERBIL_CITADEL: Tell = {
  ring: [
    [167.1, -43.9],
    [186.3, -67.7],
    [200.1, -88],
    [207.5, -106.1],
    [212.1, -120.4],
    [220.9, -119.4],
    [225.2, -131.4],
    [210.9, -138.4],
    [224.7, -171],
    [238.8, -208.9],
    [231, -238],
    [212.6, -262],
    [174.3, -304.6],
    [136.6, -332.5],
    [127.5, -339.2],
    [105.9, -356.9],
    [82, -359.5],
    [55.4, -361.9],
    [27.3, -354.1],
    [4.1, -336.5],
    [1.5, -334.4],
    [-0.9, -332.9],
    [-70.7, -289.4],
    [-111.3, -256.5],
    [-139.9, -229.5],
    [-177, -191.8],
    [-191.6, -150.7],
    [-172.2, -111.7],
    [-149, -77.7],
    [-116.4, -45.8],
    [-90.1, -22.2],
    [-66, -7.7],
    [-35.9, 2.2],
    [1, 4],
    [15.6, 0.8],
    [55.7, -11.2],
    [61.5, -6.9],
    [67.8, -2.4],
    [90.6, -6.4],
    [104.6, -9.4],
    [136.5, -22.1],
  ],
  top: 13,
  dome: 1.5,
  slope: 0.85,
  flatTo: 110,
  blendTo: 190,
  // The two approaches to the Grand Gate (Overture footways): from Shar Park in the south-west and from the east.
  ramps: [
    {
      path: [
        [1.5, 38],
        [6, 29.9],
        [26.2, 23.1],
        [65.7, 6.7],
        [67.8, -2.4],
        [66.8, -6.5],
      ],
      width: 9,
    },
    {
      path: [
        [129.8, 2.5],
        [94.4, 1.6],
        [65.7, 6.7],
        [67.8, -2.4],
        [66.8, -6.5],
      ],
      width: 8,
    },
  ],
};

/** Signed distance to a closed ring: positive inside. */
export function ringDistance(ring: readonly XZ[], x: number, z: number): number {
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i] as XZ;
    const [bx, bz] = ring[j] as XZ;
    if (az > z !== bz > z && x < ax + ((z - az) * (bx - ax)) / (bz - az)) inside = !inside;
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return inside ? best : -best;
}

const smooth = (t: number): number => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

/**
 * Ground height with the tell restored. `bare(x, z)` is the DEM ground; the lower-town level around the tell is
 * the DEM sampled `blendTo` metres out from the crown along the line from the tell's centre.
 */
export function sculptTell(tell: Tell, bare: (x: number, z: number) => number, x: number, z: number): number {
  let h = mound(tell, bare, x, z);
  for (const ramp of tell.ramps) {
    const [sx, sz] = ramp.path[0] as XZ;
    const start = mound(tell, bare, sx, sz);
    const near = nearestOnPath(ramp.path, x, z);
    const surface = start + (tell.top - start) * near.s;
    h = Math.max(h, surface - Math.max(0, near.d - ramp.width / 2) * tell.slope);
  }
  return h;
}

/** Closest point of a polyline: distance and fraction of its length. */
function nearestOnPath(path: readonly XZ[], x: number, z: number): { d: number; s: number } {
  let total = 0;
  let best = { d: Infinity, at: 0 };
  for (let i = 0; i + 1 < path.length; i++) {
    const [ax, az] = path[i] as XZ;
    const [bx, bz] = path[i + 1] as XZ;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
    const d = Math.hypot(x - ax - t * dx, z - az - t * dz);
    if (d < best.d) best = { d, at: total + t * len };
    total += len;
  }
  return { d: best.d, s: Math.min(1, best.at / total) };
}

function mound(tell: Tell, bare: (x: number, z: number) => number, x: number, z: number): number {
  const d = ringDistance(tell.ring, x, z);
  if (d >= 0) return tell.top + tell.dome * smooth(d / 120);
  const out = -d;
  if (out >= tell.blendTo) return bare(x, z);
  let cx = 0;
  let cz = 0;
  for (const [px, pz] of tell.ring) {
    cx += px;
    cz += pz;
  }
  cx /= tell.ring.length;
  cz /= tell.ring.length;
  const r = Math.hypot(x - cx, z - cz) || 1;
  const reach = tell.blendTo - out;
  const level = bare(x + ((x - cx) / r) * reach, z + ((z - cz) / r) * reach);
  const ground = level + (bare(x, z) - level) * smooth((out - tell.flatTo) / (tell.blendTo - tell.flatTo));
  // Rounded crest and toe so the slope doesn't end in a terrain crease.
  const fall = tell.top - out * tell.slope;
  const k = 3;
  return Math.max(ground, fall) + Math.log1p(Math.exp(-Math.abs(fall - ground) / k)) * k;
}
