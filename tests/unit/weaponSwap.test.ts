import { describe, expect, it } from 'vitest';
import { WEAPON_SWAP, WeaponSwapSchema } from '../../src/content/weaponSwap';
import { WeaponSwap, hasGun } from '../../src/game/player/weaponSwap';

const total = WEAPON_SWAP.lowerTime + WEAPON_SWAP.raiseTime;

function runFor(s: WeaponSwap, seconds: number, aiming = false, fps = 120): void {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) s.update(1 / fps, aiming);
}

describe('weapon swap tuning', () => {
  it('validates and totals about 0.3 s', () => {
    expect(() => WeaponSwapSchema.parse(WEAPON_SWAP)).not.toThrow();
    expect(total).toBeCloseTo(0.3, 6);
    expect(WeaponSwapSchema.safeParse({ ...WEAPON_SWAP, aimSpeedUp: 0.5 }).success).toBe(false);
  });
});

describe('WeaponSwap', () => {
  it('is idle by default and shows the current weapon', () => {
    const s = new WeaponSwap();
    expect(s.active).toBe(false);
    expect(s.level).toBe(-1);
    expect(s.shown('pistol')).toBe('pistol');
  });

  it('shows the old gun while lowering, the new gun while raising, and finishes in the configured time', () => {
    const s = new WeaponSwap();
    s.change('pistol', 'rifle');
    expect(s.shown('rifle')).toBe('pistol');
    runFor(s, WEAPON_SWAP.lowerTime * 0.5);
    expect(s.shown('rifle')).toBe('pistol');
    expect(s.level).toBeGreaterThan(0);
    runFor(s, WEAPON_SWAP.lowerTime * 0.5 + 0.02);
    expect(s.shown('rifle')).toBe('rifle');
    runFor(s, WEAPON_SWAP.raiseTime - 0.04);
    expect(s.active).toBe(true);
    runFor(s, 0.05);
    expect(s.active).toBe(false);
    expect(s.level).toBe(-1);
  });

  it('is fully lowered at the switch and rises smoothly from 0', () => {
    const s = new WeaponSwap();
    s.change('smg', 'pistol');
    const first = s.level;
    let peak = 0;
    while (s.shown('pistol') === 'smg') {
      s.update(1 / 240, false);
      peak = Math.max(peak, s.level);
    }
    expect(first).toBe(0);
    expect(peak).toBeGreaterThan(0.99);
    expect(s.level).toBeGreaterThan(0.99);
  });

  it('reaches the end in lower + raise seconds at 60 fps', () => {
    const s = new WeaponSwap();
    s.change('pistol', 'shotgun');
    let t = 0;
    while (s.active && t < 2) {
      s.update(1 / 60, false);
      t += 1 / 60;
    }
    expect(t).toBeGreaterThanOrEqual(total - 1 / 60);
    expect(t).toBeLessThanOrEqual(total + 2 / 60);
  });

  it('finishes faster while aiming', () => {
    const slow = new WeaponSwap();
    const fast = new WeaponSwap();
    slow.change('pistol', 'rifle');
    fast.change('pistol', 'rifle');
    runFor(slow, total / WEAPON_SWAP.aimSpeedUp + 0.03);
    runFor(fast, total / WEAPON_SWAP.aimSpeedUp + 0.03, true);
    expect(slow.active).toBe(true);
    expect(fast.active).toBe(false);
  });

  it('holstering: the gun lowers out, then nothing is shown', () => {
    const s = new WeaponSwap();
    s.change('rifle', 'fists');
    expect(s.shown('fists')).toBe('rifle');
    runFor(s, WEAPON_SWAP.lowerTime + 0.02);
    expect(s.shown('fists')).toBe('fists');
    expect(hasGun(s.shown('fists'))).toBe(false);
    expect(hasGun(null)).toBe(false);
  });

  it('from fists the new gun raises in straight away', () => {
    const s = new WeaponSwap();
    s.change('fists', 'pistol');
    expect(s.shown('pistol')).toBe('pistol');
    expect(s.level).toBeCloseTo(1, 6);
    runFor(s, WEAPON_SWAP.raiseTime + 0.02);
    expect(s.active).toBe(false);
  });

  it('turns around mid-raise from where it is, without a jump', () => {
    const s = new WeaponSwap();
    s.change('pistol', 'smg');
    runFor(s, WEAPON_SWAP.lowerTime + WEAPON_SWAP.raiseTime * 0.4);
    const before = s.level;
    s.change('smg', 'rifle');
    expect(s.level).toBeCloseTo(before, 9);
    expect(s.shown('rifle')).toBe('smg');
    runFor(s, total + 0.05);
    expect(s.active).toBe(false);
  });

  it('retargets mid-lower and cancel clears it', () => {
    const s = new WeaponSwap();
    s.change('pistol', 'smg');
    runFor(s, 0.03);
    s.change('pistol', 'rifle');
    expect(s.shown('rifle')).toBe('pistol');
    s.cancel();
    expect(s.active).toBe(false);
    expect(s.shown('rifle')).toBe('rifle');
  });

  it('stays finite for dt = 0, NaN and huge steps', () => {
    const s = new WeaponSwap();
    s.change('pistol', 'rifle');
    for (const dt of [0, Number.NaN, -1, 100]) {
      s.update(dt, true);
      expect(Number.isFinite(s.level)).toBe(true);
    }
  });
});
