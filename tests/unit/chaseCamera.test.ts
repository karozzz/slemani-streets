import { describe, expect, it } from 'vitest';
import { Euler, PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { CAMERA_TUNING, ChaseCamera, type CameraRayCast } from '../../src/engine/render/ChaseCamera';

const NO_HIT: CameraRayCast = () => null;
const DT = 1 / 60;

interface Rig {
  readonly camera: PerspectiveCamera;
  readonly chase: ChaseCamera;
  readonly carPos: Vector3;
  readonly carQuat: Quaternion;
}

function rig(): Rig {
  const camera = new PerspectiveCamera(62, 16 / 9, 0.1, 500);
  const chase = new ChaseCamera(camera);
  return { camera, chase, carPos: new Vector3(0, 0.5, 0), carQuat: new Quaternion() };
}

/** Steps the camera; the car faces −Z, so a negative speed drives it toward +Z. */
function drive(r: Rig, seconds: number, speed: number, onFrame?: (t: number) => void): void {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) {
    r.carPos.z -= speed * DT;
    r.chase.update(DT, r.carPos, r.carQuat, speed, NO_HIT);
    onFrame?.((i + 1) * DT);
  }
}

/** Positive when the camera is behind the car (+Z side for a car facing −Z). */
function behind(r: Rig): number {
  return r.camera.position.z - r.carPos.z;
}

function rollOf(camera: PerspectiveCamera): number {
  return new Euler().setFromQuaternion(camera.quaternion, 'YXZ').z;
}

describe('ChaseCamera reverse hysteresis', () => {
  it('stays behind the car during a short, slow reverse', () => {
    const r = rig();
    drive(r, 1.5, 0);
    let minBehind = Infinity;
    drive(r, 1, -3, () => {
      minBehind = Math.min(minBehind, behind(r));
    });
    expect(minBehind).toBeGreaterThan(5);
  });

  it('keeps the forward view while reversing quickly for less than the hold time', () => {
    const r = rig();
    drive(r, 1.5, 0);
    let minBehind = Infinity;
    drive(r, CAMERA_TUNING.reverseFlipHold - 0.1, -7, () => {
      minBehind = Math.min(minBehind, behind(r));
    });
    expect(minBehind).toBeGreaterThan(5);
  });

  it('swings to the rear view only after a sustained fast reverse', () => {
    const r = rig();
    drive(r, 1.5, 0);
    drive(r, 1.4, -7);
    expect(behind(r)).toBeGreaterThan(5);
    drive(r, 2.5, -7);
    expect(behind(r)).toBeLessThan(-4);
  });

  it('never passes through the car while it swings around', () => {
    const r = rig();
    drive(r, 1.5, 0);
    const rest = r.camera.position.distanceTo(r.carPos);
    let minDist = Infinity;
    drive(r, 4, -7, () => {
      minDist = Math.min(minDist, r.camera.position.distanceTo(r.carPos));
    });
    expect(minDist).toBeGreaterThan(rest * 0.8);
  });

  it('swings back behind the car after it stops for the resume hold', () => {
    const r = rig();
    drive(r, 1.5, 0);
    drive(r, 4, -7);
    expect(behind(r)).toBeLessThan(-4);
    drive(r, 0.3, 0);
    expect(behind(r)).toBeLessThan(-4);
    drive(r, 2.5, 0);
    expect(behind(r)).toBeGreaterThan(5);
  });
});

