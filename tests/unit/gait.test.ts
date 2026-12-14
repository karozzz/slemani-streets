import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AIM_ARM_L,
  AIM_ARM_R,
  AIM_YAW_L,
  ANIMAL_LIE_FRONT,
  ANIMAL_LIE_HIND,
  ANIMAL_SIT_HIND,
  ANIMAL_SIT_PITCH,
  SIT_ARM,
  SIT_KNEE_Y,
  SIT_THIGH,
  shinFold,
  COLLAPSE_ARM,
  COLLAPSE_HEM,
  COLLAPSE_LEG,
  HANDS_UP_ARM,
  legAngle,
  tailAngle,
  ANIMAL_SIT_TAIL,
  ANIMAL_LIE_TAIL,
  armYaw,
  HIP_HEIGHT,
  LEG_SWING,
  armAngle,
  decodeGait,
  encodeGait,
  gaitAmp,
  gaitStride,
} from '../../src/game/world/CrowdMaterial';

const SPEEDS = [0.85, 1.2, 1.6, 3.2, 4.2, 6.8];

/** Metres a planted foot sweeps back relative to the body in one cycle: two steps, each from +θ to −θ about the hip. */
function plantedFootTravel(amp: number, hip: number): number {
  const theta = LEG_SWING * amp;
  return 2 * (hip * Math.sin(theta) - hip * Math.sin(-theta));
}

