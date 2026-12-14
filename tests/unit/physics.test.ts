import { describe, expect, it } from 'vitest';
import { DEBRIS_GROUPS, LIGHT_PROP_GROUPS, Physics } from '../../src/engine/physics/Physics';

describe('Physics heightfield', () => {
  it('matches the terrain tile layout (x along columns, z along rows)', async () => {
    const physics = await Physics.create();
    const n = 5;
    const cell = 10;
    const heights = new Float32Array(n * n);
    // h = x-index * 2 + z-index * 0.5 → distinguishes the two axes
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j * n + i] = i * 2 + j * 0.5;
    physics.addTerrain('t', { n, cell, heights, ground: new Uint8Array(n * n) }, 100, -40);
    physics.world.step();
    const at = (i: number, j: number): number | null => physics.groundHeight(100 + i * cell, -40 + j * cell);
    expect(at(0, 0)).toBeCloseTo(0, 3);
    expect(at(4, 0)).toBeCloseTo(8, 3);
    expect(at(0, 4)).toBeCloseTo(2, 3);
    expect(at(3, 2)).toBeCloseTo(7, 3);
  });

  it('drops a ball onto the terrain and lets it come to rest', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 50, heights: new Float32Array(n * n).fill(10), ground: new Uint8Array(n * n) },
      -50,
      -50,
    );
    const ball = physics.spawnBall(0, 30, 0, 1);
    for (let i = 0; i < 600; i++) physics.step(1 / 60);
    expect(ball.translation().y).toBeGreaterThan(10.5);
    expect(ball.translation().y).toBeLessThan(11.5);
  });

  it('terrainHeight ignores everything above the terrain and forgets removed tiles', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 50, heights: new Float32Array(n * n).fill(10), ground: new Uint8Array(n * n) },
      -50,
      -50,
    );
    const ball = physics.spawnBall(0, 30, 0, 2);
    ball.setGravityScale(0, true);
    physics.world.step();
    expect(physics.groundHeight(0, 0)).toBeCloseTo(32, 1);
    expect(physics.terrainHeight(0, 0)).toBeCloseTo(10, 3);
    physics.removeTerrain('flat');
    physics.world.step();
    expect(physics.terrainHeight(0, 0)).toBeNull();
  });

  it('staticGroundHeight skips dynamic and kinematic bodies but still finds static colliders', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 50, heights: new Float32Array(n * n).fill(10), ground: new Uint8Array(n * n) },
      -50,
      -50,
    );
    const R = physics.rapier;
    const ball = physics.spawnBall(0, 30, 0, 2);
    ball.setGravityScale(0, true);
    const kinematic = physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 20, 0));
    physics.world.createCollider(R.ColliderDesc.cuboid(2, 1, 2), kinematic);
    physics.world.step();
    expect(physics.groundHeight(0, 0)).toBeCloseTo(32, 1);
    expect(physics.staticGroundHeight(0, 0)).toBeCloseTo(10, 3);
    const wall = physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, 12, 0));
    physics.world.createCollider(R.ColliderDesc.cuboid(2, 1, 2), wall);
    physics.world.step();
    expect(physics.staticGroundHeight(0, 0)).toBeCloseTo(13, 3);
  });

  it('ground, static-ground and camera rays pass through light props and debris', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 50, heights: new Float32Array(n * n).fill(10), ground: new Uint8Array(n * n) },
      -50,
      -50,
    );
    const R = physics.rapier;
    const bin = physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, 12, 0));
    physics.world.createCollider(R.ColliderDesc.cuboid(1, 1, 1).setCollisionGroups(LIGHT_PROP_GROUPS), bin);
    const debris = physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(10, 12, 0));
    physics.world.createCollider(R.ColliderDesc.cuboid(1, 1, 1).setCollisionGroups(DEBRIS_GROUPS), debris);
    physics.world.step();
    for (const x of [0, 10]) {
      expect(physics.groundHeight(x, 0)).toBeCloseTo(10, 3);
      expect(physics.staticGroundHeight(x, 0)).toBeCloseTo(10, 3);
      expect(physics.castRay({ x, y: 30, z: 0 }, { x: 0, y: -1, z: 0 }, 15)).toBeNull();
    }
  });
});