describe('ChaseCamera crash shake', () => {
  it('shakes after a hard speed drop and settles within 1.5 s', () => {
    const r = rig();
    drive(r, 1, 20);
    r.carPos.set(0, 0.5, 0);
    drive(r, 1, 0);
    const restY = r.camera.position.y;
    let maxDevY = 0;
    let maxRoll = 0;
    r.chase.update(DT, r.carPos, r.carQuat, 20, NO_HIT);
    r.chase.update(DT, r.carPos, r.carQuat, 0, NO_HIT);
    drive(r, 0.4, 0, () => {
      maxDevY = Math.max(maxDevY, Math.abs(r.camera.position.y - restY));
      maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
    });
    expect(maxDevY).toBeGreaterThan(0.02);
    expect(maxRoll).toBeGreaterThan(0.005);
    drive(r, 1.1, 0);
    expect(Math.abs(r.camera.position.y - restY)).toBeLessThan(1e-3);
    expect(Math.abs(rollOf(r.camera))).toBeLessThan(1e-3);
  });

  it('ignores ordinary braking and acceleration', () => {
    const r = rig();
    let speed = 0;
    let maxRoll = 0;
    for (let i = 0; i < 300; i++) {
      speed = Math.min(30, speed + 9 * DT);
      r.chase.update(DT, r.carPos, r.carQuat, speed, NO_HIT);
      maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
    }
    for (let i = 0; i < 200; i++) {
      speed = Math.max(0, speed - 12 * DT);
      r.chase.update(DT, r.carPos, r.carQuat, speed, NO_HIT);
      maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
    }
    expect(maxRoll).toBeLessThan(1e-6);
  });

  it('exposes shake() for callers and caps the trauma', () => {
    const r = rig();
    drive(r, 1, 0);
    r.chase.shake(5);
    let maxRoll = 0;
    drive(r, 0.2, 0, () => {
      maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
    });
    expect(maxRoll).toBeGreaterThan(0.005);
    expect(maxRoll).toBeLessThan((CAMERA_TUNING.shakeRollDeg * Math.PI) / 180 + 1e-6);
  });
});

describe('ChaseCamera stale speed', () => {
  function clockedRig(): { r: Rig; advance: (ms: number) => void } {
    let t = 1000;
    const camera = new PerspectiveCamera(62, 16 / 9, 0.1, 500);
    const chase = new ChaseCamera(camera, 62, () => t);
    const r: Rig = { camera, chase, carPos: new Vector3(0, 0.5, 0), carQuat: new Quaternion() };
    return {
      r,
      advance: (ms) => {
        t += ms;
      },
    };
  }

  function maxRollAfter(r: Rig, advance: (ms: number) => void, frames: number): number {
    let maxRoll = 0;
    for (let i = 0; i < frames; i++) {
      advance(1000 / 60);
      r.chase.update(DT, r.carPos, r.carQuat, 0, NO_HIT);
      maxRoll = Math.max(maxRoll, Math.abs(rollOf(r.camera)));
    }
    return maxRoll;
  }

  it('shakes when the speed drops between consecutive frames', () => {
    const { r, advance } = clockedRig();
    for (let i = 0; i < 30; i++) {
      advance(1000 / 60);
      r.chase.update(DT, r.carPos, r.carQuat, 30, NO_HIT);
    }
    expect(maxRollAfter(r, advance, 10)).toBeGreaterThan(0.005);
  });

  it('does not read a speed gap across frames without updates as a crash', () => {
    const { r, advance } = clockedRig();
    for (let i = 0; i < 30; i++) {
      advance(1000 / 60);
      r.chase.update(DT, r.carPos, r.carQuat, 30, NO_HIT);
    }
    advance(CAMERA_TUNING.staleGapSeconds * 1000 + 500);
    expect(maxRollAfter(r, advance, 10)).toBeLessThan(1e-6);
  });
});

describe('ChaseCamera field of view', () => {
  it('eases from the FOV another view left on the shared camera', () => {
    const r = rig();
    drive(r, 2, 0);
    expect(r.camera.fov).toBeCloseTo(62, 1);
    r.camera.fov = 72;
    r.chase.reset();
    r.chase.update(DT, r.carPos, r.carQuat, 0, NO_HIT);
    expect(r.camera.fov).toBeGreaterThan(70);
    drive(r, 3, 0);
    expect(r.camera.fov).toBeCloseTo(62, 1);
  });
});

