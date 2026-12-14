import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CHARACTER, baseOutfit } from '../../src/content/character';
import { FOOT_ANIMATION } from '../../src/content/footAnimation';
import { REALISTIC_HUMANS } from '../../src/content/realisticHumans';
import { HIP_HEIGHT, LEG_SWING, gaitAmp, gaitStride } from '../../src/game/world/CrowdMaterial';
import { characterColors } from '../../src/game/player/appearance';
import { advanceExit, exitYaw, lerpExit } from '../../src/game/player/footExit';
import {
  FootAnimator,
  NO_LEG_LIMIT,
  POSE_BONE_NAMES,
  type FootInput,
  type FootPose,
  type LegLimit,
} from '../../src/game/player/footAnimator';
import {
  JOINTS,
  applyFootPose,
  buildPlayerRig,
  createPlayerMaterial,
  type PlayerRig,
} from '../../src/game/player/playerRig';

function input(over: Partial<FootInput> = {}): FootInput {
  return {
    speed: 0,
    forwardSpeed: 0,
    rightSpeed: 0,
    yawRate: 0,
    grounded: true,
    verticalSpeed: 0,
    landings: 0,
    landSpeed: 0,
    crouched: false,
    sprinting: false,
    armPose: 'none',
    aimPitch: 0,
    downTime: -1,
    hold: 'none',
    punch: -1,
    lookYaw: 0,
    lookPitch: 0,
    exit: -1,
    swap: -1,
    ...over,
  };
}

const moving = (speed: number, over: Partial<FootInput> = {}): FootInput =>
  input({ speed, forwardSpeed: speed, sprinting: speed > 5.5, ...over });

function run(a: FootAnimator, inp: FootInput, seconds: number, fps = 60, each?: (p: FootPose) => void): FootPose {
  const n = Math.round(seconds * fps);
  let pose = a.pose;
  for (let i = 0; i < n; i++) {
    pose = a.update(inp, 1 / fps);
    each?.(pose);
  }
  return pose;
}

function correlation(xs: number[], ys: number[]): number {
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = (xs[i] ?? 0) - mx;
    const dy = (ys[i] ?? 0) - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxy / Math.sqrt(sxx * syy);
}

