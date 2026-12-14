import type { BufferGeometry } from 'three/webgpu';
import { BODY_SHAPES, bodySexOf, type BodyShape, type OutfitId } from '../../content/pedestrians';
import { SIT_KNEE_RINGS } from '../world/CrowdMaterial';
import { Limb, MeshKit, Part, splitRings, type Ring, type Style, type Vec3 } from './meshKit';

const HIP = 0.92;
const SHOULDER = 1.43;
const NECK = 1.52;
const MAN_THIGH = BODY_SHAPES.man.thigh;
const DARK: Vec3 = [0.06, 0.05, 0.05];
const FACE_Z = -0.0985;
const WHITE_KLASH: Vec3 = [0.93, 0.92, 0.88];
const GOLD: Vec3 = [0.85, 0.68, 0.25];
const SHIRT_WHITE: Vec3 = [0.92, 0.92, 0.9];

const leg = (side: number): number => (side < 0 ? Limb.legL : Limb.legR);
const arm = (side: number): number => (side < 0 ? Limb.armL : Limb.armR);
const legStyle = (part: number, side: number, color?: Vec3): Style => ({
  part,
  limb: leg(side),
  pivot: [HIP, 0],
  ...(color ? { color } : {}),
});
const armStyle = (part: number, side: number, color?: Vec3): Style => ({
  part,
  limb: arm(side),
  pivot: [SHOULDER, 0],
  ...(color ? { color } : {}),
});
const headStyle = (part: number, color?: Vec3): Style => ({
  part,
  limb: Limb.head,
  pivot: [NECK, 0],
  ...(color ? { color } : {}),
});
const body = (part: number, color?: Vec3): Style => ({ part, ...(color ? { color } : {}) });

/** Head, face details and neck (all variants): eyes and brows are flat bands lying on the skull. */
function head(k: MeshKit, hair: 'short' | 'long' | 'none' | 'elder', moustache: boolean, curtains = false): void {
  k.frustum(0, 0, 1.44, 1.54, 0.05, 0.047, 8, body(Part.skin), false);
  k.ellipsoid([0, 1.625, 0], 0.093, 0.114, 0.104, 7, 10, headStyle(Part.skin));
  const front: Vec3 = [0, 0, -1];
  for (const x of [-0.034, 0.034]) {
    k.facedQuad(
      [x + 0.012, 1.638, FACE_Z],
      [x - 0.012, 1.638, FACE_Z],
      [x - 0.012, 1.652, FACE_Z],
      [x + 0.012, 1.652, FACE_Z],
      front,
      headStyle(Part.fixed, DARK),
    );
    k.facedQuad(
      [x + 0.018, 1.664, FACE_Z + 0.001],
      [x - 0.018, 1.664, FACE_Z + 0.001],
      [x - 0.018, 1.671, FACE_Z + 0.001],
      [x + 0.018, 1.671, FACE_Z + 0.001],
      front,
      headStyle(Part.hair),
    );
  }
  k.box(0, -0.105, 1.6, 1.625, 0.012, 0.01, headStyle(Part.skin));
  if (moustache) k.box(0, -0.1, 1.585, 1.597, 0.032, 0.008, headStyle(Part.hair));
  if (hair === 'none') return;
  // Hair cap over the crown and the back of the head.
  k.frustum(0, 0.008, 1.655, 1.745, 0.1, 0.06, 10, headStyle(Part.hair), true, 1, 1.06);
  k.box(0, 0.06, 1.56, 1.7, 0.085, 0.045, headStyle(Part.hair));
  if (hair === 'long') k.box(0, 0.085, 1.28, 1.66, 0.09, 0.03, headStyle(Part.hair));
  if (curtains) for (const x of [-0.099, 0.099]) k.box(x, -0.005, 1.4, 1.66, 0.012, 0.03, headStyle(Part.hair));
}

