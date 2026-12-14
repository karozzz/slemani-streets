/**
 * City map file (`map.binz`), baked by tools/city/13-map.ts from the baked chunks and read by the map UI.
 * Pure encode/decode, no DOM — unit-tested.
 * Binary layout (little endian):
 *   header: magic u32, version u32, minX f32, minZ f32, cell f32 (metres per pixel), width u32, height u32,
 *           roadCount u32, pointCount u32, nameCount u32 (v3; pad before)
 *   raster: width × height u8 — low nibble = MapClass, high nibble = hillshade 0–15 (row-major, row 0 = minZ, north)
 *   roads:  roadCount × (pointStart u32, pointCount u16, cls u8, width u8 in 0.25 m, oneway i8 — v2,
 *           name u16 — v3, 1-based into the name table, 0 = unnamed)
 *   points: pointCount × (x u16, z u16) in half metres from (minX, minZ)
 *   names:  nameCount × 4 strings (ckb, en, ar, number), each u16 byte length + UTF-8 (v3; deduped by the baker)
 */
export const MAP_MAGIC = 0x3150414d; // "MAP1"
const HEADER = 40;
/** v2 adds the one-way byte per road, v3 the street name; v1/v2 files still decode (two-way / unnamed). */
const MAP_VERSION = 3;
const ROAD_V1 = 8;
const ROAD_V2 = 9;
const ROAD = 11;
const NAME_FIELDS = ['ckb', 'en', 'ar', 'number'] as const;

/** Raster classes: ground classes 0–6 (see ChunkFormat.GroundClass), then map-only classes. */
export const MapClass = {
  bare: 0,
  grass: 1,
  water: 2,
  paved: 3,
  trees: 4,
  sand: 5,
  farmland: 6,
  building: 7,
  outside: 15,
} as const;

export interface MapRoad {
  readonly pointStart: number;
  readonly pointCount: number;
  /** RoadClassCode (0 trunk … 7 service). */
  readonly cls: number;
  /** Carriageway width in metres. */
  readonly width: number;
  /** The only direction cars may drive (1 = along the points, -1 = against), 0 / absent for two-way. */
  readonly oneway?: -1 | 0 | 1;
  /** Index into `CityMap.names`; absent for an unnamed road. */
  readonly name?: number;
}

/**
 * A street's proper name per language as the source has it. `number` holds a bare street number ("13") with no
 * language, shown with a "Street n" label.
 */
export interface StreetName {
  readonly ckb?: string;
  readonly en?: string;
  readonly ar?: string;
  readonly number?: string;
}

export interface CityMap {
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  readonly width: number;
  readonly height: number;
  readonly raster: Uint8Array;
  readonly roads: readonly MapRoad[];
  /** World-space x, z pairs (metres). */
  readonly points: Float32Array;
  /** Street name table (v3); empty for older files. */
  readonly names?: readonly StreetName[];
}

export function encodeMap(map: CityMap): Uint8Array {
  const pointCount = map.points.length / 2;
  const utf8 = new TextEncoder();
  const nameBytes = (map.names ?? []).flatMap((n) => NAME_FIELDS.map((f) => utf8.encode(n[f] ?? '')));
  const size =
    HEADER +
    map.raster.length +
    map.roads.length * ROAD +
    pointCount * 4 +
    nameBytes.reduce((sum, b) => sum + 2 + b.length, 0);
  const buf = new ArrayBuffer(size);
  const v = new DataView(buf);
  v.setUint32(0, MAP_MAGIC, true);
  v.setUint32(4, MAP_VERSION, true);
  v.setFloat32(8, map.minX, true);
  v.setFloat32(12, map.minZ, true);
  v.setFloat32(16, map.cell, true);
  v.setUint32(20, map.width, true);
  v.setUint32(24, map.height, true);
  v.setUint32(28, map.roads.length, true);
  v.setUint32(32, pointCount, true);
  v.setUint32(36, map.names?.length ?? 0, true);
  new Uint8Array(buf, HEADER, map.raster.length).set(map.raster);
  let o = HEADER + map.raster.length;
  for (const r of map.roads) {
    v.setUint32(o, r.pointStart, true);
    v.setUint16(o + 4, r.pointCount, true);
    v.setUint8(o + 6, r.cls);
    v.setUint8(o + 7, Math.max(0, Math.min(255, Math.round(r.width * 4))));
    v.setInt8(o + 8, r.oneway ?? 0);
    v.setUint16(o + 9, r.name === undefined ? 0 : r.name + 1, true);
    o += ROAD;
  }
  const minX = Math.fround(map.minX);
  const minZ = Math.fround(map.minZ);
  const q = (m: number): number => Math.max(0, Math.min(65535, Math.round(m * 2)));
  for (let i = 0; i < pointCount; i++) {
    v.setUint16(o, q((map.points[i * 2] ?? 0) - minX), true);
    v.setUint16(o + 2, q((map.points[i * 2 + 1] ?? 0) - minZ), true);
    o += 4;
  }
  const bytes = new Uint8Array(buf);
  for (const b of nameBytes) {
    if (b.length > 65535) throw new Error('map: street name too long');
    v.setUint16(o, b.length, true);
    bytes.set(b, o + 2);
    o += 2 + b.length;
  }
  return bytes;
}

