import { Line, Mesh, Points, type Material, type Object3D } from 'three/webgpu';

export interface DisposeOptions {
  /** Also dispose the materials of the tree (never set this for a tree that uses shared materials without `keep`). */
  readonly materials: boolean;
  /** Materials that other objects still use; they are never disposed. */
  readonly keep?: ReadonlySet<Material>;
}

/**
 * Frees the GPU side of a removed subtree. three's renderer drops a RenderObject only when its Object3D or its
 * Material dispatches 'dispose'; `geometry.dispose()` alone leaves the RenderObject (and its bindings) alive.
 * Shared materials must be passed in `keep`, or `materials` left false, otherwise every mesh using them is rebuilt.
 */
export function disposeObject(root: Object3D, opts: DisposeOptions): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh || o instanceof Points || o instanceof Line)) return;
    (o as Object3D).dispatchEvent({ type: 'dispose' });
    o.geometry.dispose();
    if (!opts.materials) return;
    const list: Material[] = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) if (!opts.keep?.has(m)) m.dispose();
  });
}
