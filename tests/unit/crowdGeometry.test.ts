import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three/webgpu';
import { ANIMAL_IDS, ANIMAL_REST_LIFT, createAnimalGeometry } from '../../src/game/factories/createAnimalGeometry';
import {
  OUTFIT_IDS,
  aimedMuzzle,
  createPedestrianGeometry,
  type OutfitId,
  type WeaponKind,
} from '../../src/game/factories/createPedestrianGeometry';
import {
  TRAFFIC_MODEL_DIMENSIONS,
  TRAFFIC_MODEL_IDS,
  createTrafficVehicleGeometry,
} from '../../src/game/factories/createTrafficVehicleGeometry';
import { HAIR_STYLES } from '../../src/content/character';
import { BODY_SHAPES } from '../../src/content/pedestrians';
import {
  createPedestrianFarGeometry,
  createPedestrianLowGeometry,
} from '../../src/game/factories/createPedestrianLowGeometry';
import { Limb, Part } from '../../src/game/factories/meshKit';
import {
  AIM_ARM_R,
  ANIMAL_SIT_PITCH,
  SIT_DROP,
  SIT_KNEE_Y,
  armAngle,
  decodeGait,
  encodeGait,
  legAngle,
  shinFold,
  tailAngle,
  type GaitPose,
} from '../../src/game/world/CrowdMaterial';

function check(g: BufferGeometry): { minY: number; maxY: number; tris: number } {
  const pos = g.getAttribute('position');
  for (const [name, size] of [
    ['normal', 3],
    ['color', 3],
    ['part', 1],
    ['rig', 3],
  ] as const) {
    const a = g.getAttribute(name);
    expect(a.itemSize).toBe(size);
    expect(a.count).toBe(pos.count);
  }
  const part = g.getAttribute('part');
  const rig = g.getAttribute('rig');
  for (let i = 0; i < pos.count; i++) {
    const p = part.getX(i);
    const l = rig.getX(i);
    expect(Number.isInteger(p) && p >= 0 && p <= 7).toBe(true);
    expect(Number.isInteger(l) && l >= 0 && l <= 7).toBe(true);
  }
  g.computeBoundingBox();
  const box = g.boundingBox;
  return { minY: box?.min.y ?? NaN, maxY: box?.max.y ?? NaN, tris: (g.getIndex()?.count ?? 0) / 3 };
}

/** Triangle counts of the cheap crowd meshes before the people redesign: they may not grow (docs/sweep/npc.md). */
const LOW_TRIS_BEFORE: Record<OutfitId, number> = {
  m_rank_choxa: 988,
  m_modern_casual: 684,
  m_tracksuit: 676,
  m_formal: 664,
  f_kras: 848,
  f_modern: 720,
  f_modern_hijab: 828,
  f_abaya: 712,
  k_child: 684,
};
/** The detailed mesh (the player's body before slicing, the near crowd) stays under this many triangles. */
const HIGH_TRIS_MAX = 3000;
/** Triangles the hair of one head may add. */
const HAIR_TRIS_MAX = 400;
const SHOULDER_Y = 1.43;

