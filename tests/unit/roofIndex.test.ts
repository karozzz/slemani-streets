import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three/webgpu';
import { roofIndex } from '../../src/game/world/walkSolids';

describe('roofIndex', () => {
  it('indexes upward triangles at their world position (group transform applied), skips walls', () => {
    const g = new BufferGeometry();
    g.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([0, 5, 0, 10, 5, 0, 0, 5, 10, 0, 0, 0, 10, 0, 0, 0, 5, 0]), 3),
    );
    g.setAttribute(
      'normal',
      new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
    );
    g.setIndex([0, 1, 2, 3, 4, 5]);
    const mesh = new Mesh(g);
    mesh.name = 'buildings';
    const group = new Group();
    group.position.set(100, 0, -50);
    group.rotation.y = Math.PI / 2;
    group.add(mesh);
    const index = roofIndex(group);
    expect(index.count).toBe(1);
    // Local (2, 2) -> rotated by 90 degrees about y: world x = 100 + z, z = -50 - x.
    expect(index.covers(102, -52)).toBe(true);
    expect(index.covers(2, 2)).toBe(false);
  });
});
