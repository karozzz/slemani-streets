import { describe, expect, it } from 'vitest';
import { Physics } from '../../src/engine/physics/Physics';
import { SKID_TUNING, Vehicle, wheelSkid, type SkidInputs } from '../../src/engine/physics/Vehicle';
import { vehicleClass } from '../../src/content/vehicles';
import { VEHICLE_FX } from '../../src/content/vehicleFx';

const CALM: SkidInputs = {
  speed: 15,
  latG: 0.2,
  slipDeg: 1,
  brake: 0,
  drive: 0.3,
  firstGear: false,
  handbrake: false,
};

describe('wheel skid model', () => {
  it('is silent in normal driving', () => {
    for (const rear of [false, true]) expect(wheelSkid(CALM, rear, !rear)).toBe(0);
  });

  it('scrubs at the cornering limit, more at the front of a front-heavy car', () => {
    const k = { ...CALM, latG: 1.2 };
    expect(wheelSkid(k, false, true)).toBeGreaterThan(VEHICLE_FX.skid.markThreshold);
    // Grip-limited cornering scrubs and squeals but does not smoke; only a real slide does.
    expect(wheelSkid({ ...k, latG: 2 }, false, true)).toBeLessThan(VEHICLE_FX.smoke.threshold);
    expect(wheelSkid({ ...k, slipDeg: 25 }, false, true)).toBeGreaterThan(VEHICLE_FX.smoke.threshold);
    expect(wheelSkid(k, true, false)).toBeLessThan(wheelSkid(k, false, true));
    expect(wheelSkid({ ...CALM, latG: -1.2 }, false, true)).toBe(wheelSkid(k, false, true));
  });

  it('slides only above the slide speed (tight parking turns are geometry, not sliding)', () => {
    expect(wheelSkid({ ...CALM, slipDeg: 20 }, true, false)).toBe(1);
    expect(wheelSkid({ ...CALM, speed: SKID_TUNING.slideMinSpeed - 1, slipDeg: 20, latG: 0 }, true, false)).toBe(0);
  });

  it('locks every wheel under a hard stop, never under a gentle one', () => {
    const locked = wheelSkid({ ...CALM, brake: 1, drive: 0 }, true, false);
    // Marks and squeal, but no smoke on an ordinary hard stop.
    expect(locked).toBeGreaterThan(VEHICLE_FX.skid.markThreshold);
    expect(locked).toBeLessThan(VEHICLE_FX.smoke.threshold);
    expect(wheelSkid({ ...CALM, brake: 0.5, drive: 0 }, false, true)).toBe(0);
    expect(wheelSkid({ ...CALM, brake: 1, speed: 2 }, false, true)).toBe(0);
  });

  it('spins only the driven wheels on a full-throttle launch', () => {
    const launch = { ...CALM, speed: 0.5, drive: 1, firstGear: true };
    expect(wheelSkid(launch, false, true)).toBeGreaterThan(0.5);
    expect(wheelSkid(launch, true, false)).toBe(0);
    expect(wheelSkid({ ...launch, firstGear: false }, false, true)).toBe(0);
  });

  it('skids the rear wheels only on the handbrake', () => {
    const hb = { ...CALM, handbrake: true };
    expect(wheelSkid(hb, true, false)).toBe(SKID_TUNING.handbrakeSkid);
    expect(wheelSkid(hb, false, true)).toBe(0);
  });
});

describe('vehicle skid telemetry', () => {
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
  const spec = vehicleClass('saray_sedan').spec;

  async function cruising(kmh: number): Promise<{ physics: Physics; car: Vehicle }> {
    const physics = await flatWorld();
    const car = new Vehicle(physics, spec, 0, 0.8, 0, 0);
    for (let i = 0; i < 60; i++) {
      car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
      physics.step(1 / 60);
    }
    car.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true);
    return { physics, car };
  }

  it('reports right-turn lateral g as positive and braking as negative longitudinal g', async () => {
    const { physics, car } = await cruising(50);
    for (let i = 0; i < 60; i++) {
      car.step(1 / 60, { throttle: 0.3, brake: 0, steer: 0.5, handbrake: false });
      physics.step(1 / 60);
    }
    expect(car.state.latG).toBeGreaterThan(0.3);
    for (let i = 0; i < 30; i++) {
      car.step(1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false });
      physics.step(1 / 60);
    }
    expect(car.state.longG).toBeLessThan(-0.5);
    expect(car.wheelSkid(0)).toBeGreaterThan(0.5);
    expect(car.state.slip).toBeGreaterThan(0.5);
  });

  it('keeps every wheel clean while cruising, and clears after a teleport', async () => {
    const { physics, car } = await cruising(50);
    let worst = 0;
    for (let i = 0; i < 90; i++) {
      car.step(1 / 60, { throttle: 0.3, brake: 0, steer: 0, handbrake: false });
      physics.step(1 / 60);
      for (let w = 0; w < 4; w++) worst = Math.max(worst, car.wheelSkid(w));
    }
    expect(worst).toBe(0);
    car.place(0, 1, 0, 0);
    expect(car.wheelSkid(2)).toBe(0);
  });

  it('skids while sliding sideways, before the filtered lateral g catches up', async () => {
    const { physics, car } = await cruising(0);
    car.body.setLinvel({ x: 12, y: 0, z: 0 }, true);
    car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    physics.step(1 / 60);
    car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    expect(Math.abs(car.state.latG)).toBeLessThan(SKID_TUNING.latStartG);
    expect(car.state.slip).toBeGreaterThan(0.9);
  });
});
