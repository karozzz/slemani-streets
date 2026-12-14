import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { OrbitCamera } from '../../src/engine/render/OrbitCamera';
import { ORBIT_TUNING } from '../../src/content/camera';

const DEG = Math.PI / 180;
const tuning = ORBIT_TUNING;
const noWalls = (): number | null => null;

function rig(): { orbit: OrbitCamera; feet: Vector3; dir: Vector3 } {
  const orbit = new OrbitCamera(new PerspectiveCamera(), tuning);
  return { orbit, feet: new Vector3(0, 0, 0), dir: new Vector3() };
}

describe('OrbitCamera recoil', () => {
  it('a rifle magazine at 10 Hz recovers within 0.5 degrees and never changes the stored pitch', () => {
    const { orbit, feet, dir } = rig();
    const startPitch = orbit.pitch;
    const startView = Math.asin(orbit.direction(dir).y);
    let peak = 0;
    for (let shot = 0; shot < 30; shot++) {
      orbit.addRecoil(1.1 * DEG);
      peak = Math.max(peak, orbit.recoil);
      for (let i = 0; i < 6; i++) orbit.update(1 / 60, feet, false, noWalls);
    }
    expect(peak).toBeGreaterThan(1.1 * DEG);
    expect(orbit.pitch).toBe(startPitch);
    for (let i = 0; i < 60; i++) orbit.update(1 / 60, feet, false, noWalls);
    const endView = Math.asin(orbit.direction(dir).y);
    expect(Math.abs(endView - startView)).toBeLessThan(0.5 * DEG);
    expect(orbit.pitch).toBe(startPitch);
  });

  it('lifts the view direction while the kick lasts', () => {
    const { orbit, dir } = rig();
    const before = orbit.direction(dir).y;
    orbit.addRecoil(5 * DEG);
    expect(orbit.direction(dir).y).toBeGreaterThan(before);
  });

  it('caps the kick and clears it on reset', () => {
    const { orbit } = rig();
    for (let i = 0; i < 100; i++) orbit.addRecoil(2 * DEG);
    expect(orbit.recoil).toBeCloseTo(tuning.recoilMax, 9);
    orbit.reset(0);
    expect(orbit.recoil).toBe(0);
  });

  it('look() still moves the stored pitch and clamps it', () => {
    const { orbit } = rig();
    orbit.look(0, 5);
    expect(orbit.pitch).toBeLessThanOrEqual(0.75);
    orbit.look(0, -10);
    expect(orbit.pitch).toBeGreaterThanOrEqual(-1.2);
  });
});

/** A wall across the view behind the character: the plane z = `z` (camera looks along −Z at yaw 0). */
function wallAt(z: number, onlyX?: (x: number) => boolean) {
  return (from: Vector3, dir: Vector3, max: number): number | null => {
    if (dir.z <= 1e-6) return null;
    const d = (z - from.z) / dir.z;
    if (d < 0 || d > max) return null;
    if (onlyX && !onlyX(from.x + dir.x * d)) return null;
    return d;
  };
}

