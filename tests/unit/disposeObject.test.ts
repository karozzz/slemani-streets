import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  BufferGeometry,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
} from 'three/webgpu';
import { disposeObject } from '../../src/engine/render/disposeObject';

function watch(target: { addEventListener: (type: 'dispose', fn: () => void) => void }): ReturnType<typeof vi.fn> {
  const fn = vi.fn();
  target.addEventListener('dispose', fn);
  return fn;
}

describe('disposeObject', () => {
  it('dispatches dispose on every mesh and disposes its geometry', () => {
    const shared = new MeshBasicMaterial();
    const root = new Group();
    const a = new Mesh(new BoxGeometry(), shared);
    const nested = new Group();
    const b = new Mesh(new BoxGeometry(), shared);
    const inst = new InstancedMesh(new BoxGeometry(), shared, 2);
    const pts = new Points(new BufferGeometry(), new PointsMaterial());
    nested.add(b, inst);
    root.add(a, nested, pts);

    const objects = [a, b, inst, pts];
    const objectSpies = objects.map((o) => watch(o));
    const geometrySpies = objects.map((o) => watch(o.geometry));

    disposeObject(root, { materials: false });

    for (const spy of [...objectSpies, ...geometrySpies]) expect(spy).toHaveBeenCalledTimes(1);
  });

  it('leaves materials alone unless asked', () => {
    const m = new MeshBasicMaterial();
    const spy = watch(m);
    disposeObject(new Mesh(new BoxGeometry(), m), { materials: false });
    expect(spy).not.toHaveBeenCalled();
  });

  it('never disposes materials in keep, but disposes the others', () => {
    const shared = new MeshBasicMaterial();
    const own = new MeshBasicMaterial();
    const second = new MeshBasicMaterial();
    const sharedSpy = watch(shared);
    const ownSpy = watch(own);
    const secondSpy = watch(second);
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(), shared), new Mesh(new BoxGeometry(), own));
    root.add(new Mesh(new BoxGeometry(), [shared, second]));

    disposeObject(root, { materials: true, keep: new Set([shared]) });

    expect(sharedSpy).not.toHaveBeenCalled();
    expect(ownSpy).toHaveBeenCalledTimes(1);
    expect(secondSpy).toHaveBeenCalledTimes(1);
  });

  it('ignores objects without geometry', () => {
    expect(() => disposeObject(new Group(), { materials: true })).not.toThrow();
  });
});
