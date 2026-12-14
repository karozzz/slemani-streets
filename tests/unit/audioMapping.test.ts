import { describe, expect, it } from 'vitest';
import {
  SIREN_MAX_GAIN,
  SIREN_RANGE,
  sirenGain,
  chirpInterval,
  firingFrequency,
  gunDistanceCutoff,
  gunDistanceGain,
  hornInterval,
  impactGain,
  putterDepth,
  roughnessGain,
  rumbleGain,
  skidGain,
  soundDelay,
  throttleCutoff,
} from '../../src/engine/audio/mapping';

describe('firingFrequency', () => {
  it('is rpm/60 * cylinders/2', () => {
    expect(firingFrequency(1200, 4)).toBeCloseTo(40);
    expect(firingFrequency(6000, 4)).toBeCloseTo(200);
    expect(firingFrequency(6000, 6)).toBeCloseTo(300);
    expect(firingFrequency(3000, 8)).toBeCloseTo(200);
  });

  it('never goes negative', () => {
    expect(firingFrequency(-500, 4)).toBe(0);
  });
});

describe('throttleCutoff', () => {
  it('spans about 300 Hz at idle to 2.5 kHz at full throttle', () => {
    expect(throttleCutoff(0)).toBeCloseTo(300);
    expect(throttleCutoff(1)).toBeCloseTo(2500);
  });

  it('rises monotonically and clamps out-of-range input', () => {
    let prev = throttleCutoff(0);
    for (let t = 0.1; t <= 1.0001; t += 0.1) {
      const c = throttleCutoff(t);
      expect(c).toBeGreaterThan(prev);
      prev = c;
    }
    expect(throttleCutoff(-1)).toBeCloseTo(300);
    expect(throttleCutoff(5)).toBeCloseTo(2500);
    expect(throttleCutoff(Number.NaN)).toBeCloseTo(300);
  });
});

describe('putterDepth', () => {
  it('is full at idle and gone by 3000 rpm', () => {
    expect(putterDepth(800)).toBe(1);
    expect(putterDepth(3000)).toBe(0);
    expect(putterDepth(6000)).toBe(0);
  });

  it('fades monotonically in between', () => {
    let prev = putterDepth(1500);
    for (let rpm = 1600; rpm <= 3000; rpm += 100) {
      const d = putterDepth(rpm);
      expect(d).toBeLessThanOrEqual(prev);
      prev = d;
    }
  });
});

describe('roughnessGain', () => {
  it('has a quiet floor and grows with throttle and load', () => {
    expect(roughnessGain(0, 0)).toBeGreaterThan(0);
    expect(roughnessGain(1, 1)).toBeGreaterThan(roughnessGain(1, 0.2));
    expect(roughnessGain(1, 1)).toBeGreaterThan(roughnessGain(0.2, 1));
    expect(roughnessGain(1, 1)).toBeLessThanOrEqual(1);
  });
});

describe('skidGain', () => {
  it('is silent at zero and below the slip threshold', () => {
    expect(skidGain(0)).toBe(0);
    expect(skidGain(0.15)).toBe(0);
  });

  it('is monotone and bounded', () => {
    let prev = 0;
    for (let s = 0; s <= 1.0001; s += 0.05) {
      const g = skidGain(s);
      expect(g).toBeGreaterThanOrEqual(prev);
      expect(g).toBeLessThanOrEqual(1);
      prev = g;
    }
    expect(skidGain(1)).toBeGreaterThan(0.3);
  });
});

describe('impactGain', () => {
  it('is silent for zero strength, audible for light hits, bounded for hard hits', () => {
    expect(impactGain(0)).toBe(0);
    expect(impactGain(0.05)).toBeGreaterThan(0.15);
    expect(impactGain(1)).toBeLessThanOrEqual(1);
    expect(impactGain(10)).toBe(impactGain(1));
  });

  it('increases with strength', () => {
    expect(impactGain(0.8)).toBeGreaterThan(impactGain(0.3));
  });
});

