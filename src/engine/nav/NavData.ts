/**
 * Navigation data baked by tools/city/10-nav.ts (handoff §8.4, §8.6):
 * - a lane graph for traffic (road centrelines between junction nodes),
 * - walk paths for pedestrians and animals (sidewalk centrelines, footways, bazaar lanes).
 * One file per chunk (streamed with it). Edges reference global junction node ids; points are stored relative to
 * the chunk origin so 16-bit decimetres are enough anywhere in the city (edges are split to ≤ 120 m when baked).
 * Binary layout (little endian):
 *   header: magic u32, version u32, originX f32, originZ f32, edgeCount u32, walkCount u32, pointCount u32,
 *           signalCount u32 (v3; pad before)
 *   points: pointCount × (x i16 dm, y i16 dm, z i16 dm)   (x, z relative to the origin; y absolute)
 *   edges:  edgeCount × (a u32, b u32, pointStart u32, pointCount u16, cls u8, lanes u8, width u16 cm, speed u8 km/h,
 *           flags u8 — `EdgeFlag`, v3; pad before)
 *   walks:  walkCount × (pointStart u32, pointCount u16, density u8, kind u8)
 *   signals (v3): signalCount × node u32 — junction nodes with traffic signals, stored in the chunk holding the node
 */
export const NAV_MAGIC = 0x4e415631; // "NAV1"
export const NAV_VERSION = 3;
const HEADER = 32;
const EDGE = 20;
const WALK = 8;

export const RoadClassCode = {
  trunk: 0,
  primary: 1,
  secondary: 2,
  tertiary: 3,
  residential: 4,
  unclassified: 5,
  living_street: 6,
  service: 7,
} as const;

/** Lane edge flags: one-way along a→b (forward) or b→a (backward); part of a roundabout ring. */
export const EdgeFlag = { forwardOnly: 1, backwardOnly: 2, roundabout: 4 } as const;

export const WalkKind = { sidewalk: 0, footway: 1, pedestrian: 2 } as const;

export interface NavEdge {
  readonly a: number;
  readonly b: number;
  readonly pointStart: number;
  readonly pointCount: number;
  readonly cls: number;
  readonly lanes: number;
  readonly width: number;
  readonly speedKmh: number;
  /** `EdgeFlag` bits (0 when absent). */
  readonly flags?: number;
}

export interface NavWalk {
  readonly pointStart: number;
  readonly pointCount: number;
  /** 0–255 relative crowd density (old core / bazaar highest). */
  readonly density: number;
  readonly kind: number;
}

export interface NavData {
  /** Chunk origin; `points` are absolute world metres in memory. */
  readonly originX: number;
  readonly originZ: number;
  /** x, y, z triplets in metres (world space). */
  readonly points: Float32Array;
  readonly edges: NavEdge[];
  readonly walks: NavWalk[];
  /** Signalised junction node ids (empty when absent). */
  readonly signals?: number[];
}

export function encodeNav(data: NavData): Uint8Array {
  const pointCount = data.points.length / 3;
  const signals = data.signals ?? [];
  const size = HEADER + pointCount * 6 + data.edges.length * EDGE + data.walks.length * WALK + signals.length * 4;
  const buf = new ArrayBuffer(size);
  const v = new DataView(buf);
  v.setUint32(0, NAV_MAGIC, true);
  v.setUint32(4, NAV_VERSION, true);
  v.setFloat32(8, data.originX, true);
  v.setFloat32(12, data.originZ, true);
  v.setUint32(16, data.edges.length, true);
  v.setUint32(20, data.walks.length, true);
  v.setUint32(24, pointCount, true);
  v.setUint32(28, signals.length, true);
  let o = HEADER;
  const dm = (m: number): number => {
    const r = Math.round(m * 10);
    if (r < -32768 || r > 32767) throw new Error(`nav: coordinate ${m} m out of int16 range`);
    return r;
  };
  for (let i = 0; i < pointCount; i++) {
    v.setInt16(o, dm((data.points[i * 3] ?? 0) - data.originX), true);
    v.setInt16(o + 2, dm(data.points[i * 3 + 1] ?? 0), true);
    v.setInt16(o + 4, dm((data.points[i * 3 + 2] ?? 0) - data.originZ), true);
    o += 6;
  }
  for (const e of data.edges) {
    v.setUint32(o, e.a, true);
    v.setUint32(o + 4, e.b, true);
    v.setUint32(o + 8, e.pointStart, true);
    v.setUint16(o + 12, e.pointCount, true);
    v.setUint8(o + 14, e.cls);
    v.setUint8(o + 15, e.lanes);
    v.setUint16(o + 16, Math.round(e.width * 100), true);
    v.setUint8(o + 18, Math.min(255, Math.round(e.speedKmh)));
    v.setUint8(o + 19, e.flags ?? 0);
    o += EDGE;
  }
  for (const w of data.walks) {
    v.setUint32(o, w.pointStart, true);
    v.setUint16(o + 4, w.pointCount, true);
    v.setUint8(o + 6, w.density);
    v.setUint8(o + 7, w.kind);
    o += WALK;
  }
  for (const n of signals) {
    v.setUint32(o, n, true);
    o += 4;
  }
  return new Uint8Array(buf);
}