describe('OrbitCamera wall avoidance', () => {
  it('is never past the hard limit, glides into the wall margin, then eases back out instead of popping', () => {
    const { orbit, feet } = rig();
    orbit.pitch = 0;
    for (let i = 0; i < 30; i++) orbit.update(1 / 60, feet, false, noWalls);
    expect(orbit.currentDistance).toBeCloseTo(ORBIT_TUNING.free.distance, 3);
    orbit.update(1 / 60, feet, false, wallAt(1.5));
    expect(orbit.currentDistance).toBeCloseTo(1.5 - ORBIT_TUNING.nearMargin, 6);
    for (let i = 0; i < 20; i++) orbit.update(1 / 60, feet, false, wallAt(1.5));
    expect(orbit.currentDistance).toBeCloseTo(1.5 - ORBIT_TUNING.wallMargin, 2);
    orbit.update(1 / 60, feet, false, noWalls);
    expect(orbit.currentDistance).toBeLessThan(1.5);
    for (let i = 0; i < 120; i++) orbit.update(1 / 60, feet, false, noWalls);
    expect(orbit.currentDistance).toBeGreaterThan(ORBIT_TUNING.free.distance - 0.05);
  });

  it('a wall that only the side probes touch still keeps the near plane out', () => {
    const { orbit, feet } = rig();
    orbit.pitch = 0;
    // The free shoulder offset puts the centre ray at x = shoulder; this wall only exists 0.1 m left of it.
    const edge = ORBIT_TUNING.free.shoulder - 0.1;
    orbit.update(
      1 / 60,
      feet,
      false,
      wallAt(2, (x) => x < edge),
    );
    expect(orbit.currentDistance).toBeLessThan(2);
  });

  it('a wall right behind the shoulder keeps the camera in front of it and hides the body', () => {
    const { orbit, feet } = rig();
    orbit.pitch = 0;
    orbit.update(1 / 60, feet, false, noWalls);
    expect(orbit.playerHidden).toBe(false);
    for (let i = 0; i < 30; i++) orbit.update(1 / 60, feet, false, wallAt(0.25));
    expect(orbit.currentDistance).toBeLessThanOrEqual(0.25 - ORBIT_TUNING.nearMargin + 1e-6);
    expect(orbit.playerHidden).toBe(true);
    for (let i = 0; i < 240; i++) orbit.update(1 / 60, feet, false, noWalls);
    expect(orbit.playerHidden).toBe(false);
  });

  it('a probe flickering on and off a wall (a landmark face) does not saw the camera in and out', () => {
    const { orbit, feet } = rig();
    orbit.pitch = 0;
    for (let i = 0; i < 30; i++) orbit.update(1 / 60, feet, false, noWalls);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 120; i++) {
      orbit.update(1 / 60, feet, false, i % 2 === 0 ? wallAt(2) : noWalls);
      if (i < 60) continue;
      lo = Math.min(lo, orbit.currentDistance);
      hi = Math.max(hi, orbit.currentDistance);
    }
    expect(hi - lo).toBeLessThan(0.01);
  });

  it('blendIn glides from the chase pose to the orbit pose and lands exactly on it', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    const feet = new Vector3();
    orbit.update(1 / 60, feet, false, noWalls);
    const goal = camera.position.clone();
    camera.position.set(0, 3, 7);
    orbit.blendIn(0);
    orbit.update(1 / 60, feet, false, noWalls);
    const first = camera.position.distanceTo(goal);
    expect(first).toBeGreaterThan(goal.distanceTo(new Vector3(0, 3, 7)) * 0.9);
    for (let i = 0; i < Math.ceil(ORBIT_TUNING.blendInTime * 60); i++) orbit.update(1 / 60, feet, false, noWalls);
    expect(camera.position.distanceTo(goal)).toBeLessThan(1e-6);
  });

  it('blendIn stays out of a wall between the chase pose and the head', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    const feet = new Vector3();
    const wallX = (from: Vector3, dir: Vector3, max: number): number | null => {
      if (dir.x <= 1e-6) return null;
      const d = (1.5 - from.x) / dir.x;
      return d >= 0 && d <= max ? d : null;
    };
    orbit.update(1 / 60, feet, false, wallX);
    camera.position.set(5, 2, -3);
    orbit.blendIn(0);
    for (let i = 0; i < 10; i++) {
      orbit.update(1 / 60, feet, false, wallX);
      expect(camera.position.x).toBeLessThan(1.5);
    }
  });
});

describe('OrbitCamera speed feel', () => {
  it('widens the view while sprinting, not while running, and ignores teleports', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    const feet = new Vector3();
    for (let i = 0; i < 120; i++) {
      feet.x += 4.2 / 60;
      orbit.update(1 / 60, feet, false, noWalls);
    }
    expect(camera.fov).toBeCloseTo(ORBIT_TUNING.free.fov, 1);
    for (let i = 0; i < 180; i++) {
      feet.x += 6.8 / 60;
      orbit.update(1 / 60, feet, false, noWalls);
    }
    expect(camera.fov).toBeGreaterThan(ORBIT_TUNING.free.fov + ORBIT_TUNING.sprintFov * 0.9);
    const settled = camera.fov;
    feet.x += 500;
    orbit.update(1 / 60, feet, false, noWalls);
    expect(camera.fov).toBeLessThanOrEqual(settled + 0.01);
  });

  it('follows the character the same way at 30 and 144 fps', () => {
    const end = (fps: number): Vector3 => {
      const camera = new PerspectiveCamera();
      const orbit = new OrbitCamera(camera, tuning);
      const feet = new Vector3();
      orbit.update(1 / fps, feet, false, noWalls);
      feet.set(0, 0.3, 0);
      for (let i = 0; i < fps / 10; i++) orbit.update(1 / fps, feet, false, noWalls);
      return camera.position.clone();
    };
    expect(end(30).distanceTo(end(144))).toBeLessThan(0.01);
  });
});