/** Simple arms: sleeve (part) from shoulder to `sleeveTo`, skin below, hand. */
function arms(k: MeshKit, sh: BodyShape, sleevePart: number, sleeveTo: number, width = sh.armX, cuff?: number): void {
  const c = sh.armScale;
  for (const side of [-1, 1]) {
    const x = side * width;
    k.frustum(x, 0, sleeveTo, SHOULDER, (cuff ?? 0.042) * c, 0.05 * c, 7, armStyle(sleevePart, side));
    if (sleeveTo > 0.9) k.frustum(x, 0, 0.88, sleeveTo, 0.034 * c, 0.04 * c, 7, armStyle(Part.skin, side));
    k.ellipsoid(
      [x, 0.84, -0.005],
      0.035 * sh.handScale,
      0.05 * sh.handScale,
      0.03 * sh.handScale,
      4,
      6,
      armStyle(Part.skin, side),
    );
  }
}

/**
 * A round leg through `rings` (bottom to top), with extra rings at the knee so a seated person's shins fold there
 * (the crowd shader bends per vertex: a leg with no vertices near the knee would turn into a hip-to-ankle diagonal).
 */
function legLoft(k: MeshKit, x: number, rings: readonly Ring[], sides: number, s: Style): void {
  k.loft(x, 0, splitRings(rings, SIT_KNEE_RINGS), sides, s);
}

/** Fitted trousers / jeans legs with shoes. */
function trousers(k: MeshKit, sh: BodyShape, shoePart: number, shoeColor?: Vec3, stripe = false): void {
  const w = sh.thigh / MAN_THIGH;
  for (const side of [-1, 1]) {
    const x = side * (sh.legX + 0.004);
    legLoft(
      k,
      x,
      [
        { y: 0.08, rx: 0.058 * w, rz: 0.058 * w },
        { y: HIP + 0.02, rx: 0.086 * w, rz: 0.086 * w },
      ],
      8,
      legStyle(Part.bottom, side),
    );
    if (stripe) k.box(x + side * 0.07, 0, 0.12, HIP, 0.008, 0.012, legStyle(Part.accent, side));
    k.box(x, -0.035, 0, 0.085, 0.048 * sh.shoeScale, 0.12 * sh.shoeScale, legStyle(shoePart, side, shoeColor));
  }
  k.box(0, 0, 0.82, 1.0, sh.pelvis + 0.002, 0.1, body(Part.bottom));
}

/** Torso: a tapering block for a man; a woman's has a narrower waist (two blocks) and hips as wide as her shoulders. */
function torso(k: MeshKit, sh: BodyShape, part: number, y0 = 0.95, y1 = SHOULDER + 0.03, flare = 0): void {
  if (sh === BODY_SHAPES.woman) {
    const waistY = 1.1;
    k.box(0, 0, y0, waistY, sh.hip + flare, 0.095 + flare * 0.5, body(part), sh.waist + 0.01, 0.09);
    k.box(0, 0, waistY, y1, sh.waist + 0.01, 0.09, body(part), sh.shoulder, 0.095);
    return;
  }
  k.box(0, 0, y0, y1, sh.hip + 0.005 + flare, 0.1 + flare * 0.5, body(part), sh.shoulder, 0.11);
}

