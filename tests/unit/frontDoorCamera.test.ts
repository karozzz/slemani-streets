import { describe, expect, it } from 'vitest';
import { FRONT_DOOR } from '../../src/content/frontDoor';
import { FrontDoorDirector, type DirectorEvent } from '../../src/game/cinematic/FrontDoorDirector';
import {
  approach,
  blendPose,
  easeInOut,
  headingDir,
  orbitPose,
  portraitPose,
  type Pose,
} from '../../src/game/cinematic/shots';

const LIVE: Pose = { position: { x: 1, y: 2, z: 3 }, target: { x: 1, y: 2, z: -10 }, fov: 62 };

describe('shots', () => {
  it('eases from 0 to 1 symmetrically and clamps', () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    expect(easeInOut(0.25) + easeInOut(0.75)).toBeCloseTo(1);
  });

  it('maps compass headings to world directions (north = −z, east = +x)', () => {
    expect(headingDir(0).z).toBeCloseTo(-1);
    expect(headingDir(90).x).toBeCloseTo(1);
  });

  it('orbits behind the centre, above it, looking across it slightly downwards', () => {
    const shot = { radius: 300, height: 100, pitch: -10, bob: 0, bobPeriod: 10 };
    const p = orbitPose({ x: 0, y: 50, z: 0 }, shot, 0, 0, 55);
    // Looking north: the camera is south of the centre (+z), 100 m above its ground.
    expect(p.position.z).toBeCloseTo(300);
    expect(p.position.y).toBeCloseTo(150);
    expect(p.target.z).toBeLessThan(p.position.z);
    expect(p.target.y).toBeLessThan(p.position.y);
    // The pitch is shallow: the far skyline stays in view.
    const dy = p.target.y - p.position.y;
    const dz = p.target.z - p.position.z;
    expect(Math.atan2(dy, -dz) * (180 / Math.PI)).toBeCloseTo(-10);
  });

  it('frames a portrait in front of the character, facing them', () => {
    const shot = FRONT_DOOR.studio.body;
    // yaw 0 faces north (−z): the camera stands north of the character.
    const p = portraitPose({ x: 0, y: 0, z: 0 }, 0, 0, shot, 16 / 9, 0);
    expect(p.position.z).toBeCloseTo(-shot.distance);
    expect(p.target.x).toBeCloseTo(0);
    expect(p.target.y).toBeCloseTo(shot.lookHeight);
    // Turning half way round puts the camera behind them.
    expect(portraitPose({ x: 0, y: 0, z: 0 }, 0, Math.PI, shot, 1, 0).position.z).toBeCloseTo(shot.distance);
  });

  it('shifts the character to the requested side of the frame', () => {
    const shot = FRONT_DOOR.studio.body;
    // Camera north of the character looking south: screen right is world −x (west).
    const right = portraitPose({ x: 0, y: 0, z: 0 }, 0, 0, shot, 16 / 9, 0.2);
    // Aiming left of the character (east, +x) puts them right of centre.
    expect(right.target.x).toBeGreaterThan(0);
    const left = portraitPose({ x: 0, y: 0, z: 0 }, 0, 0, shot, 16 / 9, -0.2);
    expect(left.target.x).toBeLessThan(0);
  });

  it('blends poses and approaches goals frame-rate independently', () => {
    const a: Pose = { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: -1 }, fov: 40 };
    const mid = blendPose(a, LIVE, 0.5);
    expect(mid.position.y).toBeCloseTo(1);
    expect(mid.fov).toBeCloseTo(51);
    const once = approach(0, 1, 5, 0.2);
    let twice = approach(0, 1, 5, 0.1);
    twice = approach(twice, 1, 5, 0.1);
    expect(once).toBeCloseTo(twice);
  });
});

describe('FrontDoorDirector', () => {
  it('is idle by default and hands the camera back with null', () => {
    const d = new FrontDoorDirector();
    expect(d.active).toBe(false);
    expect(d.update(0.016, LIVE, 1, 0, [])).toBeNull();
  });

  it('circles slowly over the centre on the title, slower with reduced motion', () => {
    const d = new FrontDoorDirector();
    d.title({ x: 0, y: 0, z: 0 });
    const a = d.update(0.016, LIVE, 1, 0, []);
    const b = d.update(10, LIVE, 1, 0, []);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    const angle = (p: Pose): number => Math.atan2(p.position.x, p.position.z);
    const moved = Math.abs(angle(b as Pose) - angle(a as Pose));
    expect(moved).toBeGreaterThan(0);
    const slow = new FrontDoorDirector();
    slow.setReducedMotion(true);
    slow.title({ x: 0, y: 0, z: 0 });
    const c = slow.update(0.016, LIVE, 1, 0, []) as Pose;
    const e = slow.update(10, LIVE, 1, 0, []) as Pose;
    expect(Math.abs(angle(e) - angle(c))).toBeLessThan(moved);
  });

  it('runs the intro: establishing shot, then a glide that ends on the live camera', () => {
    const d = new FrontDoorDirector();
    const events: DirectorEvent[] = [];
    d.establish({ x: 0, y: 0, z: 0 }, 40);
    d.update(FRONT_DOOR.intro.establish / 2, LIVE, 1, 0, events);
    expect(events).toEqual([]);
    d.update(FRONT_DOOR.intro.establish, LIVE, 1, 0, events);
    expect(events).toEqual(['establishDone']);
    events.length = 0;
    d.glide(2);
    const start = d.update(0.001, LIVE, 1, 0, events) as Pose;
    expect(start.position.y).toBeGreaterThan(50);
    const end = d.update(2, LIVE, 1, 0, events);
    expect(end).toBeNull();
    expect(events).toEqual(['glideDone']);
    expect(d.active).toBe(false);
  });

  it('eases the studio zoom from the body to the face and back on reset', () => {
    const d = new FrontDoorDirector();
    d.studio();
    d.setSubject({ x: 0, y: 0, z: 0 }, 0);
    const body = d.update(1, LIVE, 1, 0, []) as Pose;
    d.setZoom(1);
    const face = d.update(5, LIVE, 1, 0, []) as Pose;
    expect(Math.abs(face.position.z)).toBeLessThan(Math.abs(body.position.z));
    expect(face.target.y).toBeGreaterThan(body.target.y);
    d.setZoom(7);
    expect(d.zoomLevel).toBe(1);
    d.resetView();
    expect(d.zoomLevel).toBe(0);
  });
});
