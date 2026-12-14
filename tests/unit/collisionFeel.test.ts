import { describe, expect, it } from 'vitest';
import { Physics } from '../../src/engine/physics/Physics';
import { Vehicle } from '../../src/engine/physics/Vehicle';
import { vehicleClass } from '../../src/content/vehicles';

const spec = vehicleClass('saray_sedan').spec;

async function flatWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 2000, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
    -2000,
    -2000,
  );
  return physics;
}

/** A settled car rolling at `kmh` with heading `yaw` (forward = −Z at yaw 0). */
function cruising(physics: Physics, kmh: number, yaw: number, carSpec: Vehicle['spec'] = spec): Vehicle {
  const car = new Vehicle(physics, carSpec, 0, 0.8, 0, yaw);
  for (let i = 0; i < 60; i++) {
    car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    physics.step(1 / 60);
  }
  const v = kmh / 3.6;
  car.body.setLinvel({ x: -Math.sin(yaw) * v, y: 0, z: -Math.cos(yaw) * v }, true);
  return car;
}

/** Drives with throttle and steer for `seconds`; returns the end ground speed (km/h) and the peak upward speed. */
function drive(physics: Physics, car: Vehicle, seconds: number, steer: number): { kmh: number; maxVy: number } {
  let maxVy = 0;
  for (let i = 0; i < seconds * 60; i++) {
    car.step(1 / 60, { throttle: 0.6, brake: 0, steer, handbrake: false });
    physics.step(1 / 60);
    maxVy = Math.max(maxVy, car.body.linvel().y);
  }
  const v = car.body.linvel();
  return { kmh: Math.hypot(v.x, v.z) * 3.6, maxVy };
}

describe('collision feel (headless Rapier)', () => {
  it('scrapes along a facade baked from separate pieces without catching on the seams', async () => {
    const physics = await flatWorld();
    // Wall face at x = −3 from 1.5 m quads that share positions but not vertices, like baked facade pieces.
    const pts: number[] = [];
    const idx: number[] = [];
    for (let z = 5; z > -200; z -= 1.5) {
      const b = pts.length / 3;
      pts.push(-3, -1, z, -3, -1, z - 1.5, -3, 8, z - 1.5, -3, 8, z);
      pts.push(-3.5, -1, z, -3.5, -1, z - 1.5, -3.5, 8, z - 1.5, -3.5, 8, z);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3, b + 4, b + 6, b + 5, b + 4, b + 7, b + 6);
    }
    physics.addStaticMesh('facade', new Float32Array(pts), new Uint32Array(idx));
    // Square-edged chassis, so this checks the mesh's own seam handling rather than the bevel.
    const car = cruising(physics, 100, 0.25, { ...spec, chassisBevel: 0 });
    const r = drive(physics, car, 2, -0.2);
    expect(r.kmh).toBeGreaterThan(50);
    expect(r.maxVy).toBeLessThan(0.5);
  });

  it('scrapes along a fence of chained collider pieces without stopping dead at a joint', async () => {
    const physics = await flatWorld();
    const R = physics.rapier;
    for (let z = 5; z > -300; z -= 30) {
      physics.world.createCollider(R.ColliderDesc.cuboid(0.06, 1, 15.03).setTranslation(-3, 0.5, z - 15));
    }
    const car = cruising(physics, 100, 0.25);
    const r = drive(physics, car, 2.5, -0.2);
    expect(r.kmh).toBeGreaterThan(40);
  });

  it('mounts a road kerb and a kerb-only median at speed without launching', async () => {
    for (const [h, kmh] of [
      [0.15, 90],
      [0.22, 60],
    ] as const) {
      const physics = await flatWorld();
      const R = physics.rapier;
      physics.world.createCollider(R.ColliderDesc.cuboid(400, h / 2 + 0.25, 3).setTranslation(0, h / 2 - 0.25, -13));
      const car = cruising(physics, kmh, Math.PI / 3);
      const r = drive(physics, car, 2.5, 0);
      const q = car.body.rotation();
      expect(r.maxVy).toBeLessThan(1.5);
      expect(1 - 2 * (q.x * q.x + q.z * q.z)).toBeGreaterThan(0.95);
      expect(r.kmh).toBeGreaterThan(kmh * 0.8);
    }
  });
});