function build(outfit: OutfitId): MeshKit {
  const k = new MeshKit();
  const sh = BODY_SHAPES[bodySexOf(outfit)];
  const hair = (d: 'short' | 'long' | 'none' | 'elder'): 'short' | 'long' | 'none' | 'elder' => d;
  const tache = (d: boolean): boolean => d;
  switch (outfit) {
    case 'm_rank_choxa': {
      // Rank: very full trousers, wide at hip/thigh, tapering to a narrow ankle cuff.
      for (const side of [-1, 1]) {
        const x = side * 0.1;
        legLoft(
          k,
          x,
          [
            { y: 0.09, rx: 0.066, rz: 0.066 },
            { y: 0.42, rx: 0.15, rz: 0.15 },
            { y: HIP + 0.04, rx: 0.175, rz: 0.175 },
          ],
          9,
          legStyle(Part.bottom, side),
        );
        // Klash: white knitted-upper shoes with a slightly upturned toe.
        k.box(x, -0.04, 0, 0.075, 0.05, 0.125, legStyle(Part.fixed, side, WHITE_KLASH), 0.042, 0.11, -0.008);
      }
      // Choxa: collarless short jacket tucked in (same cloth), long sleeves.
      torso(k, sh, Part.top, 0.98, SHOULDER + 0.03);
      k.box(0, -0.106, 1.3, 1.46, 0.05, 0.004, body(Part.top));
      // Pishtên: thick wound sash in stacked turns.
      k.frustum(0, 0, 0.86, 0.94, 0.215, 0.22, 12, body(Part.accent), true, 1, 0.68);
      k.frustum(0, 0, 0.94, 1.02, 0.225, 0.215, 12, body(Part.accent), true, 1, 0.7);
      k.frustum(0, 0, 1.02, 1.07, 0.21, 0.195, 12, body(Part.accent), true, 1, 0.68);
      arms(k, sh, Part.top, 0.86);
      head(k, hair('elder'), tache(true));
      // Jamana: turban wrap around a felt klaw cap, fringe hanging at the side.
      k.frustum(0, 0.005, 1.665, 1.735, 0.122, 0.128, 12, headStyle(Part.headwear), true);
      k.frustum(0, 0.005, 1.735, 1.775, 0.11, 0.085, 12, headStyle(Part.headwear), true);
      k.frustum(0, 0.005, 1.74, 1.79, 0.075, 0.06, 10, headStyle(Part.hair), true);
      k.box(0.11, 0.06, 1.58, 1.7, 0.012, 0.035, headStyle(Part.headwear));
      break;
    }
    case 'm_modern_casual':
      trousers(k, sh, Part.shoes);
      torso(k, sh, Part.top);
      arms(k, sh, Part.top, 1.2);
      head(k, hair('short'), tache(false));
      break;
    case 'm_tracksuit':
      trousers(k, sh, Part.shoes, undefined, true);
      torso(k, sh, Part.top);
      for (const side of [-1, 1]) k.box(side * 0.205, 0, 1.0, SHOULDER, 0.006, 0.02, body(Part.accent));
      arms(k, sh, Part.top, 0.86);
      head(k, hair('short'), tache(false));
      break;
    case 'm_formal':
      trousers(k, sh, Part.shoes);
      torso(k, sh, Part.top, 0.9);
      k.box(0, -0.111, 1.2, 1.46, 0.035, 0.004, body(Part.fixed, SHIRT_WHITE));
      k.box(0, -0.114, 1.1, 1.42, 0.012, 0.004, body(Part.accent));
      arms(k, sh, Part.top, 0.86);
      head(k, hair('short'), tache(true));
      break;
    case 'f_kras': {
      // Kras: ankle-length dress flaring from the waist; the lower skirt sways (limb 5).
      k.frustum(0, 0, 0.55, 1.0, 0.24, 0.16, 14, body(Part.bottom), false, 1, 0.8);
      k.frustum(
        0,
        0,
        0.05,
        0.55,
        0.33,
        0.24,
        14,
        { part: Part.bottom, limb: Limb.hem, pivot: [0.95, 0] },
        true,
        1,
        0.82,
      );
      for (const side of [-1, 1]) k.box(side * 0.08, -0.04, 0, 0.06, 0.04, 0.09, legStyle(Part.shoes, side));
      torso(k, sh, Part.bottom, 0.95, SHOULDER + 0.02);
      // Hêlek: sleeveless vest over the bodice, jewel-tone accent.
      k.box(0, 0, 0.97, SHOULDER - 0.02, sh.hip, 0.108, body(Part.accent), sh.shoulder + 0.004, 0.112);
      k.frustum(0, 0, 0.94, 0.99, 0.18, 0.18, 12, body(Part.fixed, GOLD), true, 1, 0.62);
      // Very long flared sleeves (kras) hanging below the hands.
      for (const side of [-1, 1]) {
        const x = side * sh.armX;
        k.frustum(x, 0, 0.78, SHOULDER, 0.11, 0.045, 9, armStyle(Part.bottom, side));
        k.ellipsoid([x, 0.84, -0.01], 0.033, 0.045, 0.028, 4, 6, armStyle(Part.skin, side));
      }
      head(k, hair('long'), tache(false), true);
      // Coin headband with a few coins across the forehead.
      k.frustum(0, 0, 1.68, 1.705, 0.104, 0.104, 14, headStyle(Part.fixed, GOLD), false);
      for (let i = -2; i <= 2; i++)
        k.ellipsoid(
          [i * 0.03, 1.672, -0.1 + Math.abs(i) * 0.008],
          0.011,
          0.011,
          0.004,
          3,
          6,
          headStyle(Part.fixed, GOLD),
        );
      // Light scarf at the back.
      k.box(0, 0.11, 1.2, 1.7, 0.08, 0.01, headStyle(Part.headwear));
      break;
    }
    case 'f_modern':
      trousers(k, sh, Part.shoes);
      torso(k, sh, Part.top);
      arms(k, sh, Part.top, 1.15);
      head(k, hair('long'), tache(false), true);
      // Handbag on the left shoulder.
      k.box(-0.27, 0.02, 0.92, 1.1, 0.03, 0.1, body(Part.accent));
      k.box(-0.24, 0.02, 1.1, SHOULDER, 0.006, 0.008, body(Part.accent));
      break;
    case 'f_modern_hijab':
      trousers(k, sh, Part.shoes);
      // Long coat to mid-thigh.
      k.frustum(0, 0, 0.62, 1.0, 0.22, 0.18, 12, body(Part.top), false, 1, 0.65);
      torso(k, sh, Part.top, 0.95);
      arms(k, sh, Part.top, 0.86);
      head(k, 'none', false);
      // Hijab: covers head and neck except the face, drapes over the shoulders.
      k.ellipsoid([0, 1.632, 0.012], 0.108, 0.13, 0.112, 7, 12, headStyle(Part.headwear));
      k.frustum(0, 0.01, 1.38, 1.56, 0.19, 0.09, 12, headStyle(Part.headwear), false, 1, 0.75);
      k.box(0, -0.108, 1.57, 1.69, 0.07, 0.004, headStyle(Part.skin));
      for (const x of [-0.032, 0.032]) k.box(x, -0.112, 1.637, 1.65, 0.011, 0.004, headStyle(Part.fixed, DARK));
      break;
    case 'f_abaya':
      // Abaya: full-length loose robe; the hem sways.
      k.frustum(0, 0, 0.5, SHOULDER + 0.02, 0.27, 0.2, 14, body(Part.top), false, 1, 0.7);
      k.frustum(0, 0, 0.03, 0.5, 0.32, 0.27, 14, { part: Part.top, limb: Limb.hem, pivot: [0.95, 0] }, true, 1, 0.75);
      for (const side of [-1, 1]) k.box(side * 0.08, -0.06, 0, 0.05, 0.04, 0.08, legStyle(Part.shoes, side));
      for (const side of [-1, 1]) {
        const x = side * (sh.armX + 0.016);
        k.frustum(x, 0, 0.86, SHOULDER, 0.065, 0.055, 8, armStyle(Part.top, side));
        k.ellipsoid([x, 0.84, -0.005], 0.033, 0.045, 0.028, 4, 6, armStyle(Part.skin, side));
      }
      head(k, 'none', false);
      k.ellipsoid([0, 1.632, 0.012], 0.108, 0.13, 0.112, 7, 12, headStyle(Part.headwear));
      k.frustum(0, 0.01, 1.36, 1.56, 0.21, 0.09, 12, headStyle(Part.headwear), false, 1, 0.75);
      k.box(0, -0.108, 1.57, 1.69, 0.07, 0.004, headStyle(Part.skin));
      for (const x of [-0.032, 0.032]) k.box(x, -0.112, 1.637, 1.65, 0.011, 0.004, headStyle(Part.fixed, DARK));
      break;
    case 'k_child':
      trousers(k, sh, Part.shoes);
      torso(k, sh, Part.top);
      arms(k, sh, Part.top, 1.2);
      head(k, 'short', false);
      break;
  }
  return k;
}

