import { beforeEach, describe, expect, it } from 'vitest';
import { PAD, applyPad, padControls, stick, type PadSnapshot } from '../../src/engine/input/GamepadInput';
import { virtualControls } from '../../src/engine/input/VirtualControls';

function snapshot(pressed: number[], values: Record<number, number> = {}, axes = [0, 0, 0, 0]): PadSnapshot {
  return {
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: values[i] ?? 0 })),
    axes,
  };
}

describe('Xbox controller mapping', () => {
  beforeEach(() => {
    Object.assign(virtualControls, { interact: false, jump: false, lookX: 0, lookY: 0 });
  });

  it('ignores stick drift, still reaches full tilt', () => {
    expect(stick(0.1, 0.05)).toEqual({ x: 0, y: 0 });
    expect(stick(1, 0).x).toBeCloseTo(1);
  });

  it('drives with the triggers and left stick, taps Y once to get out', () => {
    const pad = snapshot([PAD.y], { [PAD.rt]: 0.8, [PAD.lt]: 0.2 }, [-1, 0, 0, 0]);
    const first = applyPad(pad, [], 1 / 60, true, padControls);
    expect(padControls).toMatchObject({ throttle: 0.8, brake: 0.2, steer: -1, fire: true, aim: false });
    expect(virtualControls.interact).toBe(true);
    expect(first.menu).toBeNull();
    virtualControls.interact = false;
    applyPad(
      pad,
      pad.buttons.map((b) => b.pressed),
      1 / 60,
      true,
      padControls,
    );
    expect(virtualControls.interact).toBe(false);
  });

  it('looks with the right stick and moves forward with the left stick pushed up', () => {
    applyPad(snapshot([], {}, [0, -1, 1, 0]), [], 1 / 60, true, padControls);
    expect(padControls.moveY).toBeCloseTo(1);
    expect(virtualControls.lookX).toBeGreaterThan(0);
  });

  it('in menus only Menu and View count, and play controls go idle', () => {
    const r = applyPad(snapshot([PAD.menu, PAD.a], { [PAD.rt]: 1 }), [], 1 / 60, false, padControls);
    expect(r.menu).toBe('pause');
    expect(padControls.throttle).toBe(0);
    expect(virtualControls.jump).toBe(false);
  });
});

describe('pad on foot and look-behind', () => {
  it('walks at part tilt, runs at full tilt, holds look-behind on R3 and cycles the camera on d-pad right', () => {
    Object.assign(virtualControls, { camera: false, toggleView: false });
    applyPad(snapshot([PAD.r3, PAD.right], {}, [0, -0.4, 0, 0]), [], 1 / 60, true, padControls);
    expect(padControls.walk).toBe(true);
    expect(padControls.lookBehind).toBe(true);
    expect(virtualControls.camera).toBe(true);
    applyPad(snapshot([], {}, [0, -1, 0, 0]), [], 1 / 60, true, padControls);
    expect(padControls.walk).toBe(false);
    expect(padControls.lookBehind).toBe(false);
  });
});