const trianglesOf = (g: BufferGeometry): number => (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;

/** Where the shader puts a point of the right arm once the arm is raised by the aim angle about X at the shoulder. */
function aimed(y: number, z: number): { y: number; z: number } {
  const dy = y - SHOULDER_Y;
  const c = Math.cos(AIM_ARM_R);
  const s = Math.sin(AIM_ARM_R);
  return { y: SHOULDER_Y + dy * c - z * s, z: dy * s + z * c };
}

const WEAPONS: readonly WeaponKind[] = ['pistol', 'rifle'];

describe('crowd geometry', () => {
  it.each(OUTFIT_IDS)('pedestrian %s has valid attributes and human proportions', (id) => {
    const r = check(createPedestrianGeometry(id));
    expect(r.minY).toBeGreaterThanOrEqual(-0.03);
    expect(r.minY).toBeLessThan(0.03);
    if (id === 'k_child') {
      expect(r.maxY).toBeGreaterThan(1.0);
      expect(r.maxY).toBeLessThan(1.35);
    } else {
      expect(r.maxY).toBeGreaterThan(1.6);
      expect(r.maxY).toBeLessThan(1.85);
    }
    expect(r.tris).toBeLessThan(HIGH_TRIS_MAX);
  });

  it.each(OUTFIT_IDS)('pedestrian %s stays inside the triangle budgets (detailed and cheap mesh)', (id) => {
    expect(trianglesOf(createPedestrianGeometry(id))).toBeLessThanOrEqual(HIGH_TRIS_MAX);
    expect(trianglesOf(createPedestrianLowGeometry(id))).toBeLessThanOrEqual(LOW_TRIS_BEFORE[id]);
    expect(trianglesOf(createPedestrianFarGeometry(id))).toBeLessThanOrEqual(150);
  });

  it('keeps the child about 1.15 m tall', () => {
    const g = createPedestrianGeometry('k_child');
    g.computeBoundingBox();
    expect(g.boundingBox?.max.y).toBeGreaterThan(1.05);
    expect(g.boundingBox?.max.y).toBeLessThan(1.25);
  });

  it.each(HAIR_STYLES)('builds a valid model with the %s hairstyle, moustache and beard', (hair) => {
    const g = createPedestrianGeometry('m_modern_casual', { hair, moustache: true, beard: true });
    expect(check(g).maxY).toBeLessThan(1.9);
  });

  it.each(HAIR_STYLES)('the %s hairstyle fits the hair budget on both builds and sits on the head', (hair) => {
    for (const outfit of ['m_modern_casual', 'f_modern'] as const) {
      const bare = createPedestrianGeometry(outfit, { hair: 'none' });
      const g = createPedestrianGeometry(outfit, { hair });
      expect(trianglesOf(g) - trianglesOf(bare)).toBeLessThanOrEqual(HAIR_TRIS_MAX);
      expect(check(g).maxY).toBeLessThan(1.85);
    }
  });

  /** Widest |x| of the torso-limb vertices within `tol` of height y. */
  function widthAt(g: BufferGeometry, y: number, tol = 0.012): number {
    const pos = g.getAttribute('position');
    const rig = g.getAttribute('rig');
    let w = 0;
    for (let i = 0; i < pos.count; i++) {
      if (rig.getX(i) !== Limb.body || Math.abs(pos.getY(i) - y) > tol) continue;
      w = Math.max(w, Math.abs(pos.getX(i)));
    }
    return w;
  }

  it.each(['m_modern_casual', 'm_tracksuit', 'm_formal'] as const)(
    '%s: shoulders are wider than the hips (a man)',
    (id) => {
      const g = createPedestrianGeometry(id);
      expect(widthAt(g, 1.36)).toBeGreaterThan(widthAt(g, 0.92) * 1.15);
    },
  );

  it.each(['f_modern', 'f_modern_hijab', 'f_abaya'] as const)(
    '%s: hips are at least as wide as 95 %% of the shoulders (a woman)',
    (id) => {
      const g = createPedestrianGeometry(id);
      expect(widthAt(g, 0.92, 0.03)).toBeGreaterThan(widthAt(g, 1.36) * 0.95);
    },
  );

  it('a woman is narrower than a man at the shoulders and has a smaller head, hands and feet', () => {
    expect(BODY_SHAPES.woman.shoulder).toBeLessThan(BODY_SHAPES.man.shoulder * 0.9);
    expect(BODY_SHAPES.woman.waist).toBeLessThan(BODY_SHAPES.woman.hip * 0.75);
    expect(BODY_SHAPES.woman.handScale).toBeLessThan(BODY_SHAPES.man.handScale);
    expect(BODY_SHAPES.woman.shoeScale).toBeLessThan(BODY_SHAPES.man.shoeScale);
    expect(BODY_SHAPES.woman.jaw).toBeLessThan(BODY_SHAPES.man.jaw);
    const m = createPedestrianGeometry('m_modern_casual');
    const w = createPedestrianGeometry('f_modern');
    expect(widthAt(w, 1.36)).toBeLessThan(widthAt(m, 1.36) * 0.9);
  });

  it('keeps the arms against the chest and the face features on the skull', () => {
    for (const id of ['m_modern_casual', 'f_modern'] as const) {
      const g = createPedestrianGeometry(id);
      const pos = g.getAttribute('position');
      const rig = g.getAttribute('rig');
      let nearest = Infinity;
      let faceFront = 0;
      for (let i = 0; i < pos.count; i++) {
        if (rig.getX(i) === Limb.armL && pos.getY(i) > 1.2 && pos.getY(i) < 1.3) {
          nearest = Math.min(nearest, Math.abs(pos.getX(i)));
        }
        if (rig.getX(i) === Limb.head && pos.getY(i) > 1.55) faceFront = Math.min(faceFront, pos.getZ(i));
      }
      expect(nearest).toBeLessThan(widthAt(g, 1.25, 0.03));
      expect(faceFront).toBeGreaterThan(-0.13);
    }
  });

  describe.each(WEAPONS)('%s', (weapon) => {
    const base = createPedestrianGeometry('m_tracksuit');
    const armed = createPedestrianGeometry('m_tracksuit', {}, { weapon });
    const n0 = base.getAttribute('position').count;

    it('adds vertices rigged to the right arm only, in a dark fixed colour', () => {
      const n1 = armed.getAttribute('position').count;
      expect(n1).toBeGreaterThan(n0 + 20);
      const rig = armed.getAttribute('rig');
      const part = armed.getAttribute('part');
      const col = armed.getAttribute('color');
      for (let i = n0; i < n1; i++) {
        expect(rig.getX(i)).toBe(Limb.armR);
        expect(rig.getY(i)).toBeCloseTo(SHOULDER_Y, 6);
        expect(rig.getZ(i)).toBe(0);
        expect(part.getX(i)).toBe(Part.fixed);
        expect(Math.max(col.getX(i), col.getY(i), col.getZ(i))).toBeLessThan(0.1);
      }
    });

    it('leaves the unarmed vertices untouched', () => {
      const a = base.getAttribute('position').array;
      const b = armed.getAttribute('position').array;
      for (let i = 0; i < n0 * 3; i++) expect(b[i]).toBe(a[i]);
    });

    it('points forward (-Z) once the arm is raised to aim', () => {
      const pos = armed.getAttribute('position');
      let forwardMost = 0;
      let tipUp = 0;
      for (let i = n0; i < pos.count; i++) {
        const p = aimed(pos.getY(i), pos.getZ(i));
        if (p.z < forwardMost) {
          forwardMost = p.z;
          tipUp = p.y;
        }
      }
      const m = aimedMuzzle(weapon);
      expect(forwardMost).toBeLessThan(weapon === 'rifle' ? -1.0 : -0.7);
      expect(-forwardMost).toBeGreaterThanOrEqual(m.forward - 0.02);
      expect(-forwardMost).toBeLessThan(m.forward + 0.05);
      expect(Math.abs(tipUp - m.up)).toBeLessThan(0.06);
    });

    it('hangs down along the arm at rest (barrel along -Y)', () => {
      const pos = armed.getAttribute('position');
      let minY = Infinity;
      for (let i = n0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
      expect(minY).toBeLessThan(0.65);
    });
  });

  it('arms the outfits police, crews and bosses wear', () => {
    for (const [outfit, weapon] of [
      ['m_tracksuit', 'pistol'],
      ['m_modern_casual', 'rifle'],
      ['m_formal', 'pistol'],
    ] as const) {
      const n0 = createPedestrianGeometry(outfit).getAttribute('position').count;
      expect(createPedestrianGeometry(outfit, {}, { weapon }).getAttribute('position').count).toBeGreaterThan(n0);
    }
  });

  it.each(ANIMAL_IDS)('animal %s is a small quadruped', (id) => {
    const r = check(createAnimalGeometry(id));
    expect(r.minY).toBeLessThan(0.03);
    expect(r.maxY).toBeLessThan(id === 'cat' ? 0.5 : 0.85);
  });

  it.each(TRAFFIC_MODEL_IDS)('vehicle %s matches its dimensions', (id) => {
    const r = check(createTrafficVehicleGeometry(id));
    const d = TRAFFIC_MODEL_DIMENSIONS[id];
    expect(r.minY).toBeGreaterThanOrEqual(-0.03);
    expect(r.maxY).toBeGreaterThan(d.height * 0.9);
    expect(r.maxY).toBeLessThan(d.height * 1.15);
  });
});

/** Lowest point (m) of an animal or seated person after the shader's limb maths, the instance pitch and lift. */
function posedMinY(g: BufferGeometry, pose: GaitPose, pitch: number, lift: number, scale = 1): number {
  const gait = decodeGait(encodeGait(0, pose, 1));
  const pos = g.getAttribute('position');
  const rig = g.getAttribute('rig');
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const limb = rig.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const py = rig.getY(i);
    const pz = rig.getZ(i);
    const turn = (a: number, oy: number, oz: number): void => {
      const dy = y - oy;
      const dz = z - oz;
      y = oy + dy * Math.cos(a) - dz * Math.sin(a);
      z = oz + dy * Math.sin(a) + dz * Math.cos(a);
    };
    if (limb === 1 || limb === 2) {
      turn(shinFold(gait, y), SIT_KNEE_Y, pz);
      turn(legAngle(gait, limb, 0), py, pz);
    } else if (limb === 3 || limb === 4) turn(armAngle(gait, limb, 0), py, pz);
    else if (limb === 6) turn(tailAngle(gait, 0), py, pz);
    const yy = (y * Math.cos(pitch) - z * Math.sin(pitch)) * scale + lift * scale;
    minY = Math.min(minY, yy);
  }
  return minY;
}

describe('resting poses stay on the ground', () => {
  it.each([
    ['cat', 'animalSit', ANIMAL_SIT_PITCH],
    ['dog', 'animalLie', 0],
  ] as const)('%s %s rests on the ground at any scale', (id, pose, pitch) => {
    const g = createAnimalGeometry(id);
    for (const scale of [0.85, 1, 1.1]) {
      const y = posedMinY(g, pose, pitch, ANIMAL_REST_LIFT[id], scale);
      expect(y).toBeGreaterThanOrEqual(-0.005 * scale);
      expect(y).toBeLessThan(0.03);
    }
  });

  it('lays the sitting cat tail along the ground instead of into it', () => {
    const g = createAnimalGeometry('cat');
    const pos = g.getAttribute('position');
    const rig = g.getAttribute('rig');
    const gait = decodeGait(encodeGait(0, 'animalSit', 1));
    const lift = ANIMAL_REST_LIFT.cat;
    let tailMin = Infinity;
    let tailMax = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (rig.getX(i) !== 6) continue;
      const dy = pos.getY(i) - rig.getY(i);
      const dz = pos.getZ(i) - rig.getZ(i);
      const a = tailAngle(gait, 0);
      const y = rig.getY(i) + dy * Math.cos(a) - dz * Math.sin(a);
      const z = rig.getZ(i) + dy * Math.sin(a) + dz * Math.cos(a);
      const yy = y * Math.cos(ANIMAL_SIT_PITCH) - z * Math.sin(ANIMAL_SIT_PITCH) + lift;
      tailMin = Math.min(tailMin, yy);
      tailMax = Math.max(tailMax, yy);
    }
    expect(tailMin).toBeGreaterThanOrEqual(-0.005);
    expect(tailMax).toBeLessThan(0.2);
  });

  it('puts a seated person on a stool with the whole body above the ground', () => {
    const g = createPedestrianGeometry('m_rank_choxa');
    const y = posedMinY(g, 'sit', 0, -SIT_DROP);
    expect(y).toBeGreaterThanOrEqual(-0.01);
    expect(y).toBeLessThan(0.05);
    const f = createPedestrianGeometry('m_formal');
    expect(posedMinY(f, 'sit', 0, -SIT_DROP)).toBeGreaterThanOrEqual(-0.01);
  });
});