/**
 * Cheap crowd-LOD pedestrian (the pre-detail mesh, same rig and part conventions as `createPedestrianGeometry`).
 * Procedural pedestrian for an outfit (≈ 1.72 m adult; the child is ≈ 1.15 m with a larger head ratio). */
export function createPedestrianLowGeometry(outfit: OutfitId): BufferGeometry {
  return outfit === 'k_child' ? childScale(build(outfit).build()) : build(outfit).build();
}

/** Children (~1.15 m): body scaled to 66 %, head scaled 80 % about the neck so it stays relatively large. */
function childScale(g: BufferGeometry): BufferGeometry {
  const BODY = 0.66;
  const HEAD = 0.8;
  const neckY = NECK * BODY;
  const pos = g.getAttribute('position');
  const rig = g.getAttribute('rig');
  for (let i = 0; i < pos.count; i++) {
    const isHead = rig.getX(i) === Limb.head || pos.getY(i) > NECK - 0.08;
    if (isHead) {
      pos.setXYZ(i, pos.getX(i) * HEAD, neckY + (pos.getY(i) - NECK) * HEAD, pos.getZ(i) * HEAD);
    } else {
      pos.setXYZ(i, pos.getX(i) * BODY, pos.getY(i) * BODY, pos.getZ(i) * BODY);
    }
    const limb = rig.getX(i);
    rig.setXYZ(i, limb, limb === Limb.head ? neckY : rig.getY(i) * BODY, rig.getZ(i) * BODY);
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * Distant crowd silhouette (≤ 150 triangles, beyond `CROWD_LOD.near`): legs or a robe, torso, arms and a head with
 * hair or a cover, in the outfit's part colours and on the same rig, so the crowd shader walks and seats it.
 */
export function createPedestrianFarGeometry(outfit: OutfitId): BufferGeometry {
  const k = new MeshKit();
  const sh = BODY_SHAPES[bodySexOf(outfit)];
  const robe = outfit === 'f_kras' || outfit === 'f_abaya';
  const cloth = outfit === 'f_kras' ? Part.bottom : Part.top;
  if (robe) {
    k.frustum(0, 0, 0.03, 1.0, 0.3, 0.17, 6, body(cloth), false);
  } else {
    for (const side of [-1, 1]) {
      const legs = [
        { y: 0, rx: 0.06, rz: 0.075 },
        { y: HIP + 0.02, rx: 0.085, rz: 0.085 },
      ];
      k.loft(side * (sh.legX + 0.004), 0, splitRings(legs, SIT_KNEE_RINGS), 4, legStyle(Part.bottom, side), false);
    }
  }
  k.box(0, 0, 0.95, SHOULDER + 0.03, sh.hip + 0.005, 0.1, body(cloth), sh.shoulder, 0.11);
  for (const side of [-1, 1]) k.frustum(side * sh.armX, 0, 0.86, SHOULDER, 0.04, 0.05, 4, armStyle(cloth, side), false);
  const covered = outfit === 'f_abaya' || outfit === 'f_modern_hijab' || outfit === 'm_rank_choxa';
  k.ellipsoid([0, 1.625, 0], 0.095, 0.115, 0.105, 3, 6, headStyle(Part.skin));
  k.box(0, 0.012, 1.66, 1.76, 0.1, 0.1, headStyle(covered ? Part.headwear : Part.hair), 0.085, 0.085);
  const g = k.build();
  return outfit === 'k_child' ? childScale(g) : g;
}
