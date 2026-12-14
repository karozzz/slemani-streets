/**
 * Binary formats shared by the offline city pipeline (writer) and the runtime (reader).
 * Pure functions, no three.js — unit-tested.
 */

/** Terrain tile: magic, version, n (vertices per side), cell size, then n*n Int16 heights (dm) and n*n Uint8 ground classes. */
export const TERRAIN_MAGIC = 0x54524e31; // "TRN1"
export const TERRAIN_HEADER_BYTES = 16;
export const HEIGHT_SCALE = 10; // decimetres

export const GroundClass = {
  bare: 0,
  grass: 1,
  water: 2,
  paved: 3,
  trees: 4,
  sand: 5,
  farmland: 6,
} as const;
export type GroundClass = (typeof GroundClass)[keyof typeof GroundClass];

export interface TerrainTile {
  readonly n: number;
  readonly cell: number;
  readonly heights: Float32Array;
  readonly ground: Uint8Array;
}

export function encodeTerrainTile(tile: TerrainTile): Uint8Array {
  const count = tile.n * tile.n;
  const heightBytes = count * 2;
  const total = TERRAIN_HEADER_BYTES + heightBytes + count;
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  view.setUint32(0, TERRAIN_MAGIC, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, tile.n, true);
  view.setFloat32(12, tile.cell, true);
  for (let i = 0; i < count; i++) {
    const h = tile.heights[i] ?? 0;
    const dm = Math.max(-32768, Math.min(32767, Math.round(h * HEIGHT_SCALE)));
    view.setInt16(TERRAIN_HEADER_BYTES + i * 2, dm, true);
  }
  new Uint8Array(buf, TERRAIN_HEADER_BYTES + heightBytes, count).set(tile.ground.subarray(0, count));
  return new Uint8Array(buf);
}

export function decodeTerrainTile(data: ArrayBuffer): TerrainTile {
  const view = new DataView(data);
  if (view.getUint32(0, true) !== TERRAIN_MAGIC) throw new Error('terrain tile: bad magic');
  const n = view.getUint32(8, true);
  const cell = view.getFloat32(12, true);
  const count = n * n;
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    heights[i] = view.getInt16(TERRAIN_HEADER_BYTES + i * 2, true) / HEIGHT_SCALE;
  }
  const ground = new Uint8Array(data.slice(TERRAIN_HEADER_BYTES + count * 2, TERRAIN_HEADER_BYTES + count * 3));
  return { n, cell, heights, ground };
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

export function chunkIndex(v: number, chunkSize: number): number {
  return Math.floor(v / chunkSize);
}

/** Prop instances file: magic, version, count, then 10-byte records (type, variant, yaw, scale, x, y, z). */
export const PROPS_MAGIC = 0x50525031; // "PRP1"
const PROP_RECORD = 10;

export interface PropRecord {
  readonly type: number;
  /** Yaw in radians [0, 2π). */
  readonly yaw: number;
  /** Uniform scale (0–4). */
  readonly scale: number;
  /** Position relative to the chunk origin (x, z) and the world origin (y), metres. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function encodeProps(records: readonly PropRecord[]): Uint8Array {
  const buf = new ArrayBuffer(12 + records.length * PROP_RECORD);
  const v = new DataView(buf);
  v.setUint32(0, PROPS_MAGIC, true);
  v.setUint32(4, 1, true);
  v.setUint32(8, records.length, true);
  records.forEach((r, i) => {
    const o = 12 + i * PROP_RECORD;
    const yaw = ((r.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    v.setUint8(o, r.type);
    v.setUint8(o + 1, Math.round((yaw / (Math.PI * 2)) * 255));
    v.setUint16(o + 2, Math.max(0, Math.min(65535, Math.round(r.scale * 16000))), true);
    v.setInt16(o + 4, Math.round(r.x * 10), true);
    v.setInt16(o + 6, Math.round(r.y * 10), true);
    v.setInt16(o + 8, Math.round(r.z * 10), true);
  });
  return new Uint8Array(buf);
}

export function decodeProps(data: ArrayBuffer): PropRecord[] {
  const v = new DataView(data);
  if (v.getUint32(0, true) !== PROPS_MAGIC) throw new Error('props: bad magic');
  const n = v.getUint32(8, true);
  const out: PropRecord[] = [];
  for (let i = 0; i < n; i++) {
    const o = 12 + i * PROP_RECORD;
    out.push({
      type: v.getUint8(o),
      yaw: (v.getUint8(o + 1) / 255) * Math.PI * 2,
      scale: v.getUint16(o + 2, true) / 16000,
      x: v.getInt16(o + 4, true) / 10,
      y: v.getInt16(o + 6, true) / 10,
      z: v.getInt16(o + 8, true) / 10,
    });
  }
  return out;
}
