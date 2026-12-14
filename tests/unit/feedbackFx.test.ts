import { describe, expect, it } from 'vitest';
import { Object3D } from 'three/webgpu';
import { FEEDBACK_FX, crashDustSize, shakeScale, sparkCount, stackPop } from '../../src/content/feedbackFx';
import { PROP_COLLIDERS } from '../../src/content/propColliders';
import { Sparks } from '../../src/game/fx/Sparks';
import { poleColliders } from '../../src/game/systems/DressingColliders';
import { impactTrauma } from '../../src/engine/render/ChaseCamera';

describe('impactTrauma', () => {
  it('is zero inside the deadband and grows with the speed change up to 1', () => {
    expect(impactTrauma(2, 3, 12)).toBe(0);
    expect(impactTrauma(9, 3, 12)).toBeCloseTo(0.5);
    expect(impactTrauma(40, 3, 12)).toBe(1);
  });
});

describe('shakeScale', () => {
  it('is off when the setting is off and softened under reduced motion', () => {
    expect(shakeScale(false, false)).toBe(0);
    expect(shakeScale(true, false)).toBe(1);
    expect(shakeScale(true, true)).toBe(FEEDBACK_FX.reducedMotionShake);
  });
});

describe('crashDustSize', () => {
  it('throws no dust for light knocks and scales up to the max size', () => {
    expect(crashDustSize(FEEDBACK_FX.crash.minImpact / 2)).toBe(0);
    expect(crashDustSize(FEEDBACK_FX.crash.minImpact)).toBe(FEEDBACK_FX.crash.minSize);
    expect(crashDustSize(1)).toBe(FEEDBACK_FX.crash.maxSize);
  });
});

describe('stackPop', () => {
  it('adds quick same-sign gains into one popup and starts a new one otherwise', () => {
    const a = stackPop(null, 100, 0);
    const b = stackPop(a, 50, 500);
    expect(b).toEqual({ id: a.id, delta: 150, at: 500 });
    expect(stackPop(b, -20, 600).id).toBe(a.id + 1);
    expect(stackPop(b, 10, 500 + FEEDBACK_FX.pop.stackMs + 1)).toEqual({
      id: a.id + 1,
      delta: 10,
      at: 500 + FEEDBACK_FX.pop.stackMs + 1,
    });
  });
});

describe('sparkCount', () => {
  it('throws none off metal or below the threshold, more the harder the hit, capped at maxCount', () => {
    const c = FEEDBACK_FX.sparks;
    expect(sparkCount(1, false)).toBe(0);
    expect(sparkCount(c.minImpact - 0.01, true)).toBe(0);
    expect(sparkCount(c.minImpact, true)).toBe(c.minCount);
    expect(sparkCount(0.7, true)).toBeGreaterThan(c.minCount);
    expect(sparkCount(1, true)).toBe(c.maxCount);
  });
});

describe('Sparks pool', () => {
  it('never holds more than the cap and burns out after maxLife', () => {
    const sparks = new Sparks(new Object3D());
    for (let i = 0; i < 5; i++) sparks.burst(0, 1, 0, 40, 1);
    expect(sparks.live).toBe(FEEDBACK_FX.sparks.cap);
    sparks.update(FEEDBACK_FX.sparks.maxLife + 0.01);
    expect(sparks.live).toBe(0);
  });
  it('dispose takes the lines out of the scene', () => {
    const root = new Object3D();
    const sparks = new Sparks(root);
    sparks.dispose();
    expect(root.children).not.toContain(sparks.mesh);
  });
});

describe('metal colliders', () => {
  it('tags lamp poles as metal and tree trunks not', () => {
    const poles = new Float32Array([0, 0, 0, 1, 0, 5, 0, 5, 1, 1]);
    const boxes = poleColliders(poles, (t) => (t === 0 ? 'lamp' : 'tree'), PROP_COLLIDERS);
    expect(boxes.map((b) => b.metal === true)).toEqual([true, false]);
  });
});
