import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { ChaseCamera, type CameraRayCast } from '../../src/engine/render/ChaseCamera';

const NO_HIT: CameraRayCast = () => null;
const DT = 1 / 60;

/** Car faces −Z; it travels at `speed` m/s along the heading `travelDeg` (0 = straight ahead, + = to its left). */
function slideRun(travelDeg: number, speed: number, seconds = 2): { camera: PerspectiveCamera; car: Vector3 } {
  const camera = new PerspectiveCamera(62, 16 / 9, 0.1, 500);
  const chase = new ChaseCamera(camera);
  const car = new Vector3(0, 0.5, 0);
  const quat = new Quaternion();
  const a = (travelDeg * Math.PI) / 180;
  for (let i = 0; i < seconds * 60; i++) {
    car.x -= Math.sin(a) * speed * DT;
    car.z -= Math.cos(a) * speed * DT;
    chase.update(DT, car, quat, speed * Math.cos(a), NO_HIT);
  }
  return { camera, car };
}

/** View heading in degrees (0 = looking along −Z like the car's nose, + = turned to the left). */
function viewDeg(r: { camera: PerspectiveCamera; car: Vector3 }): number {
  const d = r.camera.getWorldDirection(new Vector3());
  return (Math.atan2(-d.x, -d.z) * 180) / Math.PI;
}

describe('ChaseCamera in a slide', () => {
  it('stays straight behind when the car tracks its nose', () => {
    expect(Math.abs(viewDeg(slideRun(0, 20)))).toBeLessThan(0.5);
  });

  it('turns part of the way toward the travel direction in a drift', () => {
    const deg = viewDeg(slideRun(25, 20));
    // Travel is to the car's left, so the view turns left — but only part of the way.
    expect(deg).toBeGreaterThan(6);
    expect(deg).toBeLessThan(20);
  });

  it('holds the view behind the nose in a spin and while crawling', () => {
    // Only the position lag of a car moving sideways turns the view a little here.
    expect(Math.abs(viewDeg(slideRun(110, 15)))).toBeLessThan(8);
    expect(Math.abs(viewDeg(slideRun(30, 3)))).toBeLessThan(3);
  });
});
