import { describe, expect, it } from 'vitest';
import { Scene } from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import type { VehicleInput } from '../../src/engine/physics/Vehicle';
import { vehicleClass } from '../../src/content/vehicles';
import { VEHICLE_FX } from '../../src/content/vehicleFx';
import { PlayerCar } from '../../src/game/PlayerCar';

const DT = 1 / 60;
const DEG = Math.PI / 180;

async function flatCar(): Promise<{ physics: Physics; car: PlayerCar }> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 2000, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
    -2000,
    -2000,
  );
  const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, 0, 0);
  return { physics, car };
}

/** Steps physics at 60 Hz and renders once per `renderDt` (a slow frame covers several steps). */
function drive(physics: Physics, car: PlayerCar, seconds: number, input: VehicleInput, renderDt = DT): void {
  const perFrame = Math.max(1, Math.round(renderDt / DT));
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    car.step(DT, input);
    physics.step(DT);
    car.afterPhysics();
    if (i % perFrame === perFrame - 1) car.render(1, false, renderDt);
  }
}

const COAST: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

describe('PlayerCar body lean', () => {
  it('rolls outward in a right turn (right side up), left in a left turn, and dives under braking', async () => {
    const { physics, car } = await flatCar();
    drive(physics, car, 1, COAST);
    car.vehicle.body.setLinvel({ x: 0, y: 0, z: -14 }, true);
    drive(physics, car, 1, { ...COAST, throttle: 0.3, steer: 0.4 });
    expect(car.vehicle.state.latG).toBeGreaterThan(0.3);
    expect(car.visual.body.rotation.z).toBeGreaterThan(0.5 * DEG);
    drive(physics, car, 2, { ...COAST, throttle: 0.3, steer: -0.4 });
    expect(car.visual.body.rotation.z).toBeLessThan(-0.5 * DEG);
    drive(physics, car, 1.5, { ...COAST, throttle: 0.3 });
    drive(physics, car, 0.4, { ...COAST, brake: 1 });
    expect(car.vehicle.state.longG).toBeLessThan(-0.5);
    expect(car.visual.body.rotation.x).toBeLessThan(-0.5 * DEG);
  });

  it('stays bounded and settles at 10 fps', async () => {
    const { physics, car } = await flatCar();
    drive(physics, car, 1, COAST);
    car.vehicle.body.setLinvel({ x: 0, y: 0, z: -14 }, true);
    let worst = 0;
    for (let k = 0; k < 6; k++) {
      drive(physics, car, 0.5, { ...COAST, throttle: 0.3, steer: k % 2 === 0 ? 1 : -1 }, 0.1);
      worst = Math.max(worst, Math.abs(car.visual.body.rotation.z));
    }
    // A little overshoot past the target is the spring; growth would be instability.
    expect(worst).toBeLessThan(VEHICLE_FX.body.maxRollDeg * 1.5 * DEG);
    drive(physics, car, 3, { ...COAST, brake: 1 }, 0.1);
    drive(physics, car, 1, COAST, 0.1);
    expect(Math.abs(car.visual.body.rotation.z)).toBeLessThan(0.2 * DEG);
  });

  it('snaps upright on a teleport', async () => {
    const { physics, car } = await flatCar();
    drive(physics, car, 1, COAST);
    car.vehicle.body.setLinvel({ x: 0, y: 0, z: -14 }, true);
    drive(physics, car, 1, { ...COAST, throttle: 0.3, steer: 0.5 });
    expect(Math.abs(car.visual.body.rotation.z)).toBeGreaterThan(0.5 * DEG);
    car.place(100, 0.8, 100, 0);
    car.render(1, false, DT);
    expect(Math.abs(car.visual.body.rotation.z)).toBeLessThan(1e-6);
    expect(Math.abs(car.visual.body.rotation.x)).toBeLessThan(1e-6);
  });
});