describe('OrbitCamera crouch', () => {
  it('first person: the eye sinks smoothly on crouch instead of popping, and snaps after a reset', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    const feet = new Vector3();
    orbit.update(1 / 60, feet, false, noWalls, true, false, false);
    const standing = camera.position.y;
    orbit.update(1 / 60, feet, false, noWalls, true, false, true);
    expect(standing - camera.position.y).toBeGreaterThan(0);
    expect(standing - camera.position.y).toBeLessThan(tuning.crouchDrop * 0.3);
    for (let i = 0; i < 60; i++) orbit.update(1 / 60, feet, false, noWalls, true, false, true);
    expect(standing - camera.position.y).toBeCloseTo(tuning.crouchDrop, 2);
    orbit.reset(0);
    orbit.update(1 / 60, feet, false, noWalls, true, false, false);
    expect(camera.position.y).toBeCloseTo(standing, 6);
  });

  it('never produces NaN with a zero frame time', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    const feet = new Vector3(3, 1, 2);
    for (const fp of [false, true]) {
      orbit.reset(0.5);
      orbit.update(0, feet, true, noWalls, fp, false, true);
      orbit.update(0, feet, false, () => 0, fp, true, false);
      expect(Number.isFinite(camera.position.x + camera.position.y + camera.position.z + camera.fov)).toBe(true);
    }
  });
});

/** Horizontal slab tops/bottoms: rays going down hit `floorY`, rays going up hit `ceilingY` (either may be absent). */
function slabs(floorY: number | null, ceilingY: number | null) {
  return (from: Vector3, dir: Vector3, max: number): number | null => {
    if (dir.y < -0.99 && floorY !== null && from.y > floorY) return from.y - floorY <= max ? from.y - floorY : null;
    if (dir.y > 0.99 && ceilingY !== null && from.y < ceilingY)
      return ceilingY - from.y <= max ? ceilingY - from.y : null;
    return null;
  };
}

describe('OrbitCamera lift over close obstacles', () => {
  const settle = (orbit: OrbitCamera, feet: Vector3, cast: ReturnType<typeof slabs>, aiming = true): void => {
    for (let i = 0; i < 120; i++) orbit.update(1 / 60, feet, aiming, cast);
  };

  it('rises over a car roof just under the aim camera', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    orbit.pitch = 0;
    const feet = new Vector3();
    settle(orbit, feet, slabs(null, null));
    const plain = camera.position.y;
    // A roof 0.15 m under the camera.
    settle(orbit, feet, slabs(plain - 0.15, null));
    expect(camera.position.y - plain).toBeCloseTo(ORBIT_TUNING.liftClearance - 0.15, 2);
  });

  it('never lifts for the ground itself, and settles back when the obstacle is gone', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    orbit.pitch = 0.7;
    const feet = new Vector3();
    // Looking up: the camera dips low over the ground at the feet.
    settle(orbit, feet, slabs(0, null), false);
    const low = camera.position.y;
    settle(orbit, feet, slabs(null, null), false);
    expect(camera.position.y).toBeCloseTo(low, 6);
    orbit.pitch = 0;
    settle(orbit, feet, slabs(null, null));
    const plain = camera.position.y;
    settle(orbit, feet, slabs(plain - 0.1, null));
    expect(camera.position.y).toBeGreaterThan(plain + 0.3);
    settle(orbit, feet, slabs(null, null));
    expect(camera.position.y).toBeCloseTo(plain, 2);
  });

  it('is capped by a ceiling above the camera', () => {
    const camera = new PerspectiveCamera();
    const orbit = new OrbitCamera(camera, tuning);
    orbit.pitch = 0;
    const feet = new Vector3();
    settle(orbit, feet, slabs(null, null));
    const plain = camera.position.y;
    settle(orbit, feet, slabs(plain - 0.1, plain + 0.4));
    expect(camera.position.y).toBeLessThanOrEqual(plain + 0.4 - ORBIT_TUNING.wallMargin + 1e-6);
  });
});
