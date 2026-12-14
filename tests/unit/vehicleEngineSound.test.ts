import { describe, expect, it } from 'vitest';
import { engineLevel, growlDrive, overrunPopRate, revShare } from '../../src/engine/audio/EngineSynth';

const IDLE = 850;
const MAX = 6400;

describe('engine sound mappings', () => {
  it('maps rpm to a 0..1 share of the rev range', () => {
    expect(revShare(IDLE, IDLE, MAX)).toBe(0);
    expect(revShare(MAX, IDLE, MAX)).toBe(1);
    expect(revShare(100, IDLE, MAX)).toBe(0);
    expect(revShare(9000, IDLE, MAX)).toBe(1);
  });

  it('pops only off-throttle at high revs', () => {
    expect(overrunPopRate(6000, IDLE, MAX, 1)).toBe(0);
    expect(overrunPopRate(6000, IDLE, MAX, 0.2)).toBe(0);
    expect(overrunPopRate(1200, IDLE, MAX, 0)).toBe(0);
    const high = overrunPopRate(5800, IDLE, MAX, 0);
    expect(high).toBeGreaterThan(3);
    expect(high).toBeLessThanOrEqual(7);
    expect(overrunPopRate(4200, IDLE, MAX, 0)).toBeLessThan(high);
  });

  it('gets louder with revs and throttle but never clips', () => {
    expect(engineLevel(5000, IDLE, MAX, 0)).toBeGreaterThan(engineLevel(1000, IDLE, MAX, 0));
    expect(engineLevel(3000, IDLE, MAX, 1)).toBeGreaterThan(engineLevel(3000, IDLE, MAX, 0));
    expect(engineLevel(MAX, IDLE, MAX, 1)).toBeLessThanOrEqual(0.9);
    expect(engineLevel(IDLE, IDLE, MAX, 0)).toBeGreaterThan(0.3);
  });

  it('growls harder under load', () => {
    expect(growlDrive(1, 1)).toBeGreaterThan(growlDrive(1, 0));
    expect(growlDrive(1, 0)).toBeGreaterThan(growlDrive(0, 1));
    expect(growlDrive(0, 0)).toBeGreaterThan(0);
    expect(growlDrive(Number.NaN, 2)).toBeCloseTo(growlDrive(0, 1));
  });
});
