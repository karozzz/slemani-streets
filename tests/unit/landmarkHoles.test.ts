import { describe, expect, it } from 'vitest';
import { DoubleSide, Vector3 } from 'three/webgpu';
import { LandmarkOverrideSchema } from '../../src/content/landmarkModels';
import { Physics } from '../../src/engine/physics/Physics';
import { createLandmarkMaterial } from '../../src/game/world/LandmarkMaterial';
import { LandmarkOverrides } from '../../src/game/world/LandmarkOverrides';
import { classifyRay } from '../../tools/landmarks/faces';

describe('landmark holes', () => {
  it('draws both sides of landmark faces and casts shadows from both', () => {
    const m = createLandmarkMaterial();
    expect(m.side).toBe(DoubleSide);
    expect(m.shadowSide).toBe(DoubleSide);
  });

  it('classifies what a ray from a face meets (face audit)', () => {
    expect(classifyRay(null, 0, false)).toBe('sky');
    expect(classifyRay(null, 0, true)).toBe('closed');
    expect(classifyRay(3, 0.8, false)).toBe('closed');
    expect(classifyRay(3, -0.8, false)).toBe('open');
    expect(classifyRay(0.1, -0.8, false)).toBe('backed');
  });

  it('stops a camera ray at the drawn model, not only at its collider', async () => {
    const physics = await Physics.create();
    // A 10 m block greybox on x 0..10, z 0..10 standing on y 0 (no hand-made asset: its procedural model is drawn).
    const entry = LandmarkOverrideSchema.parse({
      id: 'probe_block',
      model: 'block',
      footprint: [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
      holes: [],
      margin: 0,
      lodMargin: 0,
      hideMinY: -1,
      hideMaxY: 20,
      styles: [0],
      groundY: 0,
      collider: false,
      blockHeight: 10,
    });
    const lm = new LandmarkOverrides(physics, 200, 400, [entry]);
    const mesh = lm.root.children[0];
    if (!mesh) throw new Error('no landmark mesh');
    mesh.visible = true;
    mesh.updateMatrixWorld(true);
    const from = new Vector3(-5, 4, 5);
    const east = new Vector3(1, 0, 0);
    expect(lm.castRay(from, east, 20)).toBeCloseTo(5, 1);
    expect(lm.castRay(from, east, 3)).toBeNull();
    expect(lm.castRay(from, new Vector3(-1, 0, 0), 20)).toBeNull();
    mesh.visible = false;
    expect(lm.castRay(from, east, 20)).toBeNull();
  });
});
