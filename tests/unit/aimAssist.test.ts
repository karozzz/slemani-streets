import { describe, expect, it } from 'vitest';
import { AIM_TUNING } from '../../src/content/combat';
import { aimAssist, type AimAssistResult } from '../../src/game/combat/aimAssist';

const out = (): AimAssistResult => ({ dYaw: 0, dPitch: 0, lookScale: 1, target: -1 });
const eye = { x: 0, y: 1.6, z: 0 };
const t = AIM_TUNING.assist;

describe('soft aim assist', () => {
  it('pulls toward a hostile just off the crosshair and slows the look on it', () => {
    // Target 30 m north (yaw 0), 2° to the side.
    const side = Math.tan((2 * Math.PI) / 180) * 30;
    const r = aimAssist(eye, 0, 0, [{ x: -side, y: 1.6, z: -30 }], 1 / 60, t, out());
    expect(r.target).toBe(0);
    expect(r.dYaw).toBeGreaterThan(0);
    expect(r.dYaw).toBeLessThan((2 * Math.PI) / 180);
    expect(r.lookScale).toBe(t.slowScale);
  });

  it('ignores targets outside the cone, out of range or behind', () => {
    expect(aimAssist(eye, 0, 0, [{ x: 30, y: 1.6, z: -30 }], 1 / 60, t, out()).target).toBe(-1);
    expect(aimAssist(eye, 0, 0, [{ x: 0, y: 1.6, z: -(t.range + 5) }], 1 / 60, t, out()).target).toBe(-1);
    expect(aimAssist(eye, 0, 0, [{ x: 0, y: 1.6, z: 30 }], 1 / 60, t, out()).target).toBe(-1);
  });

  it('picks the target nearest the crosshair and wraps yaw across ±π', () => {
    const r = aimAssist(
      eye,
      Math.PI - 0.01,
      0,
      [
        { x: 1, y: 1.6, z: 30 },
        { x: 0.2, y: 1.6, z: 30 },
      ],
      1 / 60,
      t,
      out(),
    );
    expect(r.target).toBe(1);
    expect(Math.abs(r.dYaw)).toBeLessThan(0.05);
  });

  it('never moves the view without a target', () => {
    expect(aimAssist(eye, 0.3, -0.1, [], 1 / 60, t, out())).toEqual({ dYaw: 0, dPitch: 0, lookScale: 1, target: -1 });
  });
});
