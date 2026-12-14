import { describe, expect, it } from 'vitest';
import { CharacterBody } from '../../src/engine/physics/CharacterBody';
import { Physics } from '../../src/engine/physics/Physics';

/** Gently rolling ground like the baked terrain: 3.9 m cells, a few centimetres of relief per cell. */
async function rollingWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 65;
  const cell = 3.90625;
  const heights = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      heights[j * n + i] = 0.35 * Math.sin(i * 0.37) * Math.cos(j * 0.23) + 0.02 * ((i * 7 + j * 13) % 5);
  physics.addTerrain('rolling', { n, cell, heights, ground: new Uint8Array(n * n) }, -125, -125);
  physics.step(1 / 60);
  return physics;
}

describe('character controller on terrain', () => {
  it.each([1.6, 4.2, 6.8])('never loses a step running across rolling ground at %d m/s', async (speed) => {
    const physics = await rollingWorld();
    const body = new CharacterBody(physics, 100, (physics.terrainHeight(100, 3) ?? 0) + 0.05, 3);
    for (let i = 0; i < 30; i++) {
      body.move(1 / 60, 0, 0, false, 0);
      physics.step(1 / 60);
    }
    let lost = 0;
    let px = body.feet.x;
    for (let i = 0; i < 600; i++) {
      body.move(1 / 60, -speed, 0, false, 0);
      physics.step(1 / 60);
      if (px - body.feet.x < (speed / 60) * 0.3) lost++;
      px = body.feet.x;
    }
    expect(lost).toBe(0);
  });
});