describe('FootAnimator', () => {
  it('swings the arms opposite to the legs', () => {
    const a = new FootAnimator();
    run(a, moving(4.2), 1);
    const legs: number[] = [];
    const arms: number[] = [];
    run(a, moving(4.2), 1.5, 60, (p) => {
      legs.push(p.bones.thighR.x);
      arms.push(p.bones.upperArmR.x);
    });
    expect(Math.max(...arms) - Math.min(...arms)).toBeGreaterThan(0.5);
    expect(correlation(legs, arms)).toBeLessThan(-0.8);
  });

  it('counter-rotates the chest against the pelvis while running', () => {
    const a = new FootAnimator();
    run(a, moving(4.2), 1);
    const pelvis: number[] = [];
    const chest: number[] = [];
    run(a, moving(4.2), 1.5, 60, (p) => {
      pelvis.push(p.bones.pelvis.y);
      chest.push(p.bones.chest.y);
    });
    expect(Math.max(...pelvis)).toBeGreaterThan(0.05);
    expect(correlation(pelvis, chest)).toBeLessThan(-0.99);
  });

  it.each([1.6, 4.2, 6.8])('advances the gait so feet do not slide at %d m/s', (speed) => {
    const a = new FootAnimator();
    run(a, moving(speed), 2); // the stride settles on the steady speed (rates.stride) before it is measured
    const p0 = a.pose.phase;
    const pose = run(a, moving(speed), 1);
    const cyclesPerSecond = (pose.phase - p0) / (2 * Math.PI);
    expect(cyclesPerSecond * pose.stride).toBeCloseTo(speed, 1);
    // Never shorter than the planted sweep of the swing (no sliding); running adds a flight phase on top.
    const swing = Math.min(FOOT_ANIMATION.gait.thighMax, LEG_SWING * gaitAmp(speed));
    expect(pose.stride).toBeGreaterThanOrEqual(gaitStride(swing / LEG_SWING, HIP_HEIGHT) - 1e-4);
  });

  it('does not snap the legs when a sprinting capsule stops for two frames (a kerb edge)', () => {
    const a = new FootAnimator();
    const sprint = moving(6.8);
    let worst = 0;
    let prev = run(a, sprint, 2).bones.shinL.x;
    let normal = 0;
    run(a, sprint, 0.5, 60, (p) => {
      normal = Math.max(normal, Math.abs(p.bones.shinL.x - prev));
      prev = p.bones.shinL.x;
    });
    for (const inp of [moving(0), moving(0), sprint, sprint, sprint]) {
      const p = a.update(inp, 1 / 60);
      worst = Math.max(worst, Math.abs(p.bones.shinL.x - prev));
      prev = p.bones.shinL.x;
    }
    // the knee keeps moving at about its normal per-frame rate instead of jumping to another point of the swing
    expect(worst).toBeLessThan(normal * 1.5);
  });

  it('runs with a capped swing and a natural cadence instead of a lunge', () => {
    const a = new FootAnimator();
    const steps = (speed: number): number => {
      run(a, moving(speed), 1);
      const p0 = a.pose.phase;
      run(a, moving(speed), 1);
      return (2 * (a.pose.phase - p0)) / (2 * Math.PI);
    };
    expect(steps(1.6)).toBeGreaterThan(1.5);
    expect(steps(1.6)).toBeLessThan(2.4);
    expect(steps(4.2)).toBeCloseTo(2 * FOOT_ANIMATION.gait.cadenceRun, 1);
    expect(steps(6.8)).toBeCloseTo(2 * FOOT_ANIMATION.gait.cadenceSprint, 1);
    expect(a.pose.legAmplitude).toBeLessThanOrEqual(FOOT_ANIMATION.gait.thighMax + 1e-6);
  });

  it('eases the legs and arms to rest after stopping', () => {
    const a = new FootAnimator();
    run(a, moving(6.8), 1.5);
    expect(a.pose.legAmplitude).toBeGreaterThan(0.5);
    const mid = run(a, input(), 0.1);
    expect(mid.legAmplitude).toBeGreaterThan(0);
    const rest = run(a, input(), 1);
    expect(rest.legAmplitude).toBeLessThan(0.01);
    expect(Math.abs(rest.bones.thighR.x)).toBeLessThan(0.02);
    expect(Math.abs(rest.bones.upperArmL.x)).toBeLessThan(0.02);
    expect(Math.abs(rest.bones.spine.x)).toBeLessThan(0.02);
  });

  it('swings sideways when strafing', () => {
    const a = new FootAnimator();
    const fwd = new FootAnimator();
    let sideRoll = 0;
    let fwdRoll = 0;
    run(a, input({ speed: 2, rightSpeed: 2 }), 1);
    run(fwd, moving(2), 1);
    run(a, input({ speed: 2, rightSpeed: 2 }), 1, 60, (p) => {
      sideRoll = Math.max(sideRoll, Math.abs(p.bones.thighR.z));
    });
    run(fwd, moving(2), 1, 60, (p) => {
      fwdRoll = Math.max(fwdRoll, Math.abs(p.bones.thighR.z));
    });
    expect(sideRoll).toBeGreaterThan(fwdRoll + 0.2);
  });

  it('dips the pelvis on landing, scaled by impact speed, and recovers within 0.5 s', () => {
    const dipFor = (impact: number): { min: number; end: number } => {
      const a = new FootAnimator();
      run(a, input(), 1);
      let min = 0;
      const landed = input({ landings: 1, landSpeed: impact });
      run(a, landed, 0.5, 60, (p) => {
        min = Math.min(min, p.pelvisY);
      });
      return { min, end: a.pose.pelvisY };
    };
    const soft = dipFor(3);
    const hard = dipFor(7);
    expect(soft.min).toBeLessThan(-0.05);
    expect(hard.min).toBeLessThan(soft.min - 0.05);
    expect(Math.abs(soft.end)).toBeLessThan(0.005);
    expect(Math.abs(hard.end)).toBeLessThan(0.005);
  });

  it('does not treat the starting landing counter as a landing', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ landings: 12, landSpeed: 9 }), 0.2);
    expect(Math.abs(pose.pelvisY)).toBeLessThan(0.005);
  });

  it('crouches for real: pelvis down by the tuned depth, knees bent', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ crouched: true }), 1);
    expect(pose.pelvisY).toBeCloseTo(-FOOT_ANIMATION.crouch.drop, 1);
    expect(pose.bones.shinR.x).toBeLessThan(-1.2);
    expect(pose.bones.thighR.x).toBeGreaterThan(0.8);
    const up = run(a, input(), 1.5);
    expect(Math.abs(up.pelvisY)).toBeLessThan(0.01);
  });

  it('reduces the gait while crouch-walking', () => {
    const a = new FootAnimator();
    const b = new FootAnimator();
    const walk = run(a, moving(1.7), 1.5);
    const sneak = run(b, moving(1.7, { crouched: true }), 1.5);
    expect(sneak.legAmplitude).toBeLessThan(walk.legAmplitude * 0.7);
    expect(sneak.stride).toBeLessThan(walk.stride);
  });

  it('points the right arm along the aim and raises it with the aim pitch', () => {
    const worldArm = (pitch: number): number => {
      const a = new FootAnimator();
      const p = run(a, input({ armPose: 'oneHand', aimPitch: pitch }), 1);
      const b = p.bones;
      return b.pelvis.x + b.spine.x + b.chest.x + b.upperArmR.x;
    };
    expect(worldArm(0)).toBeCloseTo(Math.PI / 2, 1);
    expect(worldArm(0.4)).toBeCloseTo(Math.PI / 2 + 0.4, 1);
    expect(worldArm(0.4)).toBeGreaterThan(worldArm(0));
  });

  it('holds long guns with both arms forward', () => {
    const a = new FootAnimator();
    const b = run(a, input({ armPose: 'twoHands' }), 1).bones;
    expect(b.upperArmL.x).toBeGreaterThan(1.3);
    expect(b.upperArmR.x).toBeGreaterThan(1.3);
    expect(b.upperArmL.y).toBeLessThan(0);
  });

  it('tips over when knocked out', () => {
    const a = new FootAnimator();
    run(a, input(), 0.5);
    const mid = a.update(input({ downTime: 0.2 }), 1 / 60).bones.root.x;
    const end = run(a, input({ downTime: 1 }), 0.1).bones.root.x;
    expect(mid).toBeLessThan(end);
    expect(end).toBeCloseTo(Math.PI / 2, 5);
  });

  it('turns on the spot with a small stepping cycle', () => {
    const a = new FootAnimator();
    const p0 = run(a, input({ yawRate: 2 }), 1).phase;
    const pose = run(a, input({ yawRate: 2 }), 1);
    expect(pose.phase).toBeGreaterThan(p0 + 1);
  });

  it.each([
    ['static', input({ crouched: true, armPose: 'twoHands', aimPitch: 0.3 }), 5],
    ['moving', input({ crouched: true, armPose: 'twoHands', aimPitch: 0.3, speed: 1.2, forwardSpeed: 1.2 }), 1],
  ])('converges to the same pose at 30 and 120 fps (%s)', (_name, inp, digits) => {
    const slow = new FootAnimator();
    const fast = new FootAnimator();
    run(slow, inp, 2, 30);
    run(fast, inp, 2, 120);
    for (const n of POSE_BONE_NAMES) {
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(slow.pose.bones[n][axis]).toBeCloseTo(fast.pose.bones[n][axis], digits);
      }
    }
    expect(slow.pose.pelvisY).toBeCloseTo(fast.pose.pelvisY, digits);
  });

  it('stays finite for zero, huge and invalid time steps and inputs', () => {
    const a = new FootAnimator();
    const finite = (p: FootPose): boolean =>
      [p.pelvisY, p.pelvisZ, p.rootY, p.phase, p.stride, p.legAmplitude].every(Number.isFinite) &&
      POSE_BONE_NAMES.every((n) => [p.bones[n].x, p.bones[n].y, p.bones[n].z].every(Number.isFinite));
    expect(finite(a.update(moving(5), 0))).toBe(true);
    expect(finite(a.update(moving(5), 1e9))).toBe(true);
    expect(finite(a.update(moving(5), -1))).toBe(true);
    expect(finite(a.update(moving(5), Number.NaN))).toBe(true);
    expect(finite(a.update(input({ speed: Number.NaN, yawRate: Infinity, aimPitch: Number.NaN }), 0.016))).toBe(true);
  });

  it('matches the animator arm lengths to the rig', () => {
    expect(FOOT_ANIMATION.arm.upper).toBeCloseTo(JOINTS.shoulder - JOINTS.elbow, 9);
    expect(FOOT_ANIMATION.arm.fore).toBeCloseTo(JOINTS.elbow - JOINTS.hand, 9);
    expect(FOOT_ANIMATION.gait.thighLen).toBeCloseTo(JOINTS.hip - JOINTS.knee, 9);
    expect(FOOT_ANIMATION.gait.shinLen).toBeCloseTo(JOINTS.knee - JOINTS.ankle, 9);
  });
});

