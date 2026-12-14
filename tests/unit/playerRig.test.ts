import { describe, expect, it } from 'vitest';
import { Group, SkinnedMesh } from 'three/webgpu';
import { Physics } from '../../src/engine/physics/Physics';
import { OnFootPlayer } from '../../src/game/player/OnFootPlayer';
import { DEFAULT_CHARACTER, HAIR_STYLES, PLAYER_OUTFITS, baseOutfit } from '../../src/content/character';

/** The procedural bodies (realistic-cast outfits are drawn with their base outfit's). */
const BASE_OUTFITS = [...new Set(PLAYER_OUTFITS.map(baseOutfit))];
import { createPedestrianGeometry } from '../../src/game/factories/createPedestrianGeometry';
import { Limb } from '../../src/game/factories/meshKit';
import { characterColors } from '../../src/game/player/appearance';
import { POSE_BONE_NAMES } from '../../src/game/player/footAnimator';
import {
  BONE_INDEX,
  SLICE_PLANES,
  SOUP_STRIDE,
  bakeColors,
  buildPlayerRig,
  createPlayerMaterial,
  skinFor,
  sliceSoup,
  soupFromGeometry,
  type TriangleSoup,
  type VertexSkin,
} from '../../src/game/player/playerRig';

function area(soup: TriangleSoup): number {
  const d = soup.data;
  let total = 0;
  for (let o = 0; o < d.length; o += SOUP_STRIDE * 3) {
    const v = (k: number, c: number): number => d[o + k * SOUP_STRIDE + c] ?? 0;
    const ux = v(1, 0) - v(0, 0);
    const uy = v(1, 1) - v(0, 1);
    const uz = v(1, 2) - v(0, 2);
    const wx = v(2, 0) - v(0, 0);
    const wy = v(2, 1) - v(0, 1);
    const wz = v(2, 2) - v(0, 2);
    total += 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
  }
  return total;
}

describe('player rig slicing', () => {
  it.each(BASE_OUTFITS)('preserves surface area and leaves no triangle across a cut (%s)', (outfit) => {
    const raw = soupFromGeometry(createPedestrianGeometry(outfit));
    const cut = sliceSoup(raw);
    expect(cut.data.length).toBeGreaterThan(raw.data.length);
    expect(Math.abs(area(cut) - area(raw)) / area(raw)).toBeLessThan(1e-6);
    const d = cut.data;
    for (let o = 0; o < d.length; o += SOUP_STRIDE * 3) {
      const limb = Math.round(d[o + 10] ?? 0);
      for (const h of SLICE_PLANES[limb] ?? []) {
        const ys = [0, 1, 2].map((k) => d[o + k * SOUP_STRIDE + 1] ?? 0);
        expect(Math.min(...ys) < h - 1e-5 && Math.max(...ys) > h + 1e-5).toBe(false);
      }
    }
  });

  it('interpolates attributes along cut edges and keeps per-primitive data', () => {
    const v = (y: number, r: number): number[] => [0, y, 0, 0, 0, 1, r, 0, 0, 3, Limb.legR, 0.92, 0];
    const soup: TriangleSoup = { data: Float64Array.from([...v(0.4, 0), ...v(0.6, 1), ...v(0.4, 0)]) };
    const cut = sliceSoup(soup, { [Limb.legR]: [0.5] });
    const d = cut.data;
    expect(d.length / SOUP_STRIDE).toBeGreaterThanOrEqual(6);
    let found = false;
    for (let o = 0; o < d.length; o += SOUP_STRIDE) {
      expect(d[o + 9]).toBe(3);
      expect(d[o + 10]).toBe(Limb.legR);
      if (Math.abs((d[o + 1] ?? 0) - 0.5) < 1e-12) {
        found = true;
        expect(d[o + 6]).toBeCloseTo(0.5, 9);
      }
    }
    expect(found).toBe(true);
  });
});