/** A leg vertex (y, z at scale 1) of a fully seated person after the knee fold and the thigh turn (shader maths). */
function seatedLeg(y0: number, z0: number, limb: 1 | 2, py: number, pz: number): [number, number] {
  const gait = decodeGait(encodeGait(0, 'sit', 1));
  let y = y0;
  let z = z0;
  const turn = (a: number, oy: number, oz: number): void => {
    const dy = y - oy;
    const dz = z - oz;
    y = oy + dy * Math.cos(a) - dz * Math.sin(a);
    z = oz + dy * Math.sin(a) + dz * Math.cos(a);
  };
  turn(shinFold(gait, y), SIT_KNEE_Y, pz);
  turn(legAngle(gait, limb, 0), py, pz);
  return [y, z];
}

/**
 * Worst gap (m) between a seated leg as the GPU draws it (triangles between posed vertices) and the bent leg it should
 * be (the posed midpoint of each edge). A leg with no vertices near the knee comes out as a straight diagonal from the
 * hip to the ankle, through the stool.
 */
function seatedLegSag(g: BufferGeometry): number {
  const pos = g.getAttribute('position');
  const rig = g.getAttribute('rig');
  const index = g.getIndex();
  const n = index ? index.count : pos.count;
  const at = (k: number): number => (index ? index.getX(k) : k);
  let worst = 0;
  for (let t = 0; t + 2 < n; t += 3) {
    const tri = [at(t), at(t + 1), at(t + 2)];
    const limb = rig.getX(tri[0] as number);
    if ((limb !== 1 && limb !== 2) || tri.some((v) => rig.getX(v) !== limb)) continue;
    for (let e = 0; e < 3; e++) {
      const a = tri[e] as number;
      const b = tri[(e + 1) % 3] as number;
      const py = rig.getY(a);
      const pz = rig.getZ(a);
      const pa = seatedLeg(pos.getY(a), pos.getZ(a), limb, py, pz);
      const pb = seatedLeg(pos.getY(b), pos.getZ(b), limb, py, pz);
      const pm = seatedLeg((pos.getY(a) + pos.getY(b)) / 2, (pos.getZ(a) + pos.getZ(b)) / 2, limb, py, pz);
      worst = Math.max(worst, Math.hypot((pa[0] + pb[0]) / 2 - pm[0], (pa[1] + pb[1]) / 2 - pm[1]));
    }
  }
  return worst;
}