describe('FootAnimator planted foot', () => {
  const rig: PlayerRig = buildPlayerRig(
    baseOutfit(DEFAULT_CHARACTER.outfit),
    {},
    characterColors(DEFAULT_CHARACTER),
    createPlayerMaterial(),
  );

  const skirt: LegLimit = { thigh: REALISTIC_HUMANS.skirtThighMax, knee: REALISTIC_HUMANS.skirtKneeMax };

  /** Left foot over 2 s of steady gait after 2 s of settling: world height and per-frame forward speed share. */
  function track(speed: number, limit: LegLimit): { ys: number[]; vs: number[] } {
    const a = new FootAnimator();
    a.legLimit = limit;
    const dt = 1 / 120;
    const foot = new Vector3();
    const ys: number[] = [];
    const vs: number[] = [];
    let z = 0;
    let prevZ = 0;
    for (let i = 0; i < 480; i++) {
      a.update(moving(speed), dt);
      z -= speed * dt;
      rig.mesh.position.set(0, 0, z);
      applyFootPose(rig, a.pose);
      rig.mesh.updateMatrixWorld(true);
      rig.bones.footL.getWorldPosition(foot);
      if (i >= 240) {
        ys.push(foot.y);
        vs.push(Math.abs(foot.z - prevZ) / dt / speed);
      }
      prevZ = foot.z;
    }
    return { ys, vs };
  }

  /**
   * Median world speed of the foot on the ground, as a share of the body's. The median skips the touchdown frame,
   * which crosses the ground band at swing speed now that the planted foot sits flat on it.
   */
  function slideShare(speed: number, limit: LegLimit): number {
    const { ys, vs } = track(speed, limit);
    const ground = Math.min(...ys) + 0.01;
    const on = vs.filter((_, i) => i > 0 && (ys[i] ?? 1) <= ground && (ys[i - 1] ?? 1) <= ground).sort((x, y) => x - y);
    return on[on.length >> 1] ?? 1;
  }

  it.each([1.6, 2.2, 3, 4.2, 5.5])('does not slide on the ground at %d m/s', (speed) => {
    // A sine-wave stance swept the foot back up to 1.6x faster than the body mid-stance: 40-45 % slide when walking.
    expect(slideShare(speed, NO_LEG_LIMIT)).toBeLessThan(0.15);
  });

  it.each([1.6, 2.2, 3, 4.2, 5.5])('does not slide in a long skirt at %d m/s', (speed) => {
    // The short skirt step at the open cadence left the stance under MIN_DUTY: 21-65 % slide from 2.2 m/s up.
    expect(slideShare(speed, skirt)).toBeLessThan(0.15);
  });

  it.each([
    [1.6, NO_LEG_LIMIT],
    [2.2, NO_LEG_LIMIT],
    [1.6, skirt],
    [2.2, skirt],
  ] as const)('keeps the planted foot level over a step at %d m/s', (speed, limit) => {
    // A pelvis at a fixed height let the planted foot rise 2-5 cm at either end of the stance.
    const { ys, vs } = track(speed, limit);
    const planted = ys.filter((_, i) => i > 0 && (vs[i] ?? 1) < 0.15);
    expect(planted.length).toBeGreaterThan(40);
    expect(Math.max(...planted) - Math.min(...planted)).toBeLessThan(0.005);
  });
});

