import { describe, expect, it } from 'vitest';
import { weaponDef } from '../../src/content/combat';
import {
  coneDirection,
  damageAt,
  HEAD_FRACTION,
  isHeadshot,
  rayCapsule,
  type V3,
} from '../../src/game/combat/Ballistics';

/** Small deterministic PRNG (mulberry32) so the statistical tests are stable. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3): number => Math.hypot(a.x, a.y, a.z);

describe('coneDirection', () => {
  it('returns the input direction for a 0 degree cone', () => {
    const out = v(9, 9, 9);
    const dir = v(0.6, 0, -0.8);
    expect(coneDirection(dir, 0, rng(1), out)).toBe(out);
    expect(out).toEqual(dir);
  });

  it('stays unit length and inside the cone for assorted axes', () => {
    const rnd = rng(42);
    const axes: V3[] = [v(0, 0, -1), v(1, 0, 0), v(0, 1, 0), v(0, -1, 0), v(0.267, 0.534, 0.802), v(-0.6, 0.64, -0.48)];
    for (const raw of axes) {
      const l = len(raw);
      const dir = v(raw.x / l, raw.y / l, raw.z / l);
      for (const deg of [0.35, 2.2, 5.5, 30]) {
        const cosMax = Math.cos((deg * Math.PI) / 180);
        const out = v(0, 0, 0);
        for (let i = 0; i < 300; i++) {
          coneDirection(dir, deg, rnd, out);
          expect(len(out)).toBeCloseTo(1, 9);
          expect(dot(out, dir)).toBeGreaterThanOrEqual(cosMax - 1e-9);
        }
      }
    }
  });

  it('is uniform over the cap: a quarter of samples fall inside the half-solid-angle radius', () => {
    const rnd = rng(7);
    const dir = v(0, 0, -1);
    const deg = 20;
    const cosMax = Math.cos((deg * Math.PI) / 180);
    const cosHalfArea = 1 - 0.5 * (1 - cosMax);
    const out = v(0, 0, 0);
    let inner = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      coneDirection(dir, deg, rnd, out);
      if (dot(out, dir) >= cosHalfArea) inner++;
    }
    expect(inner / n).toBeGreaterThan(0.46);
    expect(inner / n).toBeLessThan(0.54);
  });

  it('actually uses the cone (not always the centre) and works when out aliases dir', () => {
    const rnd = rng(3);
    const dir = v(0, 0, -1);
    const out = v(0, 0, 0);
    let maxAngleDot = 1;
    for (let i = 0; i < 200; i++) maxAngleDot = Math.min(maxAngleDot, dot(coneDirection(dir, 10, rnd, out), dir));
    expect(maxAngleDot).toBeLessThan(Math.cos((8 * Math.PI) / 180));

    const alias = v(0, 1, 0);
    coneDirection(alias, 10, rnd, alias);
    expect(len(alias)).toBeCloseTo(1, 9);
    expect(alias.y).toBeGreaterThanOrEqual(Math.cos((10 * Math.PI) / 180) - 1e-9);
  });
});

describe('rayCapsule', () => {
  // Body standing on (10, 0, 0): 1.8 m tall, 0.4 m radius.
  const H = 1.8;
  const R = 0.4;
  const fwd = v(1, 0, 0);

  it('hits the side of the cylinder at distance minus radius', () => {
    expect(rayCapsule(v(0, 1, 0), fwd, 50, 10, 0, 0, H, R)).toBeCloseTo(10 - R, 9);
  });

  it('misses to the side, above and below', () => {
    expect(rayCapsule(v(0, 1, 0.5), fwd, 50, 10, 0, 0, H, R)).toBeNull();
    expect(rayCapsule(v(0, 2.5, 0), fwd, 50, 10, 0, 0, H, R)).toBeNull();
    expect(rayCapsule(v(0, -0.5, 0), fwd, 50, 10, 0, 0, H, R)).toBeNull();
  });

  it('grazes inside the radius but not outside', () => {
    expect(rayCapsule(v(0, 1, 0.39), fwd, 50, 10, 0, 0, H, R)).not.toBeNull();
    expect(rayCapsule(v(0, 1, 0.41), fwd, 50, 10, 0, 0, H, R)).toBeNull();
  });

  it('hits the rounded top and bottom caps, not the square corner', () => {
    // Straight down on the head from above.
    expect(rayCapsule(v(10, 5, 0), v(0, -1, 0), 50, 10, 0, 0, H, R)).toBeCloseTo(5 - H, 9);
    // Straight up at the feet from below.
    expect(rayCapsule(v(10, -3, 0), v(0, 1, 0), 50, 10, 0, 0, H, R)).toBeCloseTo(3, 9);
    // Horizontal ray at the very top height at the cap's edge radius: the hemisphere has pulled in there.
    expect(rayCapsule(v(0, H - 0.01, 0.35), fwd, 50, 10, 0, 0, H, R)).toBeNull();
    expect(rayCapsule(v(0, H - 0.01, 0), fwd, 50, 10, 0, 0, H, R)).not.toBeNull();
  });

  it('hits at a slant through the head', () => {
    const dir = v(10, 1.7 - 1.0, 0);
    const l = len(dir);
    const unit = v(dir.x / l, dir.y / l, dir.z / l);
    const t = rayCapsule(v(0, 1, 0), unit, 50, 10, 0, 0, H, R);
    expect(t).not.toBeNull();
    const hitY = 1 + unit.y * (t ?? 0);
    expect(hitY).toBeGreaterThan(1.2);
  });

  it('ignores a body behind the origin', () => {
    expect(rayCapsule(v(20, 1, 0), fwd, 50, 10, 0, 0, H, R)).toBeNull();
  });

  it('respects maxDist', () => {
    expect(rayCapsule(v(0, 1, 0), fwd, 9, 10, 0, 0, H, R)).toBeNull();
    expect(rayCapsule(v(0, 1, 0), fwd, 9.7, 10, 0, 0, H, R)).not.toBeNull();
  });

  it('returns 0 when the ray starts inside the capsule', () => {
    expect(rayCapsule(v(10, 1, 0), fwd, 50, 10, 0, 0, H, R)).toBe(0);
  });

  it('handles rays that run parallel to the axis and diagonal approaches in z', () => {
    expect(rayCapsule(v(10.2, 5, 0), v(0, -1, 0), 50, 10, 0, 0, H, R)).not.toBeNull();
    expect(rayCapsule(v(10.5, 5, 0), v(0, -1, 0), 50, 10, 0, 0, H, R)).toBeNull();
    expect(rayCapsule(v(10, 1, -8), v(0, 0, 1), 50, 10, 0, 0, H, R)).toBeCloseTo(8 - R, 9);
  });

  it('uses the base height of the body', () => {
    expect(rayCapsule(v(0, 101, 0), fwd, 50, 10, 100, 0, H, R)).toBeCloseTo(10 - R, 9);
    expect(rayCapsule(v(0, 1, 0), fwd, 50, 10, 100, 0, H, R)).toBeNull();
  });
});

describe('isHeadshot', () => {
  it('counts the top 14 % of the body as the head', () => {
    const base = 3;
    const h = 1.8;
    const boundary = base + h * (1 - HEAD_FRACTION);
    expect(HEAD_FRACTION).toBe(0.14);
    expect(isHeadshot(boundary + 0.001, base, h)).toBe(true);
    expect(isHeadshot(base + h, base, h)).toBe(true);
    expect(isHeadshot(boundary - 0.001, base, h)).toBe(false);
    expect(isHeadshot(base + 0.9, base, h)).toBe(false);
  });
});

describe('damageAt', () => {
  const rifle = weaponDef('rifle');

  it('is full damage up to falloffStart', () => {
    expect(damageAt(rifle, 0, false)).toBe(rifle.damage);
    expect(damageAt(rifle, rifle.falloffStart, false)).toBe(rifle.damage);
  });

  it('falls linearly to 50 % at range', () => {
    const mid = (rifle.falloffStart + rifle.range) / 2;
    expect(damageAt(rifle, mid, false)).toBeCloseTo(rifle.damage * 0.75, 9);
    expect(damageAt(rifle, rifle.range, false)).toBeCloseTo(rifle.damage * 0.5, 9);
  });

  it('is zero beyond range', () => {
    expect(damageAt(rifle, rifle.range + 0.01, false)).toBe(0);
    expect(damageAt(rifle, rifle.range + 0.01, true)).toBe(0);
  });

  it('multiplies headshots, after falloff', () => {
    expect(damageAt(rifle, 10, true)).toBeCloseTo(rifle.damage * rifle.headMultiplier, 9);
    expect(damageAt(rifle, rifle.range, true)).toBeCloseTo(rifle.damage * 0.5 * rifle.headMultiplier, 9);
    const shotgun = weaponDef('shotgun');
    expect(damageAt(shotgun, 2, true)).toBeCloseTo(shotgun.damage * shotgun.headMultiplier, 9);
  });

  it('never increases with distance', () => {
    let prev = Infinity;
    for (let d = 0; d <= rifle.range; d += 2.5) {
      const dmg = damageAt(rifle, d, false);
      expect(dmg).toBeLessThanOrEqual(prev);
      prev = dmg;
    }
  });
});
