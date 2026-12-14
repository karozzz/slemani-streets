import { describe, expect, it } from 'vitest';
import { Scene, type Material, type Mesh } from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import type { VehicleInput } from '../../src/engine/physics/Vehicle';
import { vehicleClass } from '../../src/content/vehicles';
import { PlayerCar } from '../../src/game/PlayerCar';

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

const DT = 1 / 60;

function drive(physics: Physics, car: PlayerCar, seconds: number, input: VehicleInput, braking = false): void {
  for (let i = 0; i < seconds * 60; i++) {
    car.step(DT, input);
    physics.step(DT);
    car.afterPhysics();
    car.render(1, braking, DT);
  }
}

function lamp(car: PlayerCar, name: string): Material {
  return (car.visual.body.getObjectByName(name) as Mesh).material as Material;
}

describe('PlayerCar lights', () => {
  it('blinks the indicator on the side the car turns to', async () => {
    const physics = await flatWorld();
    const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, 0, 0);
    const off = lamp(car, 'indicatorLeft');
    drive(physics, car, 1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    // Positive steer turns right (+X); the first blink starts once the hold time has passed.
    drive(physics, car, 0.3, { throttle: 0.2, brake: 0, steer: 1, handbrake: false });
    expect(car.vehicle.body.translation().x).toBeGreaterThanOrEqual(0);
    expect(lamp(car, 'indicatorRight')).not.toBe(off);
    expect(lamp(car, 'indicatorLeft')).toBe(off);
    drive(physics, car, 0.3, { throttle: 0.2, brake: 0, steer: -1, handbrake: false });
    expect(lamp(car, 'indicatorLeft')).not.toBe(off);
    expect(lamp(car, 'indicatorRight')).toBe(off);
  });

  it('shows reverse lamps in reverse and turns every lamp off once parked', async () => {
    const physics = await flatWorld();
    const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, 0, 0);
    const reverseOff = lamp(car, 'reverseLights');
    const brakeOff = lamp(car, 'brakeLights');
    drive(physics, car, 1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    drive(physics, car, 1, { throttle: 0, brake: 1, steer: 0, handbrake: false });
    expect(car.vehicle.state.reversing).toBe(true);
    expect(lamp(car, 'reverseLights')).not.toBe(reverseOff);
    drive(physics, car, 0.2, { throttle: 0, brake: 0, steer: 0, handbrake: false, park: true }, true);
    expect(car.vehicle.state.reversing).toBe(false);
    expect(lamp(car, 'reverseLights')).toBe(reverseOff);
    expect(lamp(car, 'brakeLights')).toBe(brakeOff);
  });

  it('switches the headlights on and off when the game asks', async () => {
    const physics = await flatWorld();
    const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, 0, 0);
    drive(physics, car, 0.1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    const day = lamp(car, 'headLights');
    car.headlights = true;
    drive(physics, car, 0.1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    expect(lamp(car, 'headLights')).not.toBe(day);
    car.headlights = false;
    drive(physics, car, 0.1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    expect(lamp(car, 'headLights')).toBe(day);
  });
});