describe('player rig skinning', () => {
  it('blends thigh and shin across the knee band, and feet below the ankle', () => {
    const s: VertexSkin = { boneA: 0, weightA: 0, boneB: 0, weightB: 0 };
    skinFor(Limb.legR, 0.5, 0.55, s);
    expect(s.boneA).toBe(BONE_INDEX.thighR);
    expect(s.boneB).toBe(BONE_INDEX.shinR);
    expect(s.weightA).toBeCloseTo(0.5, 9);
    skinFor(Limb.legL, 0.46, 0.55, s);
    expect(s.weightA).toBeGreaterThan(0);
    expect(s.weightA).toBeLessThan(0.3);
    skinFor(Limb.legL, 0.05, 0.55, s);
    expect(s.boneA).toBe(BONE_INDEX.footL);
    expect(s.weightA).toBe(1);
    skinFor(Limb.armR, 1.14, 0.55, s);
    expect(s.weightA).toBeCloseTo(0.5, 9);
    skinFor(Limb.armR, 0.8, 0.55, s);
    expect(s.boneA).toBe(BONE_INDEX.handR);
  });

  it.each(BASE_OUTFITS)('builds a valid skinned rig (%s)', (outfit) => {
    const material = createPlayerMaterial();
    const colors = characterColors({ ...DEFAULT_CHARACTER, outfit });
    const rig = buildPlayerRig(outfit, {}, colors, material);
    expect(Object.keys(rig.bones).sort()).toEqual([...POSE_BONE_NAMES].sort());
    expect(rig.mesh.skeleton.bones.length).toBe(POSE_BONE_NAMES.length);
    expect(rig.mesh.material).toBe(material);
    expect(rig.mesh.frustumCulled).toBe(false);
    const g = rig.mesh.geometry;
    const index = g.getAttribute('skinIndex');
    const weight = g.getAttribute('skinWeight');
    const position = g.getAttribute('position');
    let blendedKnee = 0;
    for (let i = 0; i < index.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = weight.getComponent(i, k);
        expect(w).toBeGreaterThanOrEqual(0);
        sum += w;
        if (w > 0) expect(index.getComponent(i, k)).toBeLessThan(POSE_BONE_NAMES.length);
      }
      expect(sum).toBeCloseTo(1, 6);
      const a = index.getComponent(i, 0);
      const w0 = weight.getComponent(i, 0);
      const nearKnee = Math.abs(position.getY(i) - 0.5) < 0.06;
      if ((a === BONE_INDEX.thighL || a === BONE_INDEX.thighR) && w0 > 0.05 && w0 < 0.95 && nearKnee) blendedKnee++;
    }
    if (outfit !== 'f_kras' && outfit !== 'f_abaya') expect(blendedKnee).toBeGreaterThan(0);
    rig.dispose();
    material.dispose();
  });

  it('places the arm and leg bones at the limbs for every outfit', () => {
    for (const outfit of BASE_OUTFITS) {
      const rig = buildPlayerRig(outfit, {}, characterColors({ ...DEFAULT_CHARACTER, outfit }), createPlayerMaterial());
      expect(rig.bones.upperArmL.position.x).toBeLessThan(-0.1);
      expect(rig.bones.upperArmR.position.x).toBeGreaterThan(0.1);
      expect(rig.bones.thighL.position.x).toBeLessThan(0);
      expect(rig.bones.thighR.position.x).toBeGreaterThan(0);
      expect(rig.bones.pelvis.position.y).toBeCloseTo(0.92, 9);
      rig.dispose();
    }
  });
});

describe('player rig for every look', () => {
  it('builds a skinned body for every outfit and hair style, each vertex weighted to two bones', () => {
    const material = createPlayerMaterial();
    for (const outfit of BASE_OUTFITS) {
      for (const hair of HAIR_STYLES) {
        const rig = buildPlayerRig(outfit, { hair }, characterColors({ ...DEFAULT_CHARACTER, outfit, hair }), material);
        const w = rig.mesh.geometry.getAttribute('skinWeight');
        expect(w.count).toBeGreaterThan(1500);
        for (let i = 0; i < w.count; i += 37) expect(w.getX(i) + w.getY(i)).toBeCloseTo(1, 5);
        rig.dispose();
      }
    }
    material.dispose();
  });

  it("puts a woman's arm and leg bones nearer the middle line than a man's", () => {
    const material = createPlayerMaterial();
    const man = buildPlayerRig('m_modern_casual', {}, characterColors(DEFAULT_CHARACTER), material);
    const woman = buildPlayerRig(
      'f_modern',
      {},
      characterColors({ ...DEFAULT_CHARACTER, outfit: 'f_modern' }),
      material,
    );
    expect(woman.bones.upperArmR.position.x).toBeLessThan(man.bones.upperArmR.position.x - 0.02);
    expect(woman.bones.thighR.position.x).toBeLessThan(man.bones.thighR.position.x);
    man.dispose();
    woman.dispose();
    material.dispose();
  });
});

