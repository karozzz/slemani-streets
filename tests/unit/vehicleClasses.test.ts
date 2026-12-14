import { describe, expect, it } from 'vitest';
import type { BufferAttribute, Mesh } from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import { Vehicle, type VehicleInput } from '../../src/engine/physics/Vehicle';
import { TAKEN_CLASS, VEHICLE_MODELS, VEHICLES, takenClass, vehicleClass } from '../../src/content/vehicles';
import { createVehicleMesh } from '../../src/game/factories/createVehicleMesh';
import { TRAFFIC_MODEL_DIMENSIONS } from '../../src/game/factories/createTrafficVehicleGeometry';

const DT = 1 / 60;
const IDLE: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

async function flatWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 4000, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
    -4000,
    -4000,
  );
  return physics;
}

function run(physics: Physics, car: Vehicle, seconds: number, input: VehicleInput): void {
  for (let i = 0; i < seconds * 60; i++) {
    car.step(DT, input);
    physics.step(DT);
  }
}

function upY(car: Vehicle): number {
  const r = car.body.rotation();
  return 1 - 2 * (r.x * r.x + r.z * r.z);
}

describe('taking traffic cars (G25)', () => {
  it('gives the class each body looks like; a taxi stays a sedan', () => {
    for (const model of VEHICLE_MODELS) expect(takenClass(model).model).toBe(model);
    expect(TAKEN_CLASS.sedan).toBe('saray_sedan');
    expect(vehicleClass('saray_sedan').liveries.some((l) => l.id === 'taxi')).toBe(true);
    for (const c of VEHICLES.filter((v) => v.model !== 'sedan')) {
      expect(c.liveries.some((l) => l.id === 'taxi')).toBe(false);
      // The player body is the traffic shell: same size, and the physics wheels sit under its arches.
      expect(c.body.length).toBeCloseTo(TRAFFIC_MODEL_DIMENSIONS[c.model].length, 6);
      expect(c.body.width).toBeCloseTo(TRAFFIC_MODEL_DIMENSIONS[c.model].width, 6);
    }
  });

  it('builds every body with switchable lamps and without the baked traffic wheels', () => {
    for (const c of VEHICLES.filter((v) => v.model !== 'sedan')) {
      const visual = createVehicleMesh(c, c.liveries[0] as (typeof c.liveries)[number]);
      const shell = visual.body.getObjectByName('shell') as Mesh;
      const groups = shell.geometry.groups;
      expect(groups.map((g) => g.count > 0)).toEqual([true, true, true, true, true]);
      expect(visual.wheels).toHaveLength(4);
      const col = shell.geometry.getAttribute('color') as BufferAttribute;
      const index = shell.geometry.getIndex();
      let rimFaces = 0;
      for (let i = 0; index && i < index.count; i++) {
        const v = index.getX(i);
        if (Math.abs(col.getX(v) - 0.74) + Math.abs(col.getY(v) - 0.75) + Math.abs(col.getZ(v) - 0.78) < 1e-3)
          rimFaces++;
      }
      expect(rimFaces).toBe(0);
      visual.dispose();
    }
  });

  for (const cls of VEHICLES) {
    describe(cls.id, () => {
      it('fits a 3.3 m lane', () => {
        expect(cls.spec.halfExtents[0] * 2).toBeLessThan(3.3 - 1);
        expect(cls.body.width).toBeLessThan(3.3 - 1);
      });

      it('tops out at its stated speed (within 5 %) and stops from 100 km/h in a sane distance', async () => {
        const physics = await flatWorld();
        const car = new Vehicle(physics, cls.spec, 0, 1.2, 3000, 0);
        run(physics, car, 1, IDLE);
        run(physics, car, 70, { ...IDLE, throttle: 1 });
        const top = car.forwardSpeed() * 3.6;
        console.log(`${cls.id}: top ${top.toFixed(0)} km/h`);
        expect(Math.abs(top - cls.topSpeedKmh) / cls.topSpeedKmh).toBeLessThan(0.05);
        const fresh = new Vehicle(physics, cls.spec, 20, 1.2, 3000, 0);
        run(physics, fresh, 1, IDLE);
        for (let t = 0; t < 40 && fresh.forwardSpeed() < 100 / 3.6; t += 0.1) {
          run(physics, fresh, 0.1, { ...IDLE, throttle: 1 });
        }
        const z0 = fresh.body.translation().z;
        for (let t = 0; t < 15 && fresh.forwardSpeed() > 0.5; t += DT) run(physics, fresh, DT, { ...IDLE, brake: 1 });
        const dist = Math.abs(fresh.body.translation().z - z0);
        console.log(`${cls.id}: 100-0 in ${dist.toFixed(1)} m`);
        expect(dist).toBeGreaterThan(28);
        expect(dist).toBeLessThan(55);
      });

      it('stays upright through a 40 km/h slalom', async () => {
        const physics = await flatWorld();
        const car = new Vehicle(physics, cls.spec, 0, 1.2, 0, 0);
        run(physics, car, 1, IDLE);
        for (let t = 0; t < 20 && car.forwardSpeed() < 40 / 3.6; t += 0.1)
          run(physics, car, 0.1, { ...IDLE, throttle: 1 });
        let lowest = 1;
        for (let i = 0; i < 8; i++) {
          for (let k = 0; k < 60; k++) {
            const steer = i % 2 === 0 ? 1 : -1;
            run(physics, car, DT, { ...IDLE, throttle: car.forwardSpeed() < 40 / 3.6 ? 0.6 : 0, steer });
            lowest = Math.min(lowest, upY(car));
          }
        }
        expect(lowest).toBeGreaterThan(0.85);
      });
    });
  }
});