describe('rumbleGain', () => {
  it('scales with speed from silence', () => {
    expect(rumbleGain(0)).toBe(0);
    expect(rumbleGain(1)).toBeGreaterThan(rumbleGain(0.5));
  });
});

describe('hornInterval', () => {
  it('spans 2-9 s at full traffic', () => {
    expect(hornInterval(1, 0)).toBeCloseTo(2);
    expect(hornInterval(1, 0.999999)).toBeCloseTo(9, 3);
  });

  it('stretches as traffic thins and is infinite when off', () => {
    expect(hornInterval(0.3, 0.5)).toBeGreaterThan(hornInterval(1, 0.5));
    expect(hornInterval(0, 0.5)).toBe(Infinity);
    expect(hornInterval(0.01, 0.5)).toBe(Infinity);
  });
});

describe('chirpInterval', () => {
  it('is bounded at full level and infinite when off', () => {
    expect(chirpInterval(1, 0)).toBeCloseTo(1.5);
    expect(chirpInterval(1, 1)).toBeCloseTo(7);
    expect(chirpInterval(0, 0.5)).toBe(Infinity);
  });
});

describe('gunDistanceCutoff', () => {
  it('is 12 kHz at the muzzle and 1.5 kHz at 150 m', () => {
    expect(gunDistanceCutoff(0)).toBeCloseTo(12000);
    expect(gunDistanceCutoff(150)).toBeCloseTo(1500);
  });

  it('falls monotonically and stays clamped outside the range', () => {
    let prev = gunDistanceCutoff(0);
    for (let d = 10; d <= 150; d += 10) {
      const c = gunDistanceCutoff(d);
      expect(c).toBeLessThan(prev);
      prev = c;
    }
    expect(gunDistanceCutoff(-20)).toBeCloseTo(12000);
    expect(gunDistanceCutoff(900)).toBeCloseTo(1500);
    expect(gunDistanceCutoff(Number.NaN)).toBeCloseTo(12000);
  });
});

describe('gunDistanceGain', () => {
  it('is 1 at 0 m and follows 1 / (1 + d / 12)', () => {
    expect(gunDistanceGain(0)).toBe(1);
    expect(gunDistanceGain(12)).toBeCloseTo(0.5);
    expect(gunDistanceGain(36)).toBeCloseTo(0.25);
  });

  it('is silent beyond 400 m and for invalid distances', () => {
    expect(gunDistanceGain(400)).toBeGreaterThan(0);
    expect(gunDistanceGain(400.5)).toBe(0);
    expect(gunDistanceGain(Number.POSITIVE_INFINITY)).toBe(0);
    expect(gunDistanceGain(Number.NaN)).toBe(0);
  });

  it('treats negative distances as zero', () => {
    expect(gunDistanceGain(-5)).toBe(1);
  });
});

describe('soundDelay', () => {
  it('is distance over the speed of sound', () => {
    expect(soundDelay(0)).toBe(0);
    expect(soundDelay(34.3)).toBeCloseTo(0.1);
    expect(soundDelay(68.6)).toBeCloseTo(0.2);
  });

  it('is capped at 0.3 s and zero for invalid input', () => {
    expect(soundDelay(1000)).toBeCloseTo(0.3);
    expect(soundDelay(-3)).toBe(0);
    expect(soundDelay(Number.NaN)).toBe(0);
  });
});

describe('sirenGain', () => {
  it('is loudest close by, falls with distance and is silent from the range on or with no siren', () => {
    expect(sirenGain(0)).toBeCloseTo(SIREN_MAX_GAIN, 10);
    expect(sirenGain(50)).toBeGreaterThan(sirenGain(150));
    expect(sirenGain(SIREN_RANGE)).toBe(0);
    expect(sirenGain(Infinity)).toBe(0);
  });
});