describe('gait helpers', () => {
  it('exports the shader leg swing as 0.55 rad per unit of amplitude', () => {
    expect(LEG_SWING).toBe(0.55);
    expect(HIP_HEIGHT).toBe(0.92);
  });

  it('makes the shader use the exported leg swing and no literal copy', () => {
    const src = readFileSync(new URL('../../src/game/world/CrowdMaterial.ts', import.meta.url), 'utf8');
    expect(src).toContain('swing.mul(LEG_SWING)');
    expect(src).toContain('swing.mul(-LEG_SWING)');
    expect(src).not.toMatch(/swing\.mul\(-?0\.55\)/);
  });

  it('gives a rising, clamped amplitude', () => {
    expect(gaitAmp(0)).toBeCloseTo(0.2 / LEG_SWING);
    expect(gaitAmp(1.2)).toBeCloseTo((0.2 + 0.13 * 1.2) / LEG_SWING);
    expect(gaitAmp(100)).toBe(1.6);
    expect(gaitAmp(-5)).toBe(0);
    for (let i = 1; i < SPEEDS.length; i++) {
      expect(gaitAmp(SPEEDS[i] as number)).toBeGreaterThanOrEqual(gaitAmp(SPEEDS[i - 1] as number));
    }
  });

  it('matches the stride to the planted foot travel within 10 percent (no sliding)', () => {
    for (const v of SPEEDS) {
      const amp = gaitAmp(v);
      const stride = gaitStride(amp, HIP_HEIGHT);
      expect(Math.abs(stride - plantedFootTravel(amp, HIP_HEIGHT)) / stride).toBeLessThan(0.1);
    }
  });

  it('gives human-sized strides at walking, jogging and running speeds', () => {
    // Cycle length (two steps): about 1.3-1.5 m walking, 2.2-3 m jogging, up to 3 m running.
    expect(gaitStride(gaitAmp(1.2), HIP_HEIGHT)).toBeGreaterThan(1.15);
    expect(gaitStride(gaitAmp(1.2), HIP_HEIGHT)).toBeLessThan(1.6);
    expect(gaitStride(gaitAmp(4.2), HIP_HEIGHT)).toBeGreaterThan(2.2);
    expect(gaitStride(gaitAmp(4.2), HIP_HEIGHT)).toBeLessThan(3.1);
    expect(gaitStride(gaitAmp(6.8), HIP_HEIGHT)).toBeLessThan(3.1);
  });

  it('advances exactly one cycle per stride of travel', () => {
    for (const v of [1.2, 4.2, 6.8]) {
      const amp = gaitAmp(v);
      const stride = gaitStride(amp, HIP_HEIGHT);
      const phasePerMetre = (2 * Math.PI) / stride;
      expect(phasePerMetre * stride).toBeCloseTo(2 * Math.PI, 12);
      // Integrating the per-step phase advance over one stride of travel gives one full cycle.
      const dt = 1 / 60;
      let phase = 0;
      let travelled = 0;
      while (travelled < stride) {
        phase += ((v * dt) / stride) * 2 * Math.PI;
        travelled += v * dt;
      }
      expect(phase / (2 * Math.PI)).toBeCloseTo(travelled / stride, 9);
      expect(travelled / stride).toBeGreaterThanOrEqual(1);
      expect(travelled / stride).toBeLessThan(1 + (v * dt) / stride + 1e-9);
    }
  });

  it('scales the stride with leg length so children do not slide either', () => {
    const child = (HIP_HEIGHT * 0.95) / 1.4;
    const amp = gaitAmp(1.0);
    expect(gaitStride(amp, child)).toBeLessThan(gaitStride(amp, HIP_HEIGHT));
    expect(gaitStride(amp, child) / gaitStride(amp, HIP_HEIGHT)).toBeCloseTo(child / HIP_HEIGHT, 12);
  });

  it('encodes a plain gait amplitude unchanged', () => {
    expect(encodeGait(gaitAmp(1.2), 'none')).toBeCloseTo(gaitAmp(1.2));
  });

  it('keeps walking amplitudes exact and clamped when not aiming', () => {
    expect(encodeGait(0, 'none')).toBe(0);
    expect(encodeGait(1.3, 'none')).toBe(1.3);
    expect(encodeGait(1.3, 'none', 0.4)).toBe(1.3);
    expect(encodeGait(50, 'none')).toBe(9);
    expect(encodeGait(-2, 'none')).toBe(0);
    expect(decodeGait(0.7)).toEqual({ pose: 'none', amp: Math.fround(0.7), weight: 0 });
  });

  it('round-trips pose, amplitude and aim weight through the gait channel', () => {
    for (const pose of ['oneHand', 'twoHands'] as const) {
      for (let steps = 0; steps <= 16; steps++) {
        for (const amp of [0, 0.2, 0.55, 1, 1.3, 1.6, 4.5, 8.99]) {
          const z = Math.fround(encodeGait(amp, pose, steps / 16));
          expect(z).toBeLessThan(-0.5);
          const d = decodeGait(z);
          expect(d.pose).toBe(pose);
          expect(d.weight).toBeCloseTo(steps / 16, 12);
          expect(d.amp).toBeCloseTo(amp, 3);
        }
      }
    }
  });

  it('defaults the aim weight to 1 and clamps it into 0..1', () => {
    expect(decodeGait(encodeGait(0.5, 'oneHand')).weight).toBe(1);
    expect(decodeGait(encodeGait(0.5, 'twoHands', 3)).weight).toBe(1);
    expect(decodeGait(encodeGait(0.5, 'twoHands', -2)).weight).toBe(0);
    expect(decodeGait(encodeGait(0.5, 'oneHand', 0.5)).weight).toBe(0.5);
  });

  it('blends the arms from the walk swing to the aim raise by the weight', () => {
    const swing = 0.8;
    const walkR = swing * 0.45;
    const walkL = swing * -0.45;
    const at = (pose: 'oneHand' | 'twoHands', w: number) => decodeGait(encodeGait(1, pose, w));
    expect(armAngle(at('oneHand', 0), 4, swing)).toBeCloseTo(walkR, 12);
    expect(armAngle(at('oneHand', 1), 4, swing)).toBeCloseTo(AIM_ARM_R, 12);
    expect(armAngle(at('oneHand', 0.5), 4, swing)).toBeCloseTo((walkR + AIM_ARM_R) / 2, 12);
    expect(armAngle(at('oneHand', 1), 3, swing)).toBeCloseTo(walkL, 12);
    expect(armAngle(at('twoHands', 1), 3, swing)).toBeCloseTo(AIM_ARM_L, 12);
    let prev = -Infinity;
    for (let s = 0; s <= 16; s++) {
      const a = armAngle(at('twoHands', s / 16), 4, 0);
      expect(a).toBeGreaterThanOrEqual(prev);
      prev = a;
    }
  });

  it('turns only the left arm inward in the two-hand pose, by the aim weight', () => {
    const at = (pose: 'oneHand' | 'twoHands', w: number) => decodeGait(encodeGait(1, pose, w));
    expect(armYaw(at('twoHands', 1), 3)).toBeCloseTo(AIM_YAW_L, 12);
    expect(armYaw(at('twoHands', 0.5), 3)).toBeCloseTo(AIM_YAW_L / 2, 12);
    expect(armYaw(at('twoHands', 1), 4)).toBe(0);
    expect(armYaw(at('oneHand', 1), 3)).toBe(0);
    expect(armYaw(decodeGait(0.5), 3)).toBe(0);
  });

  it('round-trips the hands-up and collapse poses exactly like the aim poses', () => {
    for (const pose of ['handsUp', 'collapse'] as const) {
      for (let steps = 0; steps <= 16; steps++) {
        for (const amp of [0, 0.05, 0.2, 1, 1.6, 8.99]) {
          const z = Math.fround(encodeGait(amp, pose, steps / 16));
          expect(z).toBeLessThan(-2500);
          const d = decodeGait(z);
          expect(d.pose).toBe(pose);
          expect(d.weight).toBeCloseTo(steps / 16, 12);
          expect(d.amp).toBeCloseTo(amp, 2);
        }
      }
    }
  });

  it('round-trips the sit and animal rest poses and keeps every pose code distinct', () => {
    for (const pose of ['sit', 'animalSit', 'animalLie'] as const) {
      for (let steps = 0; steps <= 16; steps++) {
        for (const amp of [0, 0.05, 1, 8.99]) {
          const d = decodeGait(Math.fround(encodeGait(amp, pose, steps / 16)));
          expect(d.pose).toBe(pose);
          expect(d.weight).toBeCloseTo(steps / 16, 12);
          expect(d.amp).toBeCloseTo(amp, 2);
        }
      }
    }
    expect(encodeGait(0, 'sit', 1)).toBeCloseTo(-5160, 9);
    expect(encodeGait(0, 'animalSit', 1)).toBeCloseTo(-6160, 9);
    expect(encodeGait(0, 'animalLie', 1)).toBeCloseTo(-7160, 9);
    expect(decodeGait(encodeGait(0, 'collapse', 1)).pose).toBe('collapse');
  });

  it('folds the thighs level and the shins down for a seated person, only below the knee', () => {
    const sit = decodeGait(encodeGait(0, 'sit', 1));
    expect(legAngle(sit, 1, 0.5)).toBeCloseTo(SIT_THIGH, 12);
    expect(legAngle(sit, 2, 0.5)).toBeCloseTo(SIT_THIGH, 12);
    expect(shinFold(sit, 0.1)).toBeCloseTo(-SIT_THIGH, 12);
    expect(shinFold(sit, 0.9)).toBeCloseTo(0, 12);
    expect(shinFold(sit, SIT_KNEE_Y)).toBeCloseTo(-SIT_THIGH / 2, 6);
    expect(shinFold(decodeGait(encodeGait(0, 'collapse', 1)), 0.1)).toBe(0);
    expect(shinFold(decodeGait(0.4), 0.1)).toBe(0);
    expect(armAngle(sit, 3, 0)).toBeCloseTo(SIT_ARM, 12);
  });

  it('turns the front legs of a sitting animal against the pitch and folds its hind legs', () => {
    const sit = decodeGait(encodeGait(0, 'animalSit', 1));
    expect(legAngle(sit, 1, 0)).toBeCloseTo(-ANIMAL_SIT_PITCH, 12);
    expect(armAngle(sit, 4, 0)).toBeCloseTo(ANIMAL_SIT_HIND, 12);
    const lie = decodeGait(encodeGait(0, 'animalLie', 1));
    expect(legAngle(lie, 2, 0)).toBeCloseTo(ANIMAL_LIE_FRONT, 12);
    expect(armAngle(lie, 3, 0)).toBeCloseTo(ANIMAL_LIE_HIND, 12);
  });

  it('eases the tail from its wag to the resting tail of a sitting or lying animal', () => {
    expect(tailAngle(decodeGait(encodeGait(0, 'animalSit', 1)), 0.3)).toBeCloseTo(ANIMAL_SIT_TAIL, 12);
    expect(tailAngle(decodeGait(encodeGait(0, 'animalLie', 1)), 0.3)).toBeCloseTo(ANIMAL_LIE_TAIL, 12);
    expect(tailAngle(decodeGait(0.4), 0.3)).toBe(0.3);
    expect(ANIMAL_SIT_TAIL).toBeGreaterThan(-ANIMAL_SIT_PITCH);
  });

  it('keeps the existing codes decoding unchanged next to the new poses', () => {
    expect(decodeGait(encodeGait(1.3, 'oneHand', 0.5)).pose).toBe('oneHand');
    expect(decodeGait(encodeGait(1.3, 'twoHands', 1)).pose).toBe('twoHands');
    expect(encodeGait(1.3, 'none')).toBe(1.3);
    expect(encodeGait(0.7, 'oneHand', 1)).toBeCloseTo(-(1000 + 160 + 0.7), 9);
    expect(encodeGait(0.7, 'twoHands', 1)).toBeCloseTo(-(2000 + 160 + 0.7), 9);
    const all = ['oneHand', 'twoHands', 'handsUp', 'collapse', 'sit', 'animalSit', 'animalLie'] as const;
    const codes = new Set(all.map((pose) => encodeGait(0, pose, 1)));
    expect(codes.size).toBe(7);
  });

  it('raises both arms overhead for hands up and lets them hang for a collapse', () => {
    const up = (w: number) => decodeGait(encodeGait(0, 'handsUp', w));
    expect(armAngle(up(1), 3, 0.5)).toBeCloseTo(HANDS_UP_ARM, 12);
    expect(armAngle(up(1), 4, 0.5)).toBeCloseTo(HANDS_UP_ARM, 12);
    expect(armAngle(up(0), 4, 0.5)).toBeCloseTo(0.5 * 0.45, 12);
    expect(armAngle(up(0.5), 3, 0)).toBeCloseTo(HANDS_UP_ARM / 2, 12);
    const down = decodeGait(encodeGait(0, 'collapse', 1));
    expect(armAngle(down, 3, 0.5)).toBeCloseTo(COLLAPSE_ARM, 12);
    expect(armAngle(down, 4, 0.5)).toBeCloseTo(COLLAPSE_ARM, 12);
    expect(armYaw(up(1), 3)).toBe(0);
  });

  it('folds the legs and hem forward only in a collapse', () => {
    const c = (w: number) => decodeGait(encodeGait(0, 'collapse', w));
    expect(legAngle(c(1), 1, 0.4)).toBeCloseTo(COLLAPSE_LEG, 12);
    expect(legAngle(c(1), 2, 0.4)).toBeCloseTo(COLLAPSE_LEG, 12);
    expect(legAngle(c(1), 5, 0.4)).toBeCloseTo(COLLAPSE_HEM, 12);
    expect(legAngle(c(0), 1, 0.4)).toBeCloseTo(0.4 * LEG_SWING, 12);
    expect(legAngle(c(0.5), 2, 0)).toBeCloseTo(COLLAPSE_LEG / 2, 12);
    expect(legAngle(decodeGait(encodeGait(1, 'handsUp', 1)), 1, 0.4)).toBeCloseTo(0.4 * LEG_SWING, 12);
    expect(legAngle(decodeGait(0.5), 2, 0.4)).toBeCloseTo(-0.4 * LEG_SWING, 12);
  });

  it('makes the shader use the exported pose constants and no literal copies', () => {
    const src = readFileSync(new URL('../../src/game/world/CrowdMaterial.ts', import.meta.url), 'utf8');
    for (const name of ['HANDS_UP_ARM', 'COLLAPSE_ARM', 'COLLAPSE_LEG', 'COLLAPSE_HEM']) {
      expect(src).toContain(`float(${name})`);
    }
    expect(src).toContain('greaterThan(UP_SPLIT)');
    expect(src).toContain('greaterThan(COLLAPSE_SPLIT)');
    for (const name of [
      'SIT_ARM',
      'SIT_THIGH',
      'ANIMAL_SIT_FRONT',
      'ANIMAL_SIT_HIND',
      'ANIMAL_LIE_FRONT',
      'ANIMAL_LIE_HIND',
    ]) {
      expect(src).toContain(`float(${name})`);
    }
  });
});

