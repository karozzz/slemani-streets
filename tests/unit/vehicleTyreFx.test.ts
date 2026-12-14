import { describe, expect, it } from 'vitest';
import { Group, type BufferAttribute, type InstancedMesh, type Mesh } from 'three/webgpu';
import { TyreFx, writeSkidSegment } from '../../src/game/fx/TyreFx';
import { VEHICLE_FX } from '../../src/content/vehicleFx';

function triNormalY(a: number[], b: number[], c: number[]): number {
  const ux = (b[0] as number) - (a[0] as number);
  const uz = (b[2] as number) - (a[2] as number);
  const vx = (c[0] as number) - (a[0] as number);
  const vz = (c[2] as number) - (a[2] as number);
  // y component of (b − a) × (c − a)
  return uz * vx - ux * vz;
}

describe('tyre skid marks', () => {
  it('writes an upward-facing quad of the requested width along the travel direction', () => {
    for (const [dx, dz] of [
      [0, -1],
      [1, 0],
      [-0.6, 0.8],
    ] as const) {
      const out = new Float32Array(18);
      expect(writeSkidSegment(out, 0, 0, 0, 0, dx, 0.1, dz, 0.1)).toBe(true);
      const v = (i: number): number[] => [out[i * 3] as number, out[i * 3 + 1] as number, out[i * 3 + 2] as number];
      expect(triNormalY(v(0), v(1), v(2))).toBeGreaterThan(0);
      expect(triNormalY(v(3), v(4), v(5))).toBeGreaterThan(0);
      // A-left to A-right spans the full width.
      expect(Math.hypot((out[0] as number) - (out[3] as number), (out[2] as number) - (out[5] as number))).toBeCloseTo(
        0.2,
        5,
      );
    }
  });

  it('ignores a zero-length step', () => {
    const out = new Float32Array(18).fill(7);
    expect(writeSkidSegment(out, 0, 1, 0, 1, 1, 0, 1, 0.1)).toBe(false);
    expect(out[0]).toBe(7);
  });

  it('lays segments only while sliding and continues one mark', () => {
    const root = new Group();
    const fx = new TyreFx(root);
    const step = VEHICLE_FX.skid.segmentLength * 1.01;
    for (let i = 0; i < 10; i++) fx.wheel(1, 0, 0, -i * step, 0.1, 0, -10, 1 / 60);
    expect(fx.segmentsWritten).toBe(0);
    for (let i = 0; i < 10; i++) fx.wheel(1, 0, 0, -i * step, 0.9, 0, -10, 1 / 60);
    // The first sliding call only opens the mark.
    expect(fx.segmentsWritten).toBe(9);
    fx.breakTrack(1);
    fx.wheel(1, 50, 0, 50, 0.9, 0, -10, 1 / 60);
    expect(fx.segmentsWritten).toBe(9);
    fx.update(1 / 60);
    const marks = root.getObjectByName('skidMarks') as Mesh;
    const pos = marks.geometry.getAttribute('position') as BufferAttribute;
    expect(pos.updateRanges.length).toBe(1);
    fx.dispose();
    expect(root.children.length).toBe(0);
  });

  it('wraps the ring buffer instead of growing', () => {
    const fx = new TyreFx(new Group());
    const step = VEHICLE_FX.skid.segmentLength * 1.01;
    const n = VEHICLE_FX.skid.segments + 20;
    for (let i = 0; i <= n; i++) fx.wheel(2, i * step, 0, 0, 1, 10, 0, 1 / 60);
    expect(fx.segmentsWritten).toBe(n);
    fx.update(1 / 60);
  });

  it('puffs smoke at heavy slides only, and the puffs die out', () => {
    const root = new Group();
    const fx = new TyreFx(root);
    for (let i = 0; i < 60; i++) fx.wheel(3, 0, 0, 0, VEHICLE_FX.smoke.threshold * 0.9, 0, 0, 1 / 60);
    expect(fx.livePuffs).toBe(0);
    for (let i = 0; i < 60; i++) {
      fx.wheel(3, 0, 0, 0, 1, 5, 0, 1 / 60);
      fx.update(1 / 60);
    }
    const live = fx.livePuffs;
    expect(live).toBeGreaterThan(VEHICLE_FX.smoke.rate * 0.5);
    expect(live).toBeLessThanOrEqual(VEHICLE_FX.smoke.puffs);
    const smoke = root.getObjectByName('tyreSmoke') as InstancedMesh;
    expect(smoke.count).toBe(VEHICLE_FX.smoke.puffs);
    for (let i = 0; i < 200; i++) fx.update(1 / 60);
    expect(fx.livePuffs).toBe(0);
  });

  it('keeps a not-yet-uploaded range and widens it across a ring-buffer wrap', () => {
    const root = new Group();
    const fx = new TyreFx(root);
    const pos = (root.getObjectByName('skidMarks') as Mesh).geometry.getAttribute('position') as BufferAttribute;
    const step = VEHICLE_FX.skid.segmentLength * 1.01;
    const floats = 18;
    const last = VEHICLE_FX.skid.segments - 1;
    // Fill up to the last slot, upload it (the renderer clears the ranges after an upload).
    for (let i = 0; i <= last; i++) fx.wheel(4, i * step, 0, 0, 1, 10, 0, 1 / 60);
    fx.update(1 / 60);
    pos.clearUpdateRanges();
    // Slot `last` is then written in one frame and slot 0 (the wrap) in the next, with no render in between.
    fx.wheel(4, (last + 2) * step, 0, 0, 1, 10, 0, 1 / 60);
    fx.update(1 / 60);
    fx.wheel(4, (last + 3) * step, 0, 0, 1, 10, 0, 1 / 60);
    fx.update(1 / 60);
    expect(pos.updateRanges.length).toBe(1);
    const r = pos.updateRanges[0] as { start: number; count: number };
    expect(r.start).toBe(0);
    expect(r.start + r.count).toBe(VEHICLE_FX.skid.segments * floats);
  });

  it('opens a fresh mark for a released track id', () => {
    const fx = new TyreFx(new Group());
    const step = VEHICLE_FX.skid.segmentLength * 1.01;
    fx.wheel(5, 0, 0, 0, 1, 0, 0, 1 / 60);
    fx.releaseTrack(5);
    fx.wheel(5, 40, 0, 0, 1, 0, 0, 1 / 60);
    fx.wheel(5, 40 + step, 0, 0, 1, 0, 0, 1 / 60);
    expect(fx.segmentsWritten).toBe(1);
  });
});