function onewayOf(b: number): -1 | 0 | 1 {
  return b > 0 ? 1 : b < 0 ? -1 : 0;
}

export function decodeMap(data: ArrayBuffer): CityMap {
  const v = new DataView(data);
  if (v.getUint32(0, true) !== MAP_MAGIC) throw new Error('map: bad magic');
  const minX = v.getFloat32(8, true);
  const minZ = v.getFloat32(12, true);
  const cell = v.getFloat32(16, true);
  const width = v.getUint32(20, true);
  const height = v.getUint32(24, true);
  const roadCount = v.getUint32(28, true);
  const pointCount = v.getUint32(32, true);
  const version = v.getUint32(4, true);
  const nameCount = version >= 3 ? v.getUint32(36, true) : 0;
  const raster = new Uint8Array(data.slice(HEADER, HEADER + width * height));
  let o = HEADER + width * height;
  const roads: MapRoad[] = [];
  for (let i = 0; i < roadCount; i++) {
    const name = version >= 3 ? v.getUint16(o + 9, true) : 0;
    roads.push({
      pointStart: v.getUint32(o, true),
      pointCount: v.getUint16(o + 4, true),
      cls: v.getUint8(o + 6),
      width: v.getUint8(o + 7) / 4,
      oneway: version >= 2 ? onewayOf(v.getInt8(o + 8)) : 0,
      ...(name > 0 ? { name: name - 1 } : {}),
    });
    o += version >= 3 ? ROAD : version >= 2 ? ROAD_V2 : ROAD_V1;
  }
  const points = new Float32Array(pointCount * 2);
  for (let i = 0; i < pointCount; i++) {
    points[i * 2] = minX + v.getUint16(o, true) / 2;
    points[i * 2 + 1] = minZ + v.getUint16(o + 2, true) / 2;
    o += 4;
  }
  const utf8 = new TextDecoder();
  const names: StreetName[] = [];
  for (let i = 0; i < nameCount; i++) {
    const n: Record<string, string> = {};
    for (const f of NAME_FIELDS) {
      const len = v.getUint16(o, true);
      if (len > 0) n[f] = utf8.decode(new Uint8Array(data, o + 2, len));
      o += 2 + len;
    }
    names.push(n);
  }
  return { minX, minZ, cell, width, height, raster, roads, points, names };
}

/** Douglas–Peucker simplification of an x, z polyline (flat pairs); keeps the end points. */
export function simplifyPolyline(points: readonly number[], tolerance: number): number[] {
  const n = points.length / 2;
  if (n <= 2) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    const ax = points[a * 2] ?? 0;
    const az = points[a * 2 + 1] ?? 0;
    const dx = (points[b * 2] ?? 0) - ax;
    const dz = (points[b * 2 + 1] ?? 0) - az;
    const len = Math.hypot(dx, dz);
    let worst = -1;
    let worstD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const px = (points[i * 2] ?? 0) - ax;
      const pz = (points[i * 2 + 1] ?? 0) - az;
      const d = len > 1e-9 ? Math.abs(px * dz - pz * dx) / len : Math.hypot(px, pz);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2] ?? 0, points[i * 2 + 1] ?? 0);
  return out;
}

/** Hillshade 0–15 from a height grid (NW light, 45° altitude), `cell` metres between samples. */
export function hillshade(heights: Float32Array, width: number, height: number, cell: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const az = (315 * Math.PI) / 180;
  const alt = Math.PI / 4;
  const lx = Math.sin(az) * Math.cos(alt);
  const lz = -Math.cos(az) * Math.cos(alt);
  const ly = Math.sin(alt);
  const h = (x: number, z: number): number =>
    heights[Math.max(0, Math.min(height - 1, z)) * width + Math.max(0, Math.min(width - 1, x))] ?? 0;
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const dx = (h(x + 1, z) - h(x - 1, z)) / (2 * cell);
      const dz = (h(x, z + 1) - h(x, z - 1)) / (2 * cell);
      // Surface normal (−dx, 1, −dz) normalised, dotted with the light direction (+Z is south).
      const len = Math.hypot(dx, 1, dz);
      const lit = (-dx * lx + ly - dz * lz) / len;
      out[z * width + x] = Math.max(0, Math.min(15, Math.round((lit / ly) * 10)));
    }
  }
  return out;
}
