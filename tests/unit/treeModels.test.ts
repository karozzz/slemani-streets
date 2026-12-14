import { describe, expect, it } from 'vitest';
import { TREE_SPECIES } from '../../src/content/trees';
import { treeMesh } from '../../src/game/world/treeModels';

describe('treeMesh', () => {
  it.each(TREE_SPECIES)('%s is a valid, budgeted mesh with leaf sway', (species) => {
    const m = treeMesh(species);
    const verts = m.sway.length;
    expect(m.position.length).toBe(verts * 3);
    expect(m.index.length % 3).toBe(0);
    expect(Math.max(...m.index)).toBeLessThan(verts);
    expect(m.index.length / 3).toBeLessThan(600);
    expect(Math.max(...m.sway)).toBeGreaterThan(0.3);
    expect(m.position.every(Number.isFinite)).toBe(true);
  });

  it.each(TREE_SPECIES)('%s far silhouette is at most 40 triangles and about as tall', (species) => {
    const far = treeMesh(species, true);
    const near = treeMesh(species);
    expect(far.index.length / 3).toBeLessThanOrEqual(40);
    expect(Math.max(...far.index)).toBeLessThan(far.sway.length);
    const top = (m: typeof far): number => Math.max(...m.position.filter((_, i) => i % 3 === 1));
    expect(top(far) / top(near)).toBeGreaterThan(0.75);
    expect(top(far) / top(near)).toBeLessThan(1.25);
  });
});
