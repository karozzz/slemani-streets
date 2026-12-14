import { describe, expect, it } from 'vitest';
import { MeshStandardMaterial } from 'three/webgpu';
import { STREET_DRESSING } from '../../src/content/streetDressing';
import { vehicleClass } from '../../src/content/vehicles';
import { LIGHT_PROP_GROUPS, Physics } from '../../src/engine/physics/Physics';
import { Vehicle } from '../../src/engine/physics/Vehicle';
import type { NoWeaponZone } from '../../src/game/combat/noWeaponZones';
import { DressingColliders } from '../../src/game/systems/DressingColliders';
import type { ColliderBox } from '../../src/game/world/dressingPlacement';
import { LightPropDebris } from '../../src/game/world/LightPropDebris';
import { LightPropInstances } from '../../src/game/world/LightPropInstances';
import { LIGHT_SIZE, type LightProp } from '../../src/game/world/streetClutter';

const knockCfg = STREET_DRESSING.clutter.knock;

/** A flat world, `bins` bins every 4 m straight ahead of a car rolling north (−Z) at `kmh`. */
async function scene(kmh: number, bins: number, avoid: readonly NoWeaponZone[] = []) {
  const physics = await Physics.create();
  physics.addTerrain(
    'flat',
    { n: 3, cell: 2000, heights: new Float32Array(9), ground: new Uint8Array(9) },
    -2000,
    -2000,
  );
  const car = new Vehicle(physics, vehicleClass('saray_sedan').spec, 0, 0.8, 0, 0);
  for (let i = 0; i < 60; i++) {
    car.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    physics.step(1 / 60);
  }
  car.body.setLinvel({ x: 0, y: 0, z: -kmh / 3.6 }, true);
  const props: LightProp[] = Array.from({ length: bins }, (_, i) => ({
    kind: 'bin',
    x: 0,
    y: 0,
    z: -10 - i * 4,
    yaw: 0,
    tint: [0.2, 0.4, 0.2],
  }));
  const [hA, hL, h] = LIGHT_SIZE.bin;
  const boxes: ColliderBox[] = props.map((p) => ({
    x: p.x,
    z: p.z,
    y0: -0.3,
    y1: h,
    dx: 1,
    dz: 0,
    halfLen: hA,
    halfWid: hL,
  }));
  const material = new MeshStandardMaterial();
  const lights = new LightPropInstances(material, 32);
  const colliders = new DressingColliders(physics, 250, 220, 330, 64, LIGHT_PROP_GROUPS);
  lights.add('0_-1', props);
  colliders.set('0_-1', boxes);
  colliders.prime(0, 0);
  const debris = new LightPropDebris(physics, lights, colliders, material, knockCfg, avoid);
  const standing = (): number => Array.from(lights.standing()).length;
  let peak = 0;
  const run = (seconds: number, throttle: number): void => {
    for (let i = 0; i < seconds * 60; i++) {
      const p = car.body.translation();
      const v = car.body.linvel();
      const [halfWidth, , halfLength] = car.spec.halfExtents;
      debris.knock({ x: p.x, y: p.y, z: p.z, vx: v.x, vz: v.z, halfWidth, halfLength });
      car.step(1 / 60, { throttle, brake: 0, steer: 0, handbrake: false });
      physics.step(1 / 60);
      debris.update(1 / 60);
      peak = Math.max(peak, debris.count);
    }
  };
  const kmhNow = (): number => Math.hypot(car.body.linvel().x, car.body.linvel().z) * 3.6;
  return { run, debris, standing, kmhNow, peak: () => peak, colliders };
}

describe('knock-over light props', () => {
  it('a car at 30 km/h knocks a bin over and keeps going', async () => {
    const s = await scene(30, 1);
    s.run(1.5, 0.3);
    expect(s.standing()).toBe(0);
    expect(s.debris.count).toBe(1);
    expect(s.kmhNow()).toBeGreaterThan(20);
  });

  it('a slow car just meets the bin', async () => {
    const s = await scene(8, 1);
    s.run(1.5, 0);
    expect(s.standing()).toBe(1);
    expect(s.peak()).toBe(0);
  });

  it('never knocks anything in a quiet zone', async () => {
    const s = await scene(30, 1, [{ x: 0, z: -10, r: 5 }]);
    s.run(1.5, 0.3);
    expect(s.standing()).toBe(1);
  });

  it('caps the tumbling props and lets them go after their lifetime', async () => {
    const s = await scene(60, 20);
    s.run(6, 0.8);
    expect(s.standing()).toBeLessThan(20 - knockCfg.maxDebris);
    expect(s.peak()).toBe(knockCfg.maxDebris);
    s.run(knockCfg.lifetime + 0.5, 0);
    expect(s.debris.count).toBe(0);
  });
});

describe('light prop pool', () => {
  it('reports the props a full pool drops and finds only nearby standing ones', () => {
    const lights = new LightPropInstances(new MeshStandardMaterial(), 2);
    const bin = (z: number): LightProp => ({ kind: 'bin', x: 0, y: 0, z, yaw: 0, tint: [1, 1, 1] });
    expect(lights.add('0_0', [bin(0), bin(10), bin(20)])).toEqual([2]);
    expect(lights.standingNear(0, 9, 2, []).map((s) => s.i)).toEqual([1]);
    lights.hide('0_0', 1);
    expect(lights.standingNear(0, 9, 2, [])).toEqual([]);
  });
});
