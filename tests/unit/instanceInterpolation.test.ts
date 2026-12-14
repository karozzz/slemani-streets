import { afterEach, describe, expect, it } from 'vitest';
import { BoxGeometry, MeshBasicMaterial } from 'three/webgpu';
import { InstanceBatch } from '../../src/engine/render/InstanceBatch';

const made: InstanceBatch[] = [];
function batch(interpolate = true): InstanceBatch {
  const b = new InstanceBatch(new BoxGeometry(), new MeshBasicMaterial(), 8, interpolate);
  made.push(b);
  return b;
}
const pose = (b: InstanceBatch, i: number): number[] => Array.from(b.transform.array.slice(i * 4, i * 4 + 4));
const place = (b: InstanceBatch, i: number, x: number, z: number, yaw = 0): void => b.set(i, x, 0, z, yaw, 1, 0, 0, 0);

afterEach(() => {
  for (const b of made.splice(0)) b.dispose();
});

describe('InstanceBatch render interpolation', () => {
  it('draws the pose between the previous and the current step by alpha', () => {
    const b = batch();
    const i = b.add([]);
    InstanceBatch.beginStep();
    place(b, i, 0, 0);
    InstanceBatch.beginStep();
    place(b, i, 1, 2);
    InstanceBatch.interpolateAll(0.25);
    const [x, , z] = pose(b, i);
    expect(x).toBeCloseTo(0.25, 6);
    expect(z).toBeCloseTo(0.5, 6);
    InstanceBatch.interpolateAll(1);
    expect(pose(b, i)[0]).toBeCloseTo(1, 6);
  });

  it('a new slot starts where it is first placed (no slide from the origin)', () => {
    const b = batch();
    InstanceBatch.beginStep();
    const i = b.add([]);
    place(b, i, 50, 60);
    InstanceBatch.interpolateAll(0);
    expect(pose(b, i).slice(0, 3)).toEqual([50, 0, 60]);
  });

  it('turns the short way round across ±π', () => {
    const b = batch();
    const i = b.add([]);
    place(b, i, 0, 0, Math.PI - 0.1);
    InstanceBatch.beginStep();
    place(b, i, 0, 0, -Math.PI + 0.1);
    InstanceBatch.interpolateAll(0.5);
    const yaw = pose(b, i)[3] ?? 0;
    expect(Math.abs(Math.abs(yaw) - Math.PI)).toBeLessThan(1e-5);
  });

  it('snaps a respawned or teleported instance instead of sliding it across the city', () => {
    const b = batch();
    const i = b.add([]);
    place(b, i, 0, 0);
    InstanceBatch.beginStep();
    place(b, i, 300, 0);
    InstanceBatch.interpolateAll(0.1);
    expect(pose(b, i)[0]).toBe(300);
  });

  it('keeps each instance with its own history when swapRemove compacts the pool', () => {
    const b = batch();
    const a = b.add([]);
    const c = b.add([]);
    place(b, a, 0, 0);
    place(b, c, 10, 0);
    InstanceBatch.beginStep();
    place(b, a, 1, 0);
    place(b, c, 11, 0);
    expect(b.swapRemove(a)).toBe(c);
    InstanceBatch.interpolateAll(0.5);
    expect(pose(b, a)[0]).toBeCloseTo(10.5, 6);
  });

  it('leaves non-interpolated batches exactly as set', () => {
    const b = batch(false);
    const i = b.add([]);
    place(b, i, 0, 0);
    InstanceBatch.beginStep();
    place(b, i, 1, 0);
    InstanceBatch.interpolateAll(0.5);
    expect(pose(b, i)[0]).toBe(1);
  });
});

describe('InstanceBatch visibility', () => {
  it('is hidden while empty, so three.js skips its per-object setup', () => {
    const b = batch();
    expect(b.mesh.visible).toBe(false);
    const a = b.add([]);
    b.add([]);
    expect(b.mesh.visible).toBe(true);
    b.swapRemove(a);
    expect(b.mesh.visible).toBe(true);
    b.swapRemove(0);
    expect(b.mesh.visible).toBe(false);
  });
});
