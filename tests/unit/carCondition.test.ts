import { describe, expect, it } from 'vitest';
import { Scene } from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import type { VehicleInput } from '../../src/engine/physics/Vehicle';
import { VEHICLE_DAMAGE } from '../../src/content/vehicleDamage';
import { vehicleClass } from '../../src/content/vehicles';
import { PlayerCar } from '../../src/game/PlayerCar';
import {
  CrashMeter,
  conditionStage,
  crashLoss,
  driverHealthAfter,
  drivePenalty,
  patched,
  takenCondition,
  type DrivePenalty,
} from '../../src/game/vehicles/carCondition';

const SEDAN_KG = 1250;
const DT = 1 / 60;

describe('car condition (G09)', () => {
  it('costs nothing under the threshold and grows with the square of the speed lost', () => {
    expect(crashLoss(VEHICLE_DAMAGE.thresholdKmh, SEDAN_KG)).toBe(0);
    expect(crashLoss(5, SEDAN_KG)).toBe(0);
    expect(crashLoss(30, SEDAN_KG)).toBeCloseTo(7, 0);
    expect(crashLoss(60, SEDAN_KG)).toBeGreaterThan(45);
    expect(crashLoss(60, SEDAN_KG)).toBeLessThan(60);
    expect(crashLoss(90, SEDAN_KG)).toBeGreaterThanOrEqual(100);
    let last = 0;
    for (let v = 0; v <= 120; v += 5) {
      const l = crashLoss(v, SEDAN_KG);
      expect(l).toBeGreaterThanOrEqual(last);
      last = l;
    }
    expect(crashLoss(60, 2400)).toBeLessThan(crashLoss(60, SEDAN_KG));
  });

  it('charges a crash spread over several steps like one', () => {
    const one = new CrashMeter();
    const split = new CrashMeter();
    const whole = one.step(DT, 50, SEDAN_KG);
    const parts = split.step(DT, 30, SEDAN_KG) + split.step(DT, 20, SEDAN_KG);
    expect(parts).toBeCloseTo(whole, 6);
    // After a quiet gap the next hit is a new crash.
    for (let i = 0; i < 30; i++) split.step(DT, 0, SEDAN_KG);
    expect(split.step(DT, 20, SEDAN_KG)).toBeCloseTo(crashLoss(20, SEDAN_KG), 6);
  });

  it('has stages at 60 / 30 / 10 / 0 with their power, speed cap and a dead engine', () => {
    expect([100, 60, 59.9, 30, 29.9, 10, 9.9, 0.1, 0].map((c) => conditionStage(c))).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3, 4,
    ]);
    const out: DrivePenalty = { power: 0, speedCap: undefined, engineOff: false };
    expect(drivePenalty(80, 183, out)).toEqual({ power: 1, speedCap: undefined, engineOff: false });
    expect(drivePenalty(50, 183, out).speedCap).toBeCloseTo((0.9 * 183) / 3.6, 6);
    expect(drivePenalty(20, 183, out).power).toBeCloseTo(0.67, 6);
    expect(drivePenalty(5, 183, out).speedCap).toBeCloseTo(25 / 3.6, 6);
    expect(drivePenalty(0, 183, out)).toEqual({ power: 0, speedCap: undefined, engineOff: true });
  });

  it('patches up to 35 only, starts taken cars at 70–100 and never hurts the driver below 5', () => {
    expect(patched(4)).toBe(35);
    expect(patched(50)).toBe(50);
    expect(takenCondition(0)).toBe(70);
    expect(takenCondition(0.999)).toBeLessThanOrEqual(100);
    expect(driverHealthAfter(80, 10)).toBe(80);
    expect(driverHealthAfter(80, 70)).toBe(60);
    expect(driverHealthAfter(8, 100)).toBe(5);
    expect(driverHealthAfter(3, 100)).toBe(3);
  });
});

async function walledWorld(): Promise<Physics> {
  const physics = await Physics.create();
  const n = 3;
  physics.addTerrain(
    'flat',
    { n, cell: 2000, heights: new Float32Array(n * n), ground: new Uint8Array(n * n) },
    -2000,
    -2000,
  );
  const R = physics.rapier;
  // A concrete wall across the road 60 m ahead (−Z).
  const wall = physics.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, 1.5, -60));
  physics.world.createCollider(R.ColliderDesc.cuboid(20, 1.5, 0.5), wall);
  return physics;
}

function drive(physics: Physics, car: PlayerCar, seconds: number, input: VehicleInput): void {
  for (let i = 0; i < seconds * 60; i++) {
    car.step(DT, input);
    physics.step(DT);
    car.afterPhysics();
  }
}

const IDLE: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

describe('PlayerCar damage in the physics', () => {
  it('loses 30–60 hitting a wall at 60 km/h, stops pulling at 0 and takes one patch', async () => {
    const physics = await walledWorld();
    // 12 m short of the wall, so the run-up does not speed the car up.
    const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, -45, 0);
    drive(physics, car, 1, IDLE);
    car.vehicle.body.setLinvel({ x: 0, y: 0, z: -60 / 3.6 }, true);
    // Setting the speed by hand reads as a crash: start the run as new once it rolls.
    drive(physics, car, 0.3, { ...IDLE, throttle: 0.3 });
    car.repair();
    car.takeCrashLoss();
    expect(car.speed * 3.6).toBeGreaterThan(56);
    expect(car.speed * 3.6).toBeLessThan(64);
    drive(physics, car, 3, { ...IDLE, throttle: 0.3 });
    const lost = 100 - car.condition;
    console.log(`wall at 60 km/h: −${lost.toFixed(1)}`);
    expect(lost).toBeGreaterThanOrEqual(30);
    expect(lost).toBeLessThanOrEqual(60);
    expect(car.takeCrashLoss()).toBeCloseTo(lost, 6);
    expect(car.takeCrashLoss()).toBe(0);

    // A dead engine: full throttle does not move the car.
    expect(car.restoreCondition(0)).toBe(true);
    car.place(0, 0.8, 0, 0);
    drive(physics, car, 1, IDLE);
    drive(physics, car, 3, { ...IDLE, throttle: 1 });
    expect(car.speed).toBeLessThan(0.5);

    expect(car.canPatch).toBe(true);
    expect(car.patch()).toBe(true);
    expect(car.condition).toBe(35);
    car.restoreCondition(10, car.patchSpent);
    expect(car.patch()).toBe(false);
    car.repair();
    expect(car.condition).toBe(100);
    expect(car.restoreCondition(Number.NaN)).toBe(false);
    expect(car.restoreCondition('90')).toBe(false);
    expect(car.condition).toBe(100);
  });

  it('caps a limping car at 25 km/h', async () => {
    const physics = await walledWorld();
    const car = new PlayerCar(physics, vehicleClass('saray_sedan'), 0, new Scene(), 0, 0.8, 200, 0);
    car.restoreCondition(5);
    drive(physics, car, 1, IDLE);
    drive(physics, car, 12, { ...IDLE, throttle: 1 });
    expect(car.speed * 3.6).toBeLessThan(27);
    expect(car.speed * 3.6).toBeGreaterThan(15);
  });
});