describe('FootAnimator weapon holds', () => {
  const rig: PlayerRig = buildPlayerRig(
    baseOutfit(DEFAULT_CHARACTER.outfit),
    {},
    characterColors(DEFAULT_CHARACTER),
    createPlayerMaterial(),
  );
  const world = (pose: FootPose, bone: 'handL' | 'handR' | 'chest' | 'head' | 'forearmR'): Vector3 => {
    applyFootPose(rig, pose);
    rig.mesh.updateMatrixWorld(true);
    return rig.bones[bone].getWorldPosition(new Vector3());
  };
  const restHand = (bone: 'handL' | 'handR'): Vector3 => world(new FootAnimator().update(input(), 1 / 60), bone);

  it('raises both fists to the chin in the guard, elbows bent and down', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ hold: 'fists', armPose: 'twoHands' }), 1);
    const chest = world(pose, 'chest');
    for (const hand of ['handL', 'handR'] as const) {
      const h = world(pose, hand);
      expect(h.y).toBeGreaterThan(chest.y + 0.1);
      expect(h.z).toBeLessThan(-0.15);
      expect(h.z).toBeGreaterThan(-0.45);
    }
    expect(pose.bones.forearmR.x).toBeGreaterThan(1.6);
    expect(pose.bones.forearmL.x).toBeGreaterThan(1.6);
    expect(world(pose, 'forearmR').y).toBeLessThan(world(pose, 'handR').y);
    expect(pose.pelvisY).toBeLessThan(-0.02);
  });

  it('jabs: the right hand goes straight forward and is back in the guard within 0.35 s', () => {
    const a = new FootAnimator();
    const guard = run(a, input({ hold: 'fists', armPose: 'twoHands' }), 1);
    const guardR = world(guard, 'handR').clone();
    const guardL = world(guard, 'handL').clone();
    const fps = 60;
    const duration = FOOT_ANIMATION.fists.punchDuration;
    let farthest = 0;
    let peakAt = 0;
    let leftMove = 0;
    const steps = Math.round(0.35 * fps);
    let last = guard;
    for (let i = 0; i <= steps; i++) {
      const t = i / fps;
      last = a.update(input({ hold: 'fists', armPose: 'oneHand', punch: t < duration ? t / duration : -1 }), 1 / fps);
      const hand = world(last, 'handR');
      const reach = guardR.z - hand.z;
      if (reach > farthest) {
        farthest = reach;
        peakAt = t;
      }
      leftMove = Math.max(leftMove, world(last, 'handL').distanceTo(guardL));
    }
    expect(farthest).toBeGreaterThan(0.2);
    expect(peakAt).toBeGreaterThan(0.05);
    expect(peakAt).toBeLessThan(0.15);
    expect(world(last, 'handR').distanceTo(guardR)).toBeLessThan(0.08);
    expect(leftMove).toBeLessThan(0.2);
    expect(last.bones.chest.y).toBeLessThan(0.1);
  });

  it('twists the chest into the punch', () => {
    const a = new FootAnimator();
    run(a, input({ hold: 'fists', armPose: 'twoHands' }), 1);
    const guardChest = a.pose.bones.chest.y;
    const mid = run(a, input({ hold: 'fists', armPose: 'oneHand', punch: 0.34 }), 0.2);
    expect(mid.bones.chest.y).toBeGreaterThan(guardChest + 0.2);
  });

  it.each(['smg', 'rifle'])('carries a long gun low: hands below the chest, left hand across the body (%s)', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ hold: 'long' }), 1);
    const chest = world(pose, 'chest');
    const left = world(pose, 'handL');
    const right = world(pose, 'handR');
    expect(left.y).toBeLessThan(chest.y);
    expect(right.y).toBeLessThan(chest.y);
    expect(left.x).toBeGreaterThan(restHand('handL').x + 0.15);
    expect(left.z).toBeLessThan(right.z - 0.05);
    expect(left.y).toBeLessThan(right.y);
    expect(right.distanceTo(restHand('handR'))).toBeGreaterThan(0.05);
  });

  it('keeps the gun hands together and barely swinging while running with a long gun', () => {
    const a = new FootAnimator();
    run(a, moving(4.2, { hold: 'long' }), 1);
    const gap: number[] = [];
    const rz: number[] = [];
    run(a, moving(4.2, { hold: 'long' }), 1.5, 60, (p) => {
      const l = world(p, 'handL');
      const r = world(p, 'handR');
      gap.push(l.distanceTo(r));
      rz.push(r.z);
    });
    expect(Math.max(...gap) - Math.min(...gap)).toBeLessThan(0.12);
    expect(Math.max(...rz) - Math.min(...rz)).toBeLessThan(0.3);
    const free = new FootAnimator();
    run(free, moving(4.2), 1);
    const frz: number[] = [];
    run(free, moving(4.2), 1.5, 60, (p) => frz.push(world(p, 'handR').z));
    expect(Math.max(...rz) - Math.min(...rz)).toBeLessThan(Math.max(...frz) - Math.min(...frz));
  });

  it('aims a long gun with the left hand ahead of the right, on the aim line', () => {
    for (const pitch of [0, 0.4, -0.3]) {
      const a = new FootAnimator();
      const pose = run(a, input({ hold: 'long', armPose: 'twoHands', aimPitch: pitch }), 1);
      const left = world(pose, 'handL');
      const right = world(pose, 'handR');
      const along = new Vector3(0, Math.sin(pitch), -Math.cos(pitch));
      const gap = left.clone().sub(right);
      expect(gap.dot(along)).toBeGreaterThan(0.15);
      expect(gap.length()).toBeLessThan(0.4);
      expect(gap.clone().projectOnVector(along).distanceTo(gap)).toBeLessThan(0.14);
      expect(left.z).toBeLessThan(right.z - 0.1);
      expect(pose.gunAim).toBeGreaterThan(0.99);
    }
  });

  it('holds a pistol in both hands, forming a triangle with the shoulders', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ hold: 'pistol', armPose: 'oneHand' }), 1);
    const left = world(pose, 'handL');
    const right = world(pose, 'handR');
    expect(left.distanceTo(right)).toBeLessThan(0.1);
    expect(right.z).toBeLessThan(-0.25);
    expect(right.x).toBeLessThan(0.235);
    expect(left.x).toBeGreaterThan(-0.235);
    expect(pose.gunAim).toBeGreaterThan(0.99);
  });

  it('lets go of the hold smoothly: the pose never jumps between frames', () => {
    const a = new FootAnimator();
    run(a, input({ hold: 'long', armPose: 'twoHands' }), 1);
    let prev = world(a.pose, 'handL').clone();
    let worst = 0;
    for (let i = 0; i < 90; i++) {
      const pose = a.update(input({ hold: 'long', armPose: i < 30 ? 'twoHands' : 'none' }), 1 / 60);
      const hand = world(pose, 'handL');
      worst = Math.max(worst, hand.distanceTo(prev));
      prev = hand.clone();
    }
    expect(worst).toBeLessThan(0.16);
    expect(a.pose.gunAim).toBeLessThan(0.01);
  });

  it('turns the head towards a camera 0.8 rad to the right, with the chest taking a quarter', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ lookYaw: -0.8 }), 1.5);
    const look = FOOT_ANIMATION.look;
    expect(pose.bones.head.y).toBeCloseTo(-0.8 * (1 - look.chestShare), 1);
    expect(pose.bones.chest.y).toBeCloseTo(-0.8 * look.chestShare, 1);
    const left = run(new FootAnimator(), input({ lookYaw: 0.8 }), 1.5);
    expect(left.bones.head.y).toBeGreaterThan(0.4);
  });

  it('clamps the head turn and looks forward when the camera is behind the back', () => {
    const wide = run(new FootAnimator(), input({ lookYaw: -1.5 }), 1.5);
    expect(Math.abs(wide.bones.head.y + wide.bones.chest.y)).toBeLessThanOrEqual(FOOT_ANIMATION.look.headMax + 0.01);
    const behind = run(new FootAnimator(), input({ lookYaw: 3 }), 1.5);
    expect(Math.abs(behind.bones.head.y)).toBeLessThan(0.05);
    expect(Math.abs(behind.bones.chest.y)).toBeLessThan(0.05);
    const wrapped = run(new FootAnimator(), input({ lookYaw: -0.8 + 2 * Math.PI }), 1.5);
    expect(wrapped.bones.head.y).toBeLessThan(-0.4);
  });

  it('does not turn the head while aiming and eases it in over time', () => {
    const aiming = run(new FootAnimator(), input({ lookYaw: -0.8, hold: 'long', armPose: 'twoHands' }), 1.5);
    expect(Math.abs(aiming.bones.head.y)).toBeLessThan(0.05);
    const a = new FootAnimator();
    const first = a.update(input({ lookYaw: -0.8 }), 1 / 60);
    expect(Math.abs(first.bones.head.y)).toBeLessThan(0.15);
  });

  it('stays finite with a hold and invalid look or punch inputs', () => {
    const a = new FootAnimator();
    const inp = input({
      hold: 'long',
      armPose: 'twoHands',
      lookYaw: Number.NaN,
      lookPitch: Infinity,
      punch: Number.NaN,
    });
    const pose = run(a, inp, 0.5);
    const bad = POSE_BONE_NAMES.some(
      (n) => ![pose.bones[n].x, pose.bones[n].y, pose.bones[n].z].every(Number.isFinite),
    );
    expect(bad).toBe(false);
    const fists = run(a, input({ hold: 'fists', armPose: 'oneHand', punch: 0.5, lookYaw: 9 }), 0.5);
    expect(POSE_BONE_NAMES.every((n) => Number.isFinite(fists.bones[n].x + fists.bones[n].y + fists.bones[n].z))).toBe(
      true,
    );
  });
});

