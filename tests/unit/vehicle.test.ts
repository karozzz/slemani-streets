import { describe, expect, it } from 'vitest';
import { Physics } from '../../src/engine/physics/Physics';
import { Vehicle, autoShift, torqueCurve } from '../../src/engine/physics/Vehicle';
import { vehicleClass } from '../../src/content/vehicles';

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

function run(
  physics: Physics,
  car: Vehicle,
  seconds: number,
  input: { throttle: number; brake: number; steer: number; handbrake: boolean },
): void {
  for (let i = 0; i < seconds * 60; i++) {
    car.step(1 / 60, input);
    physics.step(1 / 60);
  }
}

type Input = { throttle: number; brake: number; steer: number; handbrake: boolean };
const IDLE: Input = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function upY(car: Vehicle): number {
  const r = car.body.rotation();
  return 1 - 2 * (r.x * r.x + r.z * r.z);
}

function headingYaw(car: Vehicle): number {
  const r = car.body.rotation();
  return Math.atan2(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
}

/** Rolls a fresh car about its forward axis (roll) and then pitches it about its right axis. */
function tiltedCar(physics: Physics, spec: Vehicle['spec'], rollDeg: number, pitchDeg: number): Vehicle {
  const car = new Vehicle(physics, spec, 0, 2.8, 0, 0);
  const hr = (rollDeg * Math.PI) / 360;
  const hp = (pitchDeg * Math.PI) / 360;
  const qr = { x: 0, y: 0, z: Math.sin(hr), w: Math.cos(hr) };
  const qp = { x: Math.sin(hp), y: 0, z: 0, w: Math.cos(hp) };
  car.body.setRotation(
    {
      x: qp.w * qr.x + qp.x * qr.w + qp.y * qr.z - qp.z * qr.y,
      y: qp.w * qr.y - qp.x * qr.z + qp.y * qr.w + qp.z * qr.x,
      z: qp.w * qr.z + qp.x * qr.y - qp.y * qr.x + qp.z * qr.w,
      w: qp.w * qr.w - qp.x * qr.x - qp.y * qr.y - qp.z * qr.z,
    },
    true,
  );
  return car;
}

/** Settles a car, then gives it a forward speed (km/h) with the wheels already rolling. */
function cruising(physics: Physics, spec: Vehicle['spec'], kmh: number): Vehicle {
  const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
  run(physics, car, 1, IDLE);
  car.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true);
  run(physics, car, 0.2, { ...IDLE, throttle: 0.3 });
  car.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true);
  return car;
}

describe('vehicle helpers', () => {
  it('has a torque curve peaking mid-range', () => {
    expect(torqueCurve(4000, 850, 6400)).toBeGreaterThan(torqueCurve(900, 850, 6400));
    expect(torqueCurve(4000, 850, 6400)).toBeGreaterThan(torqueCurve(6400, 850, 6400));
  });
  it('shifts up near the redline and down at low rpm', () => {
    expect(autoShift(2, 6000, 6400, 5)).toBe(3);
    expect(autoShift(5, 6000, 6400, 5)).toBe(5);
    expect(autoShift(3, 1500, 6400, 5)).toBe(2);
    expect(autoShift(1, 1500, 6400, 5)).toBe(1);
  });
});