/** Float32 value `ulps` units in the last place away from `x` (negative: towards zero for positive x). */
function nudge(x: number, ulps: number): number {
  const buf = new Float32Array([x]);
  const bits = new Int32Array(buf.buffer);
  bits[0] = (bits[0] as number) + ulps;
  return buf[0] as number;
}

const POSE_FAMILIES = ['oneHand', 'twoHands', 'handsUp', 'collapse', 'sit', 'animalSit', 'animalLie'] as const;

/**
 * The shader's decode of the gait channel, step for step in float32 (`CrowdMaterial` position node). Its select
 * chain is written out independently here; `divErr` models GPU division, which is only accurate to a few ULP (WGSL
 * and GLSL ES allow 2.5): the quotient is pushed that many ULP down.
 */
function shaderDecode(z: number, divErr: number): { pose: string; amp: number; weight: number } {
  const f = Math.fround;
  const zz = f(z);
  const aiming = zz < -0.5;
  const v = f(-zz);
  const isLie = v > 6500;
  const isASit = v > 5500 && !isLie;
  const isSit = v > 4500 && v <= 5500;
  const isCollapse = v > 3500 && v <= 4500;
  const isUp = v > 2500 && v <= 3500;
  const twoHands = v > 1500 && v <= 2500;
  const [pose, base] = isLie
    ? ['animalLie', 7000]
    : isASit
      ? ['animalSit', 6000]
      : isSit
        ? ['sit', 5000]
        : isCollapse
          ? ['collapse', 4000]
          : isUp
            ? ['handsUp', 3000]
            : twoHands
              ? ['twoHands', 2000]
              : ['oneHand', 1000];
  const rem = aiming ? f(v - base) : 0;
  const steps = Math.floor(nudge(f(f(rem + 0.5) / 10), -divErr));
  const weight = aiming ? f(steps / 16) : 0;
  const amp = aiming ? f(rem - f(steps * 10)) : zz;
  return { pose: aiming ? pose : 'none', amp, weight };
}

