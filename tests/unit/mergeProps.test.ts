import { describe, expect, it } from 'vitest';
import { clearPropRecords, mergePropInstances, type PropSource } from '../../src/engine/streaming/mergeProps';

const unit: PropSource = {
  position: Float32Array.from([1, 0, 0, 0, 2, 0, 0, 0, 1]),
  normal: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
  color: Float32Array.from([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]),
  colorSize: 4,
  facade: Float32Array.from([0, 3, 7, 0, 0, 3, 7, 0, 0, 3, 7, 0]),
  index: Uint32Array.from([0, 1, 2]),
};

describe('prop merging (one static mesh per chunk)', () => {
  it('bakes yaw, scale and translation like a Y-axis quaternion', () => {
    const m = mergePropInstances([unit], [{ type: 0, yaw: Math.PI / 2, scale: 2, x: 10, y: 5, z: 20 }], 100, 200);
    expect(m).not.toBeNull();
    const p = Array.from(m?.position ?? []);
    // (1,0,0) rotated +90° about Y → (0,0,−1), ×2, then + (110, 5, 220).
    expect(p[0]).toBeCloseTo(110, 5);
    expect(p[1]).toBeCloseTo(5, 5);
    expect(p[2]).toBeCloseTo(218, 5);
    // Up stays up, scaled.
    expect(p[4]).toBeCloseTo(9, 5);
    const n = Array.from(m?.normal ?? []);
    expect(n[0]).toBeCloseTo(0, 5);
    expect(n[2]).toBeCloseTo(-1, 5);
  });

  it('offsets indices per instance, keeps colours and facade data, skips unknown types', () => {
    const m = mergePropInstances(
      [unit, null],
      [
        { type: 0, yaw: 0, scale: 1, x: 0, y: 0, z: 0 },
        { type: 1, yaw: 0, scale: 1, x: 0, y: 0, z: 0 },
        { type: 0, yaw: 0, scale: 1, x: 5, y: 0, z: 0 },
      ],
      0,
      0,
    );
    expect(Array.from(m?.index ?? [])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(m?.position.length).toBe(18);
    expect(Array.from(m?.color?.slice(16, 20) ?? [])).toEqual([0, 1, 0, 1]);
    expect(Array.from(m?.facade?.slice(12, 16) ?? [])).toEqual([0, 3, 7, 0]);
  });

  it('returns null when no record has a library mesh', () => {
    expect(mergePropInstances([null], [{ type: 0, yaw: 0, scale: 1, x: 0, y: 0, z: 0 }], 0, 0)).toBeNull();
  });
});

describe('clearPropRecords', () => {
  const rec = (x: number, z: number) => ({ type: 0, yaw: 0, scale: 1, x, y: 0, z });
  const square = [
    [100, 100],
    [110, 100],
    [110, 110],
    [100, 110],
  ] as const;

  it('drops whole instances whose base is inside a clearing or its margin, in world coordinates', () => {
    const records = [rec(5, 5), rec(11.5, 5), rec(13, 5), rec(-5, -5)];
    const kept = clearPropRecords(records, [{ polygon: square, margin: 2 }], 100, 100);
    expect(kept).toEqual([rec(13, 5), rec(-5, -5)]);
  });

  it('keeps every record when nothing is cleared', () => {
    const records = [rec(5, 5)];
    expect(clearPropRecords(records, [], 100, 100)).toBe(records);
  });
});
