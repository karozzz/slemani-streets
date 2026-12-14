import { describe, expect, it } from 'vitest';
import { chunkIndex, decodeTerrainTile, encodeTerrainTile, GroundClass } from '../../src/engine/streaming/ChunkFormat';

describe('terrain tile format', () => {
  it('round-trips heights to decimetre precision and ground classes exactly', () => {
    const n = 4;
    const heights = Float32Array.from({ length: n * n }, (_, i) => -12.34 + i * 7.77);
    const ground = Uint8Array.from({ length: n * n }, (_, i) => i % 7);
    const bytes = encodeTerrainTile({ n, cell: 3.90625, heights, ground });
    const out = decodeTerrainTile(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
    expect(out.n).toBe(n);
    expect(out.cell).toBeCloseTo(3.90625, 6);
    out.heights.forEach((h, i) => expect(Math.abs(h - (heights[i] ?? 0))).toBeLessThanOrEqual(0.05));
    expect(Array.from(out.ground)).toEqual(Array.from(ground));
    expect(out.ground[2]).toBe(GroundClass.water);
  });

  it('rejects a file without the magic number', () => {
    expect(() => decodeTerrainTile(new ArrayBuffer(32))).toThrow(/magic/);
  });

  it('indexes chunks with floor semantics across the origin', () => {
    expect(chunkIndex(0, 250)).toBe(0);
    expect(chunkIndex(249.9, 250)).toBe(0);
    expect(chunkIndex(-0.1, 250)).toBe(-1);
    expect(chunkIndex(-250, 250)).toBe(-1);
  });
});

describe('prop instance format', () => {
  it('round-trips type, yaw, scale and decimetre positions', async () => {
    const { encodeProps, decodeProps } = await import('../../src/engine/streaming/ChunkFormat');
    const recs = [
      { type: 4, yaw: 1.2, scale: 1, x: 12.34, y: -3.21, z: 249.9 },
      { type: 7, yaw: 6.1, scale: 1.37, x: 0, y: 120.5, z: 0.05 },
    ];
    const bytes = encodeProps(recs);
    const out = decodeProps(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(out).toHaveLength(2);
    out.forEach((o, i) => {
      const r = recs[i]!;
      expect(o.type).toBe(r.type);
      expect(Math.abs(o.yaw - r.yaw)).toBeLessThan(0.03);
      expect(o.scale).toBeCloseTo(r.scale, 3);
      expect(Math.abs(o.x - r.x)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(o.y - r.y)).toBeLessThanOrEqual(0.05);
      expect(Math.abs(o.z - r.z)).toBeLessThanOrEqual(0.05);
    });
  });
});