export function decodeNav(data: ArrayBuffer): NavData {
  const v = new DataView(data);
  if (v.getUint32(0, true) !== NAV_MAGIC) throw new Error('nav: bad magic');
  const originX = v.getFloat32(8, true);
  const originZ = v.getFloat32(12, true);
  const edgeCount = v.getUint32(16, true);
  const walkCount = v.getUint32(20, true);
  const pointCount = v.getUint32(24, true);
  // Older files have zero padding where v3 keeps the signal count and edge flags.
  const v3 = v.getUint32(4, true) >= 3;
  const signalCount = v3 ? v.getUint32(28, true) : 0;
  let o = HEADER;
  const points = new Float32Array(pointCount * 3);
  for (let i = 0; i < pointCount; i++) {
    points[i * 3] = v.getInt16(o, true) / 10 + originX;
    points[i * 3 + 1] = v.getInt16(o + 2, true) / 10;
    points[i * 3 + 2] = v.getInt16(o + 4, true) / 10 + originZ;
    o += 6;
  }
  const edges: NavEdge[] = [];
  for (let i = 0; i < edgeCount; i++) {
    edges.push({
      a: v.getUint32(o, true),
      b: v.getUint32(o + 4, true),
      pointStart: v.getUint32(o + 8, true),
      pointCount: v.getUint16(o + 12, true),
      cls: v.getUint8(o + 14),
      lanes: v.getUint8(o + 15),
      width: v.getUint16(o + 16, true) / 100,
      speedKmh: v.getUint8(o + 18),
      flags: v3 ? v.getUint8(o + 19) : 0,
    });
    o += EDGE;
  }
  const walks: NavWalk[] = [];
  for (let i = 0; i < walkCount; i++) {
    walks.push({
      pointStart: v.getUint32(o, true),
      pointCount: v.getUint16(o + 4, true),
      density: v.getUint8(o + 6),
      kind: v.getUint8(o + 7),
    });
    o += WALK;
  }
  const signals: number[] = [];
  for (let i = 0; i < signalCount; i++) signals.push(v.getUint32(o + i * 4, true));
  return { originX, originZ, points, edges, walks, signals };
}

/** A sampled pose along a polyline. */
export interface PathPose {
  x: number;
  y: number;
  z: number;
  /** Unit direction of travel in x/z. */
  dx: number;
  dz: number;
}

/** Cumulative lengths for a polyline stored in `points` (xyz triplets). */
export function polylineLengths(points: Float32Array, start: number, count: number): Float32Array {
  const out = new Float32Array(count);
  for (let i = 1; i < count; i++) {
    const a = (start + i - 1) * 3;
    const b = (start + i) * 3;
    out[i] =
      (out[i - 1] ?? 0) + Math.hypot((points[b] ?? 0) - (points[a] ?? 0), (points[b + 2] ?? 0) - (points[a + 2] ?? 0));
  }
  return out;
}

/** Samples position + direction at distance `s` along the polyline (clamped to its ends). */
export function samplePolyline(
  points: Float32Array,
  start: number,
  lengths: Float32Array,
  s: number,
  out: PathPose,
): PathPose {
  const count = lengths.length;
  const total = lengths[count - 1] ?? 0;
  const d = Math.max(0, Math.min(total, s));
  let lo = 0;
  let hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((lengths[mid] ?? 0) <= d) lo = mid;
    else hi = mid;
  }
  const a = (start + lo) * 3;
  const b = (start + hi) * 3;
  const seg = (lengths[hi] ?? 0) - (lengths[lo] ?? 0);
  const t = seg > 1e-6 ? (d - (lengths[lo] ?? 0)) / seg : 0;
  const ax = points[a] ?? 0;
  const az = points[a + 2] ?? 0;
  const bx = points[b] ?? 0;
  const bz = points[b + 2] ?? 0;
  out.x = ax + (bx - ax) * t;
  out.y = (points[a + 1] ?? 0) + ((points[b + 1] ?? 0) - (points[a + 1] ?? 0)) * t;
  out.z = az + (bz - az) * t;
  // sqrt, not Math.hypot: this runs for every walker and car every step, and hypot is far slower in V8.
  const len = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az)) || 1;
  out.dx = (bx - ax) / len;
  out.dz = (bz - az) / len;
  return out;
}