describe('player rig disposal', () => {
  it('frees the render objects of the old body (object dispose event), not just its geometry', () => {
    const material = createPlayerMaterial();
    const rig = buildPlayerRig('m_modern_casual', {}, characterColors(DEFAULT_CHARACTER), material);
    const events: string[] = [];
    rig.mesh.addEventListener('dispose', () => events.push('object'));
    rig.mesh.geometry.addEventListener('dispose', () => events.push('geometry'));
    material.addEventListener('dispose', () => events.push('material'));
    rig.dispose();
    expect(events).toContain('object');
    expect(events).toContain('geometry');
    expect(events).not.toContain('material');
  });

  it('setLook swaps the body in the scene and frees the old one', async () => {
    const physics = await Physics.create();
    const root = new Group();
    const foot = new OnFootPlayer(physics, root);
    const count = root.children.length;
    const old = root.children.find((c) => c instanceof SkinnedMesh);
    let freed = false;
    old?.addEventListener('dispose', () => {
      freed = true;
    });
    foot.setLook({ ...DEFAULT_CHARACTER, outfit: 'f_modern' });
    expect(root.children.length).toBe(count);
    expect(root.children).not.toContain(old);
    expect(freed).toBe(true);
    foot.dispose();
  });
});

describe('player rig colours', () => {
  it.each(BASE_OUTFITS)('bakes the packed colour slots like the crowd shader (%s)', (outfit) => {
    const slots = characterColors({ ...DEFAULT_CHARACTER, outfit });
    const soup = sliceSoup(soupFromGeometry(createPedestrianGeometry(outfit)));
    bakeColors(soup, slots);
    const d = soup.data;
    let slotted = 0;
    for (let o = 0; o < d.length; o += SOUP_STRIDE) {
      const part = Math.round(d[o + 9] ?? 0);
      if (part >= 7) continue;
      const v = slots[part] ?? 0;
      slotted++;
      expect(d[o + 6]).toBeCloseTo(Math.floor(v / 65536) / 255, 9);
      expect(d[o + 7]).toBeCloseTo((Math.floor(v / 256) % 256) / 255, 9);
      expect(d[o + 8]).toBeCloseTo((v % 256) / 255, 9);
    }
    expect(slotted).toBeGreaterThan(0);
  });

  it('keeps the vertex colour of fixed-colour parts', () => {
    const baked = sliceSoup(soupFromGeometry(createPedestrianGeometry('f_modern')));
    const before = Float64Array.from(baked.data);
    bakeColors(baked, characterColors({ ...DEFAULT_CHARACTER, outfit: 'f_modern' }));
    for (let o = 0; o < before.length; o += SOUP_STRIDE) {
      if (Math.round(before[o + 9] ?? 0) !== 7) continue;
      expect(baked.data[o + 6]).toBe(before[o + 6]);
    }
  });
});

describe('player rig per body', () => {
  it('reports a narrower shoulder gap for the woman, which the arm holds use', () => {
    const material = createPlayerMaterial();
    const colors = characterColors(DEFAULT_CHARACTER);
    const man = buildPlayerRig('m_modern_casual', {}, colors, material);
    const woman = buildPlayerRig('f_modern', {}, colors, material);
    expect(woman.shoulderGap).toBeLessThan(man.shoulderGap - 0.03);
    expect(man.shoulderGap).toBeGreaterThan(0.4);
    man.dispose();
    woman.dispose();
  });
});
