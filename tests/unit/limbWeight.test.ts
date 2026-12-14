import { describe, expect, it } from 'vitest';
import { Limb, limbCode, limbWeight } from '../../src/game/factories/meshKit';
import { BONE_INDEX, skinFor, type VertexSkin } from '../../src/game/player/playerRig';

describe('soft limb weights (Blender bodies)', () => {
  it('round-trips the weight and keeps the code on its limb', () => {
    for (const limb of [Limb.legL, Limb.armR, Limb.hem]) {
      for (const w of [0, 0.25, 0.5, 1]) {
        const code = limbCode(limb, w);
        expect(Math.round(code)).toBe(limb);
        expect(limbWeight(code)).toBeCloseTo(w, 6);
      }
    }
    expect(limbWeight(Limb.body)).toBe(1);
  });

  it('shares a trouser seat between the thigh and the pelvis in the player skin', () => {
    const out: VertexSkin = { boneA: 0, weightA: 0, boneB: 0, weightB: 0 };
    skinFor(Limb.legR, 0.85, 0.55, out, 0.3);
    expect(out).toEqual({ boneA: BONE_INDEX.thighR, weightA: 0.3, boneB: BONE_INDEX.pelvis, weightB: 0.7 });
    skinFor(Limb.legR, 0.85, 0.55, out);
    expect(out.boneA).toBe(BONE_INDEX.thighR);
    expect(out.weightA).toBe(1);
  });
});