describe('seated legs bend at the knee on both crowd LOD meshes', () => {
  // The outfits that may sit (CityLife `canSit`).
  it.each(['m_rank_choxa', 'm_formal'] as const)('%s: detailed and cheap mesh', (outfit) => {
    expect(seatedLegSag(createPedestrianGeometry(outfit))).toBeLessThan(0.05);
    expect(seatedLegSag(createPedestrianLowGeometry(outfit))).toBeLessThan(0.05);
    expect(seatedLegSag(createPedestrianFarGeometry(outfit))).toBeLessThan(0.05);
  });

  it.each(['m_rank_choxa', 'm_formal'] as const)('%s: cheap mesh rests on the stool above the ground', (outfit) => {
    const y = posedMinY(createPedestrianLowGeometry(outfit), 'sit', 0, -SIT_DROP);
    expect(y).toBeGreaterThanOrEqual(-0.01);
    expect(y).toBeLessThan(0.05);
  });

  it.each(OUTFIT_IDS)(
    '%s: cheap mesh has the same limbs and pivots as the detailed one (every pose moves it)',
    (id) => {
      const limbs = (g: BufferGeometry): string[] => {
        const rig = g.getAttribute('rig');
        const set = new Set<string>();
        for (let i = 0; i < rig.count; i++) {
          const limb = rig.getX(i);
          if (limb !== 0) set.add(`${limb}@${rig.getY(i).toFixed(2)}`);
        }
        return [...set].sort();
      };
      expect(limbs(createPedestrianLowGeometry(id))).toEqual(limbs(createPedestrianGeometry(id)));
    },
  );
});