describe('stepping out of a car', () => {
  const x = FOOT_ANIMATION.exit;

  it('runs 0 to 1 in the configured time and speeds up when cancelled', () => {
    let p = 0;
    let t = 0;
    while (p < 1 && t < 5) {
      p = advanceExit(p, 1 / 60, false, x);
      t += 1 / 60;
    }
    expect(t).toBeGreaterThan(x.duration - 0.03);
    expect(t).toBeLessThan(x.duration + 0.03);
    let q = 0.1;
    let tc = 0;
    while (q < 1 && tc < 5) {
      q = advanceExit(q, 1 / 60, true, x);
      tc += 1 / 60;
    }
    expect(tc).toBeLessThanOrEqual(x.cancelTime + 0.02);
  });

  it('draws the body at the seat first and on the feet last', () => {
    const seat = new Vector3(1, 1, 2);
    const feet = new Vector3(3, 0, 5);
    const out = new Vector3();
    expect(lerpExit(out, seat, feet, 0).distanceTo(seat)).toBeLessThan(1e-9);
    expect(lerpExit(out, seat, feet, 1).distanceTo(feet)).toBeLessThan(1e-9);
    expect(lerpExit(out, seat, feet, 0.5).x).toBeCloseTo(2, 6);
    expect(exitYaw(0.3, 1.2, 0, x.doorTurn)).toBeCloseTo(0.3, 9);
    expect(exitYaw(0.3, 1.2, 1, x.doorTurn)).toBeCloseTo(1.2, 9);
    expect(exitYaw(3, -3, 1, 0)).toBeCloseTo(3 + (2 * Math.PI - 6), 9);
  });

  it('starts seated with the thighs forward', () => {
    const pose = new FootAnimator().update(input({ exit: 0 }), 1 / 60);
    expect(pose.bones.thighL.x).toBeCloseTo(x.seatedThigh, 1);
    expect(pose.bones.thighR.x).toBeCloseTo(x.seatedThigh, 1);
    expect(pose.bones.shinL.x).toBeCloseTo(-x.seatedKnee, 1);
    expect(pose.pelvisY).toBeLessThan(-x.seatDrop + 0.05);
  });

  it('ends in the normal idle pose', () => {
    const seated = run(new FootAnimator(), input({ exit: 1 }), 0.5);
    const idle = run(new FootAnimator(), input(), 0.5);
    for (const n of POSE_BONE_NAMES) {
      expect(seated.bones[n].x).toBeCloseTo(idle.bones[n].x, 9);
      expect(seated.bones[n].z).toBeCloseTo(idle.bones[n].z, 9);
    }
    expect(seated.pelvisY).toBeCloseTo(idle.pelvisY, 9);
  });

  it('leads with the door-side leg and stays finite for dt = 0', () => {
    const early = new FootAnimator().update(input({ exit: 0.3 }), 1 / 60);
    expect(early.bones.thighL.x).toBeLessThan(x.seatedThigh);
    expect(early.bones.thighL.x).toBeLessThan(early.bones.thighR.x);
    const zero = new FootAnimator().update(input({ exit: 0.5 }), 0);
    for (const n of POSE_BONE_NAMES) {
      expect(Number.isFinite(zero.bones[n].x + zero.bones[n].y + zero.bones[n].z)).toBe(true);
    }
    expect(Number.isFinite(advanceExit(0.2, 0, false, x))).toBe(true);
  });
});

