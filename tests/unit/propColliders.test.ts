import { describe, expect, it } from 'vitest';
import { PROP_COLLIDERS } from '../../src/content/propColliders';
import { vehicleClass } from '../../src/content/vehicles';
import { Physics } from '../../src/engine/physics/Physics';
import { Vehicle } from '../../src/engine/physics/Vehicle';
import { DressingColliders, poleColliders, type PoleKind } from '../../src/game/systems/DressingColliders';

const kinds: PoleKind[] = [null, 'lamp', 'tree'];

describe('prop colliders', () => {
  it('gives lamps and trees scaled cylinders and skips roof tanks', () => {
    const poles = Float32Array.from([1, 2, 3, 1, 0, 4, 5, 6, 1, 1, 7, 8, 9, 2, 2]);
    const boxes = poleColliders(poles, (t) => kinds[t] ?? null, PROP_COLLIDERS);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ x: 4, y0: 5, z: 6, round: true, halfWid: PROP_COLLIDERS.lamp.radius });
    expect(boxes[1]?.halfWid).toBeCloseTo(PROP_COLLIDERS.tree.radius * 2);
    expect(boxes[1]?.y1).toBeCloseTo(8 + PROP_COLLIDERS.tree.height * 2);
  });

  it('stops or deflects a car driving into a lamp post (headless Rapier)', async () => {
    const physics = await Physics.create();
    const n = 3;
    physics.addTerrain(
      'flat',
      { n, cell: 500, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
      -500,
      -500,
    );
    const colliders = new DressingColliders(physics, 250, 400, 600, 100);
    colliders.set(
      '0_0',
      poleColliders(Float32Array.from([0, 0, -15, 1, 1]), (t) => kinds[t] ?? null, PROP_COLLIDERS),
    );
    colliders.prime(0, 0);
    expect(colliders.colliderCount).toBe(1);

    const car = new Vehicle(physics, vehicleClass('saray_sedan').spec, 0, 0.8, 0, 0);
    for (let i = 0; i < 60; i++) {
      car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
      physics.step(1 / 60);
    }
    car.body.setLinvel({ x: 0, y: 0, z: -50 / 3.6 }, true);
    for (let i = 0; i < 180; i++) {
      car.step(1 / 60, { throttle: 0.5, brake: 0, steer: 0, handbrake: false });
      physics.step(1 / 60);
    }
    const p = car.body.translation();
    // Without the post the car is ~40 m down the road; with it, it is held at the post or pushed off the line.
    expect(p.z > -20 || Math.abs(p.x) > 1.5).toBe(true);
  });
});
