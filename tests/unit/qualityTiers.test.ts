import { describe, expect, it } from 'vitest';
import {
  effectiveTier,
  gpuClass,
  initialTier,
  sharpPhoneTier,
  tierAfterProbe,
  TIERS,
} from '../../src/engine/render/QualityTiers';

describe('quality tiers (handoff §13)', () => {
  it('starts desktops high, phones medium, weak devices low', () => {
    expect(initialTier({ isTouch: false, deviceMemoryGB: 8, hardwareConcurrency: 8, isWebGPU: true })).toBe('high');
    expect(initialTier({ isTouch: true, deviceMemoryGB: 6, hardwareConcurrency: 8, isWebGPU: false })).toBe('medium');
    expect(initialTier({ isTouch: true, deviceMemoryGB: 2, hardwareConcurrency: 4, isWebGPU: false })).toBe('low');
  });

  it('starts mid-range phones low and modest laptops medium', () => {
    expect(initialTier({ isTouch: true, deviceMemoryGB: 4, hardwareConcurrency: 8, isWebGPU: false })).toBe('low');
    expect(initialTier({ isTouch: true, deviceMemoryGB: null, hardwareConcurrency: 4, isWebGPU: false })).toBe('low');
    expect(initialTier({ isTouch: true, deviceMemoryGB: null, hardwareConcurrency: 8, isWebGPU: false })).toBe(
      'medium',
    );
    expect(initialTier({ isTouch: false, deviceMemoryGB: 8, hardwareConcurrency: 4, isWebGPU: false })).toBe('medium');
    expect(initialTier({ isTouch: false, deviceMemoryGB: null, hardwareConcurrency: 12, isWebGPU: false })).toBe(
      'high',
    );
  });

  it('steps down one tier when the probe is under 48 fps', () => {
    expect(tierAfterProbe('high', 59)).toBe('high');
    expect(tierAfterProbe('high', 40)).toBe('medium');
    expect(tierAfterProbe('medium', 20)).toBe('low');
    expect(tierAfterProbe('low', 10)).toBe('low');
  });

  it('matches the pixel-ratio budgets', () => {
    expect(TIERS.high.maxPixelRatio).toBe(1.5);
    expect(TIERS.medium.maxPixelRatio).toBe(1.25);
    expect(TIERS.low.maxPixelRatio).toBe(1);
  });
});

describe('sharp phone graphics', () => {
  it('starts one tier higher, so shadows come back on phones', () => {
    expect(sharpPhoneTier('low')).toBe('medium');
    expect(sharpPhoneTier('medium')).toBe('high');
    expect(sharpPhoneTier('high')).toBe('high');
    expect(TIERS[sharpPhoneTier('low')].shadowMapSize).toBeGreaterThan(0);
  });
});

describe('device signals (GPU table, screen size)', () => {
  const desk = { isTouch: false, deviceMemoryGB: 8, hardwareConcurrency: 8, isWebGPU: false };
  it('classes GPUs conservatively', () => {
    expect(gpuClass('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)')).toBe('weak');
    expect(gpuClass('Google SwiftShader')).toBe('weak');
    expect(gpuClass('Mali-G52 MC2')).toBe('weak');
    expect(gpuClass('Mali-G710')).toBe('unknown');
    expect(gpuClass('Adreno (TM) 506')).toBe('weak');
    expect(gpuClass('Adreno (TM) 740')).toBe('strong');
    expect(gpuClass('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060)')).toBe('strong');
    expect(gpuClass('Apple M2')).toBe('strong');
    expect(gpuClass('Apple GPU')).toBe('unknown');
    expect(gpuClass(null)).toBe('unknown');
  });
  it('a weak GPU costs a tier; a big screen costs one unless the GPU is known strong', () => {
    expect(initialTier({ ...desk, gpu: 'Intel(R) HD Graphics 520' })).toBe('medium');
    expect(initialTier({ ...desk, isTouch: true, gpu: 'Mali-G52' })).toBe('low');
    expect(initialTier({ ...desk, screenPixels: 3840 * 2160 })).toBe('medium');
    expect(initialTier({ ...desk, screenPixels: 3840 * 2160, gpu: 'NVIDIA GeForce RTX 4070' })).toBe('high');
    expect(initialTier({ ...desk, screenPixels: 1920 * 1080 })).toBe('high');
  });
  it('draw distance scales the radii and shadows off clears the map', () => {
    const far = effectiveTier(TIERS.high, { drawDistance: 'far', shadows: 'off' });
    expect(far.chunkRadius).toBe(750);
    expect(far.shadowMapSize).toBe(0);
    expect(effectiveTier(TIERS.medium, { drawDistance: 'normal', shadows: 'auto' })).toEqual(TIERS.medium);
  });
});