describe('Saray sedan handling (flat road)', () => {
  const spec = vehicleClass('saray_sedan').spec;

  it('settles on its suspension at a sane ride height', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 1.2, 0, 0);
    run(physics, car, 3, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    const y = car.body.translation().y;
    expect(car.state.grounded).toBe(true);
    expect(y).toBeGreaterThan(0.35);
    expect(y).toBeLessThan(0.75);
  });

  it('accelerates forward (−Z) to city speeds and tops out like a compact car', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    run(physics, car, 10, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const v10 = car.forwardSpeed() * 3.6;
    expect(car.body.translation().z).toBeLessThan(-50);
    expect(v10).toBeGreaterThan(75);
    expect(v10).toBeLessThan(140);
    run(physics, car, 30, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const vmax = car.forwardSpeed() * 3.6;
    expect(vmax).toBeGreaterThan(150);
    expect(vmax).toBeLessThan(230);
    console.log(`0-10 s: ${v10.toFixed(0)} km/h, top: ${vmax.toFixed(0)} km/h, gear ${car.state.gear}`);
  });

  it('brakes from 100 km/h in a plausible distance and reverses when held', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    for (let t = 0; t < 30 && car.forwardSpeed() < 100 / 3.6; t += 0.1) {
      run(physics, car, 0.1, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    }
    expect(car.forwardSpeed()).toBeGreaterThan(99 / 3.6);
    const z0 = car.body.translation().z;
    let t = 0;
    while (car.forwardSpeed() > 0.5 && t < 15) {
      run(physics, car, 1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false });
      t += 1 / 60;
    }
    const dist = Math.abs(car.body.translation().z - z0);
    console.log(`100-0 km/h: ${dist.toFixed(1)} m in ${t.toFixed(1)} s`);
    expect(dist).toBeGreaterThan(30);
    expect(dist).toBeLessThan(45);
    run(physics, car, 3, { throttle: 0, brake: 1, steer: 0, handbrake: false });
    expect(car.forwardSpeed()).toBeLessThan(-1);
    expect(car.state.gear).toBe(-1);
  });

  it('drops back to 1st gear at a standstill after a crash with the throttle held', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    const full = { ...IDLE, throttle: 1 };
    run(physics, car, 1, IDLE);
    run(physics, car, 10, full);
    expect(car.state.gear).toBeGreaterThanOrEqual(3);
    car.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(physics, car, 0.3, full);
    expect(Math.abs(car.forwardSpeed())).toBeLessThan(2);
    expect(car.state.gear).toBe(1);
  });

  it('starts forward driving in 1st gear after reversing', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, IDLE);
    run(physics, car, 8, { ...IDLE, throttle: 1 });
    expect(car.state.gear).toBeGreaterThanOrEqual(3);
    run(physics, car, 12, { ...IDLE, brake: 1 });
    expect(car.state.gear).toBe(-1);
    // Throttle brakes the reversing car to a stop, then cancels reverse.
    for (let i = 0; i < 300 && car.state.reversing; i++) run(physics, car, 1 / 60, { ...IDLE, throttle: 1 });
    run(physics, car, 1 / 30, { ...IDLE, throttle: 1 });
    expect(car.state.reversing).toBe(false);
    expect(car.forwardSpeed()).toBeLessThan(2);
    expect(car.state.gear).toBe(1);
  });

  it('turns right for positive steer and can circle without rolling over', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    run(physics, car, 3, { throttle: 0.6, brake: 0, steer: 0, handbrake: false });
    run(physics, car, 1.5, { throttle: 0.4, brake: 0, steer: 1, handbrake: false });
    const p = car.body.translation();
    expect(p.x).toBeGreaterThan(2);
    run(physics, car, 6, { throttle: 0.5, brake: 0, steer: 1, handbrake: false });
    const r = car.body.rotation();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    expect(upY).toBeGreaterThan(0.9);
  });

  it('stays put when parked (no creeping off in reverse) and stops a rolling car', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    const parked = { throttle: 0, brake: 0, steer: 0, handbrake: false, park: true };
    run(physics, car, 1, parked);
    const z0 = car.body.translation().z;
    run(physics, car, 5, parked);
    expect(car.state.gear).toBeGreaterThan(0);
    expect(Math.abs(car.body.translation().z - z0)).toBeLessThan(0.2);
    run(physics, car, 3, { throttle: 0.7, brake: 0, steer: 0, handbrake: false });
    expect(car.forwardSpeed()).toBeGreaterThan(5);
    run(physics, car, 4, parked);
    expect(Math.abs(car.forwardSpeed())).toBeLessThan(0.3);
  });

  it.each([
    ['on its side', 90, 0],
    ['on its roof', 170, 0],
    ['on its nose', 0, 90],
    ['on its tail', 0, -90],
    ['on its other side', -75, 0],
    ['upside down, flipped end over end', 0, 180],
    ['on its roof and nose', 150, 30],
  ])('rights itself when it starts %s and stays upright', async (name, roll, pitch) => {
    const physics = await flatWorld();
    const car = tiltedCar(physics, { ...spec, flipRecoverSeconds: 1000 }, roll, pitch);
    let first = -1;
    let lowestAfter = 1;
    for (let i = 0; i < 4 * 60; i++) {
      run(physics, car, 1 / 60, IDLE);
      const u = upY(car);
      if (first < 0 && u > 0.9) first = (i + 1) / 60;
      if (first >= 0) lowestAfter = Math.min(lowestAfter, u);
    }
    console.log(`recover ${name}: upright after ${first.toFixed(2)} s, lowest after ${lowestAfter.toFixed(2)}`);
    expect(first).toBeGreaterThan(0);
    expect(lowestAfter).toBeGreaterThan(0.85);
    expect(upY(car)).toBeGreaterThan(0.95);
  });

  it('puts a car stuck on its roof back on its wheels without launching it', async () => {
    const physics = await flatWorld();
    const car = tiltedCar(physics, { ...spec, flipRecoverSeconds: 0.5 }, 180, 0);
    for (let i = 0; i < 4 * 60; i++) {
      run(physics, car, 1 / 60, IDLE);
      expect(car.body.translation().y).toBeLessThan(4);
    }
    expect(upY(car)).toBeGreaterThan(0.95);
  });

  it('teleports a stuck car upright after the recovery delay', async () => {
    const physics = await flatWorld();
    const car = tiltedCar(physics, { ...spec, flipRecoverSeconds: 0.5 }, 90, 0);
    run(physics, car, 1, IDLE);
    expect(upY(car)).toBeGreaterThan(0.9);
  });

  it('brakes hard even when the throttle is held too', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 70);
    run(physics, car, 3, { throttle: 1, brake: 1, steer: 0, handbrake: false });
    console.log(`W+S from 70: ${(car.forwardSpeed() * 3.6).toFixed(1)} km/h`);
    expect(car.forwardSpeed() * 3.6).toBeLessThan(10);
  });

  it('brakes a reversing car when the throttle joins the reverse pedal', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, IDLE);
    run(physics, car, 8, { ...IDLE, brake: 1 });
    expect(car.forwardSpeed() * 3.6).toBeLessThan(-20);
    run(physics, car, 2, { ...IDLE, throttle: 1, brake: 1 });
    expect(Math.abs(car.forwardSpeed() * 3.6)).toBeLessThan(5);
  });

  it('caps reverse speed at a sane crawl', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, IDLE);
    run(physics, car, 15, { throttle: 0, brake: 1, steer: 0, handbrake: false });
    const kmh = -car.forwardSpeed() * 3.6;
    console.log(`reverse top: ${kmh.toFixed(1)} km/h`);
    expect(kmh).toBeGreaterThan(15);
    expect(kmh).toBeLessThan(35);
  });

  it('slows noticeably while coasting in gear', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 60);
    run(physics, car, 3, IDLE);
    console.log(`coast 3 s from 60: ${(car.forwardSpeed() * 3.6).toFixed(1)} km/h`);
    expect(car.forwardSpeed() * 3.6).toBeLessThan(52);
    expect(car.forwardSpeed() * 3.6).toBeGreaterThan(30);
  });

  it('still holds on a standstill after engine braking ends', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 8);
    run(physics, car, 20, IDLE);
    expect(Math.abs(car.forwardSpeed())).toBeLessThan(0.3);
  });

  it('performs a controlled handbrake turn at 70 km/h', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 70);
    let prev = headingYaw(car);
    let total = 0;
    for (let i = 0; i < 72; i++) {
      car.step(1 / 60, { throttle: 0.6, brake: 0, steer: 1, handbrake: true });
      physics.step(1 / 60);
      const h = headingYaw(car);
      total += Math.atan2(Math.sin(h - prev), Math.cos(h - prev));
      prev = h;
    }
    const deg = Math.abs((total * 180) / Math.PI);
    const kmh = Math.hypot(car.body.linvel().x, car.body.linvel().z) * 3.6;
    console.log(
      `handbrake turn: ${deg.toFixed(0)} deg, forward ${(car.forwardSpeed() * 3.6).toFixed(1)} km/h, speed ${kmh.toFixed(1)}`,
    );
    expect(deg).toBeGreaterThan(60);
    expect(deg).toBeLessThan(130);
    expect(car.forwardSpeed() * 3.6).toBeGreaterThan(10);
  });

  it('corners at a believable lateral grip', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 60);
    run(physics, car, 0.5, { throttle: 0.2, brake: 0, steer: 1, handbrake: false });
    let peak = 0;
    let prev = car.body.linvel();
    for (let i = 0; i < 90; i++) {
      car.step(1 / 60, { throttle: 0.2, brake: 0, steer: 1, handbrake: false });
      physics.step(1 / 60);
      const v = car.body.linvel();
      const a = Math.hypot(v.x - prev.x, v.z - prev.z) * 60;
      peak = Math.max(peak, a / 9.81);
      prev = v;
    }
    console.log(`peak accel in full-steer corner: ${peak.toFixed(2)} g`);
    expect(peak).toBeLessThan(1.8);
  });

  it('turns in at 50 km/h on full lock without scrubbing off speed', async () => {
    // The linear fade left 0.48 rad of lock at 50 km/h: the fronts plowed, bleeding the car to 37 km/h.
    const physics = await flatWorld();
    const car = cruising(physics, spec, 50);
    const hold = (): Input => {
      const v = car.body.linvel();
      return { throttle: Math.hypot(v.x, v.z) < 50 / 3.6 ? 0.5 : 0, brake: 0, steer: 1, handbrake: false };
    };
    for (let i = 0; i < 60; i++) {
      car.step(1 / 60, hold());
      physics.step(1 / 60);
    }
    const y0 = headingYaw(car);
    let speed = 0;
    for (let i = 0; i < 120; i++) {
      car.step(1 / 60, hold());
      physics.step(1 / 60);
      const v = car.body.linvel();
      speed += Math.hypot(v.x, v.z) / 120;
    }
    const yawRate = Math.abs(Math.atan2(Math.sin(headingYaw(car) - y0), Math.cos(headingYaw(car) - y0))) / 2;
    expect(speed * 3.6).toBeGreaterThan(46);
    expect(speed / yawRate).toBeLessThan(16);
    expect(upY(car)).toBeGreaterThan(0.9);
  });

  it('winds steering on at the steer rate and lets it return to centre faster', async () => {
    const physics = await flatWorld();
    const car = cruising(physics, spec, 30);
    const framesTo = (input: Input, done: (angle: number) => boolean): number => {
      for (let i = 1; i <= 120; i++) {
        car.step(1 / 60, input);
        physics.step(1 / 60);
        if (done(Math.abs(car.controller.wheelSteering(0) ?? 0))) return i;
      }
      return Infinity;
    };
    const lock = framesTo({ ...IDLE, steer: 1 }, (a) => a > 0.3);
    const back = framesTo(IDLE, (a) => a < 0.02);
    expect(lock).toBeLessThan(Infinity);
    expect(back).toBeLessThan(lock);
  });

  it('dips the effective throttle for a moment at each upshift (the engine note follows it)', async () => {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    run(physics, car, 1, IDLE);
    let shifts = 0;
    let dippedAtShift = 0;
    let gear = car.state.gear;
    for (let i = 0; i < 8 * 60; i++) {
      car.step(1 / 60, { ...IDLE, throttle: 1 });
      physics.step(1 / 60);
      if (car.state.gear > gear) {
        shifts++;
        if (car.state.throttle < 0.5) dippedAtShift++;
      }
      gear = car.state.gear;
    }
    expect(shifts).toBeGreaterThan(1);
    expect(dippedAtShift).toBe(shifts);
  });
});
