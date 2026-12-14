import { describe, expect, it } from 'vitest';
import {
  PHOTO_LOOK_IDS,
  PHOTO_MODE,
  PhotoLookIdSchema,
  PhotoLookSchema,
  PhotoModeSchema,
  lookGrade,
} from '../../src/content/photoMode';
import { PhotoCamera, newPhotoPose, photoFileName, wrapAngle } from '../../src/game/features/photoCamera';

const DEG = Math.PI / 180;
const flat = (): number => 0;
const player = { x: 10, y: 1.6, z: -5 };

describe('photo mode tuning', () => {
  it('parses and rejects an inverted range', () => {
    expect(PHOTO_MODE.distance.min).toBeLessThan(PHOTO_MODE.distance.max);
    expect(() => PhotoModeSchema.parse({ ...PHOTO_MODE, fovDeg: { min: 90, max: 20, initial: 50 } })).toThrow();
  });
});

describe('PhotoCamera', () => {
  it('clamps pitch to -80..+80 degrees', () => {
    const c = new PhotoCamera();
    c.rotate(0, 10);
    expect(c.pitch).toBeCloseTo(80 * DEG, 6);
    c.rotate(0, -20);
    expect(c.pitch).toBeCloseTo(-80 * DEG, 6);
  });

  it('wraps yaw instead of clamping it', () => {
    const c = new PhotoCamera();
    c.rotate(Math.PI * 3, 0);
    expect(Math.abs(c.yaw)).toBeCloseTo(Math.PI, 5);
    expect(wrapAngle(-Math.PI * 2.5)).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('clamps distance to 1.2..20 m and ignores bad factors', () => {
    const c = new PhotoCamera();
    c.zoom(1000);
    expect(c.distance).toBe(20);
    c.zoom(0.0001);
    expect(c.distance).toBe(1.2);
    c.zoom(Number.NaN);
    c.zoom(-2);
    expect(c.distance).toBe(1.2);
  });

  it('clamps fov to 20..90 and roll to +-30 degrees', () => {
    const c = new PhotoCamera();
    c.setFov(5);
    expect(c.fovDeg).toBe(20);
    c.setFov(200);
    expect(c.fovDeg).toBe(90);
    c.setRoll(2);
    expect(c.roll).toBeCloseTo(30 * DEG, 6);
    c.setRoll(-2);
    expect(c.roll).toBeCloseTo(-30 * DEG, 6);
  });

  it('places the camera on a sphere around the focus point', () => {
    const c = new PhotoCamera();
    c.yaw = 0.7;
    c.pitch = 0.3;
    c.distance = 6;
    const p = c.pose(player, flat, newPhotoPose());
    expect(Math.hypot(p.x - p.targetX, p.y - p.targetY, p.z - p.targetZ)).toBeCloseTo(6, 6);
    expect(p.targetX).toBe(player.x);
    expect(p.targetY).toBe(player.y);
    expect(p.y).toBeGreaterThan(player.y);
  });

  it('with zero yaw the camera sits on +z of the focus and looks toward -z', () => {
    const c = new PhotoCamera();
    c.yaw = 0;
    c.pitch = 0;
    c.distance = 5;
    const p = c.pose(player, flat, newPhotoPose());
    expect(p.x).toBeCloseTo(player.x, 6);
    expect(p.z).toBeCloseTo(player.z + 5, 6);
  });

  it('pans relative to the view yaw and never further than 8 m from the player', () => {
    const c = new PhotoCamera();
    c.yaw = 0;
    c.pan(0, 1, 1);
    expect(c.panZ).toBeLessThan(0);
    expect(c.panX).toBeCloseTo(0, 6);
    const d = new PhotoCamera();
    d.yaw = Math.PI / 2;
    d.pan(0, 1, 1);
    expect(d.panX).toBeLessThan(0);
    expect(d.panZ).toBeCloseTo(0, 6);
    for (let i = 0; i < 100; i++) c.pan(1, 1, 0.5);
    expect(Math.hypot(c.panX, c.panZ)).toBeCloseTo(PHOTO_MODE.panMax, 6);
  });

  it('stays at least 0.3 m above the ground', () => {
    const c = new PhotoCamera();
    c.pitch = -80 * DEG;
    c.distance = 10;
    const p = c.pose(player, () => 1.0, newPhotoPose());
    expect(p.y).toBeCloseTo(1.3, 6);
    const hill = c.pose(player, (x) => x * 0.1, newPhotoPose());
    expect(hill.y).toBeGreaterThanOrEqual(hill.x * 0.1 + 0.3 - 1e-9);
  });

  it('falls back to the focus height when there is no ground data', () => {
    const c = new PhotoCamera();
    c.pitch = -80 * DEG;
    c.distance = 10;
    const p = c.pose(player, () => null, newPhotoPose());
    expect(p.y).toBeCloseTo(player.y + 0.3, 6);
  });

  it('reset reproduces the current camera and clamps out-of-range views', () => {
    const c = new PhotoCamera();
    c.reset(player, { x: player.x + 3, y: player.y + 1, z: player.z + 4 }, 70);
    const p = c.pose(player, flat, newPhotoPose());
    expect(p.x).toBeCloseTo(player.x + 3, 5);
    expect(p.y).toBeCloseTo(player.y + 1, 5);
    expect(p.z).toBeCloseTo(player.z + 4, 5);
    expect(p.fovDeg).toBe(70);
    c.reset(player, { x: player.x, y: player.y + 100, z: player.z }, 5);
    expect(c.distance).toBe(20);
    expect(c.pitch).toBeCloseTo(80 * DEG, 6);
    expect(c.fovDeg).toBe(20);
    c.reset(player, player, 50);
    expect(c.distance).toBe(PHOTO_MODE.distance.initial);
  });
});

describe('photoFileName', () => {
  it('formats slemani-streets-yyyymmdd-hhmmss.png', () => {
    expect(photoFileName(new Date(2026, 9, 11, 7, 5, 9))).toBe('slemani-streets-20261011-070509.png');
  });
});

describe('photo camera limits', () => {
  it('keeps the camera within maxFromPlayer even when panned and zoomed out', () => {
    const c = new PhotoCamera();
    c.zoom(1000);
    for (let i = 0; i < 100; i++) c.pan(1, 1, 1);
    const p = c.pose(player, flat, newPhotoPose());
    const far = Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z);
    expect(far).toBeLessThanOrEqual(PHOTO_MODE.maxFromPlayer + 1e-6);
  });

  it('pulls the camera in front of a wall the ray hits', () => {
    const c = new PhotoCamera();
    c.zoom(1000);
    const hits: number[] = [];
    const p = c.pose(
      player,
      () => -100,
      newPhotoPose(),
      (_from, _dir, max) => {
        hits.push(max);
        return 5;
      },
    );
    const d = Math.hypot(p.x - p.targetX, p.y - p.targetY, p.z - p.targetZ);
    expect(d).toBeCloseTo(5 - PHOTO_MODE.wallMargin, 5);
    expect(hits.length).toBeGreaterThan(0);
  });

  it('stops a pan at a wall between the player and the focus', () => {
    const c = new PhotoCamera();
    c.pan(0, 1, 2);
    const p = c.pose(player, flat, newPhotoPose(), (from) => (from === player ? 3 : null));
    expect(Math.hypot(p.targetX - player.x, p.targetZ - player.z)).toBeCloseTo(3 - PHOTO_MODE.wallMargin, 5);
  });
});

describe('photo looks', () => {
  it('parses every preset and rejects a bad one', () => {
    for (const id of PHOTO_LOOK_IDS) expect(PhotoLookSchema.safeParse(PHOTO_MODE.looks[id]).success).toBe(true);
    expect(PhotoLookSchema.safeParse({ ...PHOTO_MODE.looks.none, saturation: -1 }).success).toBe(false);
    expect(PhotoLookIdSchema.safeParse('sepia').success).toBe(false);
  });

  it('applies a look on top of the base grade', () => {
    const base = {
      contrast: 1.1,
      saturation: 0.9,
      shadowTint: [1, 1, 1] as const,
      highlightTint: [1, 1, 0.9] as const,
      lift: 0.01,
    };
    expect(lookGrade(base, PHOTO_MODE.looks.none)).toEqual(base);
    expect(lookGrade(base, PHOTO_MODE.looks.mono).saturation).toBe(0);
  });
});