describe('ChaseCamera bonnet view', () => {
  it('sits at driver height, inside the car, and ignores fast pitch bounce', () => {
    const r = rig();
    r.chase.mode = 'bonnet';
    drive(r, 0.5, 5);
    const eyeHeight = r.camera.position.y - r.carPos.y;
    expect(eyeHeight).toBeCloseTo(CAMERA_TUNING.bonnetEye.y, 2);
    expect(r.camera.position.x - r.carPos.x).toBeCloseTo(CAMERA_TUNING.bonnetEye.x, 2);
    expect(r.camera.position.z - r.carPos.z).toBeCloseTo(CAMERA_TUNING.bonnetEye.z, 2);

    const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.1);
    r.carQuat.copy(tilt);
    r.chase.update(DT, r.carPos, r.carQuat, 5, NO_HIT);
    const pitchAfterOneFrame = new Euler().setFromQuaternion(r.camera.quaternion, 'YXZ').x;
    expect(pitchAfterOneFrame).toBeGreaterThan(0);
    expect(pitchAfterOneFrame).toBeLessThan(0.05);
    drive(r, 1, 5);
    const settled = new Euler().setFromQuaternion(r.camera.quaternion, 'YXZ').x;
    expect(settled).toBeCloseTo(0.1, 1);
  });

  it('passes only a share of the chassis roll to the view', () => {
    const r = rig();
    r.chase.mode = 'bonnet';
    drive(r, 0.3, 0);
    r.carQuat.setFromAxisAngle(new Vector3(0, 0, 1), 0.2);
    r.chase.update(DT, r.carPos, r.carQuat, 0, NO_HIT);
    const roll = rollOf(r.camera);
    expect(roll).toBeCloseTo(0.2 * CAMERA_TUNING.bonnetRollShare, 2);
  });

  it('keeps a crash shake and the FOV punch inside the cabin limits', () => {
    const r = rig();
    r.chase.mode = 'bonnet';
    drive(r, 3, 30);
    r.chase.shake(1);
    const E = CAMERA_TUNING.bonnetEye;
    let maxOffset = 0;
    let maxFov = 0;
    drive(r, 1, 30, () => {
      const dx = r.camera.position.x - r.carPos.x - E.x;
      const dy = r.camera.position.y - r.carPos.y - E.y;
      maxOffset = Math.max(maxOffset, Math.hypot(dx, dy));
      maxFov = Math.max(maxFov, r.camera.fov);
    });
    expect(maxOffset).toBeGreaterThan(0);
    expect(maxOffset).toBeLessThanOrEqual(CAMERA_TUNING.bonnetShakeOffset * Math.SQRT2 + 1e-6);
    expect(maxFov).toBeLessThanOrEqual(62 + CAMERA_TUNING.bonnetMaxFovGain + 0.01);
  });

  it('does not swing to the rear view when reversing', () => {
    const r = rig();
    r.chase.mode = 'bonnet';
    drive(r, 3, -8);
    const look = new Vector3(0, 0, -1).applyQuaternion(r.camera.quaternion);
    expect(look.z).toBeLessThan(-0.9);
  });
});

describe('ChaseCamera blend in', () => {
  it('swings from the on-foot view to behind the car instead of cutting', () => {
    const r = rig();
    r.camera.position.set(5, 1.6, 0);
    r.camera.lookAt(0, 1.6, 0);
    r.chase.blendIn();
    drive(r, DT, 0);
    expect(r.camera.position.distanceTo(new Vector3(5, 1.6, 0))).toBeLessThan(1);
    drive(r, 1.5, 0);
    expect(behind(r)).toBeGreaterThan(5);
    expect(Math.abs(r.camera.position.x)).toBeLessThan(0.5);
  });
});

describe('ChaseCamera corner look', () => {
  it('aims a little into the turn while the camera yaw still lags behind the nose', () => {
    const r = rig();
    drive(r, 1, 10);
    r.carQuat.setFromAxisAngle(new Vector3(0, 1, 0), 0.5);
    drive(r, 0.1, 10);
    const camYaw = Math.atan2(r.camera.position.x - r.carPos.x, r.camera.position.z - r.carPos.z);
    const view = r.camera.getWorldDirection(new Vector3());
    const viewYaw = Math.atan2(-view.x, -view.z);
    expect(viewYaw - camYaw).toBeGreaterThan(0.05);
  });
});