describe('FootAnimator weapon swap', () => {
  const rig: PlayerRig = buildPlayerRig(
    baseOutfit(DEFAULT_CHARACTER.outfit),
    {},
    characterColors(DEFAULT_CHARACTER),
    createPlayerMaterial(),
  );
  const handY = (pose: FootPose): number => {
    applyFootPose(rig, pose);
    rig.mesh.updateMatrixWorld(true);
    return rig.bones.handR.getWorldPosition(new Vector3()).y;
  };

  for (const [hold, armPose] of [
    ['pistol', 'oneHand'],
    ['long', 'twoHands'],
    ['long', 'none'],
  ] as const) {
    it(`drops the right hand mid-swap and brings it back (${hold}, ${armPose})`, () => {
      const a = new FootAnimator();
      const base = input({ hold, armPose });
      const start = handY(run(a, base, 1));
      const mid = handY(run(a, { ...base, swap: 1 }, 0.3));
      const end = handY(run(a, { ...base, swap: -1 }, 1));
      expect(mid).toBeLessThan(start - 0.1);
      expect(mid).toBeLessThan(end - 0.1);
      expect(end).toBeCloseTo(start, 3);
    });
  }

  it('lowers the gun aim weight with the swap and restores it', () => {
    const a = new FootAnimator();
    const base = input({ hold: 'pistol', armPose: 'oneHand' });
    const ready = run(a, base, 1).gunAim;
    expect(ready).toBeGreaterThan(0.9);
    const low = run(a, { ...base, swap: 1 }, 0.3);
    expect(low.swap).toBeGreaterThan(0.95);
    expect(low.gunAim).toBeLessThan(0.1);
    const back = run(a, base, 1);
    expect(back.swap).toBeCloseTo(0, 3);
    expect(back.gunAim).toBeCloseTo(ready, 3);
  });

  it('holsters to the fists pose after the swap and is finite for dt = 0', () => {
    const a = new FootAnimator();
    run(a, input({ hold: 'pistol', armPose: 'oneHand' }), 0.5);
    run(a, input({ hold: 'fists', armPose: 'twoHands', swap: 1 }), 0.2);
    const done = run(a, input({ hold: 'fists', armPose: 'twoHands' }), 1);
    const guard = run(new FootAnimator(), input({ hold: 'fists', armPose: 'twoHands' }), 1);
    expect(handY(done)).toBeCloseTo(handY(guard), 2);
    const zero = new FootAnimator().update(input({ hold: 'pistol', armPose: 'oneHand', swap: 0.5 }), 0);
    for (const n of POSE_BONE_NAMES) {
      expect(Number.isFinite(zero.bones[n].x + zero.bones[n].y + zero.bones[n].z)).toBe(true);
    }
  });

  it('ignores the swap while knocked out', () => {
    const a = new FootAnimator();
    const pose = run(a, input({ downTime: 1, swap: 1 }), 0.5);
    expect(pose.swap).toBeCloseTo(0, 6);
  });
});
