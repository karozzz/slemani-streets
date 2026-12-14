import { describe, expect, it } from 'vitest';
import { WEAPON_WHEEL } from '../../src/content/weaponWheel';
import { WHEEL_WEAPONS, accumulatePointer, wheelSegment } from '../../src/game/combat/weaponWheel';
import { PAD, applyPad, padControls, type PadSnapshot } from '../../src/engine/input/GamepadInput';
import { virtualControls } from '../../src/engine/input/VirtualControls';

const DZ = WEAPON_WHEEL.deadZone;

describe('weapon wheel segments', () => {
  it('puts fists at the top and the guns clockwise in slot order', () => {
    expect(WHEEL_WEAPONS).toEqual(['fists', 'pistol', 'smg', 'shotgun', 'rifle']);
  });

  it('maps screen directions (y down) to segments clockwise from the top', () => {
    const n = 5;
    const at = (deg: number): number => {
      const a = (deg * Math.PI) / 180;
      return wheelSegment(Math.sin(a), -Math.cos(a), n, DZ);
    };
    expect(at(0)).toBe(0);
    expect(at(72)).toBe(1);
    expect(at(144)).toBe(2);
    expect(at(216)).toBe(3);
    expect(at(288)).toBe(4);
    // Segment edges sit half a segment either side of each centre.
    expect(at(35)).toBe(0);
    expect(at(37)).toBe(1);
  });

  it('wraps around: just left of the top is still the top segment', () => {
    expect(wheelSegment(-0.05, -1, 5, DZ)).toBe(0);
    expect(wheelSegment(-0.9, -0.5, 5, DZ)).toBe(4);
  });

  it('points at nothing inside the dead zone or for a broken direction', () => {
    expect(wheelSegment(0, 0, 5, DZ)).toBe(-1);
    expect(wheelSegment(DZ * 0.9, 0, 5, DZ)).toBe(-1);
    expect(wheelSegment(DZ * 1.1, 0, 5, DZ)).toBe(1);
    expect(wheelSegment(Number.NaN, 1, 5, DZ)).toBe(-1);
    expect(wheelSegment(1, 0, 0, DZ)).toBe(-1);
  });

  it('keeps the accumulated mouse direction on the rim, so turning back toward the centre is quick', () => {
    let at = { x: 0, y: 0 };
    at = accumulatePointer(at, 1000, 0, 140);
    expect(at).toEqual({ x: 140, y: 0 });
    at = accumulatePointer(at, -130, 0, 140);
    expect(wheelSegment(at.x / 140, at.y / 140, 5, DZ)).toBe(-1);
  });
});

function pad(pressed: number[], axes = [0, 0, 0, 0]): PadSnapshot {
  return { buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 })), axes };
}

describe('controller RB: tap steps the weapon, hold opens the wheel', () => {
  it('steps to the next weapon on a short tap, on release', () => {
    Object.assign(padControls, { shoulderHeld: 0, wheel: false });
    virtualControls.weaponNext = false;
    applyPad(pad([PAD.rb]), [], 0.05, true, padControls, 0.2);
    expect(virtualControls.weaponNext).toBe(false);
    const prev = pad([PAD.rb]).buttons.map((b) => b.pressed);
    applyPad(pad([]), prev, 0.05, true, padControls, 0.2);
    expect(virtualControls.weaponNext).toBe(true);
    expect(padControls.wheel).toBe(false);
  });

  it('opens the wheel once held, points with the right stick instead of looking, B cancels', () => {
    Object.assign(padControls, { shoulderHeld: 0, wheel: false, wheelCancel: false });
    Object.assign(virtualControls, { weaponNext: false, lookX: 0, crouch: false });
    const held = pad([PAD.rb]).buttons.map((b) => b.pressed);
    applyPad(pad([PAD.rb]), [], 0.15, true, padControls, 0.2);
    applyPad(pad([PAD.rb], [0, 0, 1, 0]), held, 0.1, true, padControls, 0.2);
    expect(padControls.wheel).toBe(true);
    expect(padControls.wheelX).toBeGreaterThan(0.5);
    expect(virtualControls.lookX).toBe(0);
    applyPad(pad([PAD.rb, PAD.b]), held, 0.016, true, padControls, 0.2);
    expect(padControls.wheelCancel).toBe(true);
    expect(virtualControls.crouch).toBe(false);
    applyPad(pad([]), held, 0.016, true, padControls, 0.2);
    expect(padControls.wheel).toBe(false);
    expect(virtualControls.weaponNext).toBe(false);
  });
});
