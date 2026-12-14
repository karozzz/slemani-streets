import { describe, expect, it } from 'vitest';
import { BoxGeometry, BufferAttribute, Matrix4 } from 'three';
import { extractColliderMesh } from '../../src/game/systems/colliderMesh';

describe('extractColliderMesh', () => {
  const box = new BoxGeometry(2, 2, 2);
  const position = box.getAttribute('position') as BufferAttribute;
  const normal = box.getAttribute('normal') as BufferAttribute;
  const index = box.getIndex() as BufferAttribute;
  const identity = new Matrix4().elements;

  it('keeps walls only (drops roof and floor) and leaves out unused vertices', () => {
    const { vertices, indices } = extractColliderMesh([{ position, normal, index, matrix: identity, keepAll: false }]);
    // 4 side faces × 2 triangles; each face has its own 4 vertices.
    expect(indices.length).toBe(4 * 2 * 3);
    expect(vertices.length).toBe(4 * 4 * 3);
    for (const i of indices) expect(i).toBeLessThan(vertices.length / 3);
  });

  it('keeps everything for sidewalks and applies the world matrix', () => {
    const m = new Matrix4().makeTranslation(100, 5, -20).elements;
    const { vertices, indices } = extractColliderMesh([{ position, normal, index, matrix: m, keepAll: true }]);
    expect(indices.length).toBe(index.count);
    let minX = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < vertices.length; i += 3) {
      minX = Math.min(minX, vertices[i] ?? 0);
      maxY = Math.max(maxY, vertices[i + 1] ?? 0);
    }
    expect(minX).toBeCloseTo(99);
    expect(maxY).toBeCloseTo(6);
  });

  it('merges several meshes with offset indices and returns empty arrays for nothing', () => {
    const one = extractColliderMesh([{ position, normal, index, matrix: identity, keepAll: true }]);
    const two = extractColliderMesh([
      { position, normal, index, matrix: identity, keepAll: true },
      { position, normal, index, matrix: identity, keepAll: true },
    ]);
    expect(two.indices.length).toBe(one.indices.length * 2);
    expect(Math.max(...two.indices)).toBe(two.vertices.length / 3 - 1);
    expect(extractColliderMesh([]).indices.length).toBe(0);
  });

  it('keeps only road triangles lifted over the ground by min..max', () => {
    const sheet = (y: number): { position: BufferAttribute; index: BufferAttribute } => ({
      position: new BufferAttribute(new Float32Array([0, y, 0, 1, y, 0, 0, y, 1]), 3),
      index: new BufferAttribute(new Uint32Array([0, 1, 2]), 1),
    });
    const keep = (y: number): number =>
      extractColliderMesh([
        {
          ...sheet(y),
          normal: null,
          matrix: identity,
          keepAll: true,
          liftedOver: { groundAt: () => 0, min: 0.25, max: 1.8 },
        },
      ]).indices.length;
    expect(keep(0.1)).toBe(0);
    expect(keep(0.8)).toBe(3);
    expect(keep(5)).toBe(0);
  });
});