describe('gait channel: shader decode mirrors decodeGait', () => {
  const cases: { pose: (typeof POSE_FAMILIES)[number] | 'none'; amp: number; steps: number }[] = [];
  for (const pose of ['none', ...POSE_FAMILIES] as const) {
    for (const amp of [0, 0.5, 9]) for (const steps of [0, 8, 16]) cases.push({ pose, amp, steps });
  }

  it.each(cases)('$pose amp $amp steps $steps', ({ pose, amp, steps }) => {
    const z = Math.fround(encodeGait(amp, pose, steps / 16));
    const cpu = decodeGait(z);
    expect(cpu.pose).toBe(pose);
    expect(cpu.amp).toBeCloseTo(amp, 3);
    expect(cpu.weight).toBe(pose === 'none' ? 0 : steps / 16);
    for (const divErr of [0, 1, 3]) {
      const gpu = shaderDecode(z, divErr);
      expect(gpu.pose).toBe(cpu.pose);
      expect(gpu.weight).toBe(cpu.weight);
      expect(gpu.amp).toBeCloseTo(cpu.amp, 3);
      // A wrong steps digit would leave an amplitude of 10 or more: limbs flailing.
      expect(gpu.amp).toBeLessThanOrEqual(9.001);
    }
  });

  it('keeps the largest code (animal lie, amp 9, full weight) exact enough in float32', () => {
    const z = encodeGait(9, 'animalLie', 1);
    expect(z).toBe(-7169);
    expect(Math.fround(z)).toBe(z);
    const fine = Math.fround(encodeGait(8.9995, 'animalLie', 1));
    expect(Math.abs(decodeGait(fine).amp - 8.9995)).toBeLessThan(0.001);
  });

  it('decodes the codes one float32 step either side of every family boundary to the same family', () => {
    for (const pose of POSE_FAMILIES) {
      const lo = Math.fround(encodeGait(0, pose, 0));
      const hi = Math.fround(encodeGait(9, pose, 1));
      for (const z of [nudge(lo, 1), nudge(lo, -1), nudge(hi, 1), nudge(hi, -1)]) {
        expect(decodeGait(z).pose).toBe(pose);
        expect(shaderDecode(z, 0).pose).toBe(pose);
      }
    }
  });

  it('keeps the shader on the bias-corrected step decode and the shared split constants', () => {
    const src = readFileSync(new URL('../../src/game/world/CrowdMaterial.ts', import.meta.url), 'utf8');
    expect(src).toContain('floor(rem.add(STEP_BIAS).div(AIM_STEP_UNIT))');
    for (const split of [
      'ANIMAL_LIE_SPLIT',
      'ANIMAL_SIT_SPLIT',
      'SIT_SPLIT',
      'COLLAPSE_SPLIT',
      'UP_SPLIT',
      'AIM_SPLIT',
    ]) {
      expect(src).toContain(`greaterThan(${split})`);
    }
    // The splits written out in `shaderDecode` above.
    for (const [name, value] of [
      ['AIM_SPLIT', 1500],
      ['UP_SPLIT', 2500],
      ['COLLAPSE_SPLIT', 3500],
      ['SIT_SPLIT', 4500],
      ['ANIMAL_SIT_SPLIT', 5500],
      ['ANIMAL_LIE_SPLIT', 6500],
    ] as const) {
      expect(src).toContain(`const ${name} = ${value};`);
    }
  });
});
