import type { BufferGeometry } from 'three/webgpu';
import { BODY_SHAPES, bodySexOf, type BodyShape, type OutfitId } from '../../content/pedestrians';
import { SIT_KNEE_RINGS } from '../world/CrowdMaterial';
import { Limb, MeshKit, Part, splitRings, type Ring, type Style, type Vec3 } from './meshKit';
import { blenderBody } from './blenderBodies';
import { NECK, buildHead, faceZ, headStyle, hijabWrap, type HairStyle } from './pedestrianHead';

export type { OutfitId, HairStyle };
export const OUTFIT_IDS: readonly OutfitId[] = [
  'm_rank_choxa',
  'm_modern_casual',
  'm_tracksuit',
  'm_formal',
  'f_kras',
  'f_modern',
  'f_modern_hijab',
  'f_abaya',
  'k_child',
];

const HIP = 0.92;
const SHOULDER = 1.43;
const WHITE_KLASH: Vec3 = [0.93, 0.92, 0.88];
const GOLD: Vec3 = [0.85, 0.68, 0.25];
const SHIRT_WHITE: Vec3 = [0.92, 0.92, 0.9];
const SASH_CREAM: Vec3 = [0.86, 0.8, 0.66];
const SASH_RED: Vec3 = [0.58, 0.13, 0.11];
const GUN: Vec3 = [0.04, 0.04, 0.045];
const MAN = BODY_SHAPES.man;
const WOMAN = BODY_SHAPES.woman;
/** Height of the hand's centre. */
const HAND_Y = 0.835;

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
const body = (part: number, color?: Vec3): Style => ({ part, ...(color ? { color } : {}) });

/** Player appearance overrides (character creator): hair style, moustache and beard. */
export interface LookOverrides {
  readonly hair?: HairStyle;
  readonly moustache?: boolean;
  readonly beard?: boolean;
}

export type WeaponKind = 'pistol' | 'rifle';

export interface PedestrianOptions {
  /** Bakes a dark gun into the right hand, rigged to the right arm so it follows the swing and the aim pose. */
  readonly weapon?: WeaponKind;
  /** Hand-held bags (default on). The player rig leaves them out: the hands hold guns and steering wheels. */
  readonly bags?: boolean;
}

/** Muzzle of each gun in the right arm's rest frame (x right, y up with the arm hanging, z back). */
const MUZZLE_REST: Record<WeaponKind, Vec3> = {
  pistol: [MAN.armX, 0.62, -0.03],
  rifle: [-0.1, 0.28, -0.035],
};

/**
 * Where the gun's muzzle is relative to the pedestrian's feet with the right arm raised to aim (the shader turns the
 * arm +90 degrees about X at the shoulder): `right` and `forward` in metres along the pedestrian's own axes.
 */
export function aimedMuzzle(weapon: WeaponKind): { right: number; up: number; forward: number } {
  const [x, y, z] = MUZZLE_REST[weapon];
  return { right: x, up: SHOULDER - z, forward: SHOULDER - y };
}

/** Radius of the arm at height y (shoulder to wrist) for the man's build. */
function armRadius(y: number): number {
  const knots: readonly (readonly [number, number])[] = [
    [1.43, 0.05],
    [1.34, 0.05],
    [1.2, 0.047],
    [1.12, 0.046],
    [1.0, 0.04],
    [0.9, 0.033],
    [0.86, 0.03],
  ];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1] as readonly [number, number];
    const b = knots[i] as readonly [number, number];
    if (y >= b[0]) return b[1] + ((a[1] - b[1]) * (y - b[0])) / (a[0] - b[0]);
  }
  return 0.03;
}

const ARM_KNOTS = [1.34, 1.2, 1.12, 1.0, 0.9];

function armRings(from: number, to: number, scale = 1, flare = 0, grow = 0): Ring[] {
  const ys = [from, ...ARM_KNOTS.filter((y) => y < from - 0.02 && y > to + 0.02), to];
  return ys.map((y) => {
    const t = (from - y) / Math.max(0.01, from - to);
    const r = armRadius(y) * scale + grow + flare * t * t;
    return { y, rx: r, rz: r * 0.95 };
  });
}

/**
 * Top of every sleeve: it closes in over the shoulder to a small dome inside the torso's shoulder volume, so the arm
 * joins the body with no protruding cap and the top follows the shoulder pivot (1.43) when the arm is raised.
 */
const SLEEVE_TOP: readonly Ring[] = [
  { y: 1.364, rx: 0.014, rz: 0.014 },
  { y: 1.357, rx: 0.034, rz: 0.034 },
  { y: 1.35, rx: 0.046, rz: 0.044 },
  { y: 1.343, rx: 0.05, rz: 0.048 },
];

interface ArmOptions {
  readonly width?: number;
  /** Extra radius at the cuff (flared kras sleeves). */
  readonly flare?: number;
  readonly handY?: number;
  readonly cuff?: Vec3;
}

/** Hand: palm and a mitten block of fingers in one loft, and a thumb angled forward. */
function hand(k: MeshKit, cx: number, side: number, y: number, size: number): void {
  const s = size;
  const st = armStyle(Part.skin, side);
  k.loft(
    cx,
    -0.004,
    [
      { y: y - 0.074 * s, rx: 0.017 * s, rz: 0.01 * s },
      { y: y - 0.045 * s, rx: 0.029 * s, rz: 0.013 * s },
      { y: y - 0.005 * s, rx: 0.033 * s, rz: 0.017 * s },
      { y: y + 0.042 * s, rx: 0.027 * s, rz: 0.02 * s },
    ],
    6,
    st,
    true,
  );
  k.tube(
    [cx - side * 0.026 * s, y + 0.022 * s, -0.008],
    [cx - side * 0.034 * s, y - 0.026 * s, -0.026 * s - 0.006],
    0.0095 * s,
    0.0068 * s,
    4,
    st,
    true,
  );
}

/** Arms: sleeve (part) closing over the shoulder down to `sleeveTo`, bare skin below it, then a hand with a thumb. */
function arms(k: MeshKit, sh: BodyShape, sleevePart: number, sleeveTo: number, o: ArmOptions = {}): void {
  const x = o.width ?? sh.armX;
  const handY = o.handY ?? HAND_Y;
  const sc = sh.armScale;
  const top = SLEEVE_TOP.map((r) => ({ ...r, rx: r.rx * sc, rz: r.rz * sc }));
  for (const side of [-1, 1]) {
    const cx = side * x;
    k.loft(
      cx,
      0,
      [...top, ...armRings(1.343, Math.max(sleeveTo, 0.9), sc, o.flare ?? 0).slice(1)],
      10,
      armStyle(sleevePart, side),
      false,
    );
    if (sleeveTo > 0.92) {
      k.loft(cx, 0, armRings(sleeveTo + 0.004, 0.87, 0.985 * sc), 8, armStyle(Part.skin, side), false);
    } else if (o.cuff) {
      k.loft(cx, 0, armRings(0.93, 0.89, 1.05 * sc, 0, 0.003), 8, armStyle(Part.fixed, side, o.cuff), false);
    }
    hand(k, cx, side, handY, sh.handScale);
  }
}

/** Leg rings for a build, bottom (ankle) to top (hip). */
function legRings(sh: BodyShape, loose: number): Ring[] {
  const knee = sh.calf + 0.002;
  // Loose legs open toward the ankle and sit snug at the hip, so they stay inside whatever hangs over them.
  const at = (y: number, r: number): Ring => {
    const l = loose * (1 - Math.max(0, Math.min(1, (y - 0.5) / 0.43)) * 0.9);
    return { y, rx: r + l, rz: r * 1.1 + l };
  };
  return [
    at(0.07, sh.ankle),
    at(0.2, sh.ankle + (sh.calf - sh.ankle) * 0.45),
    at(0.34, sh.calf),
    at(0.5, knee),
    at(0.72, sh.thigh),
    { ...at(0.93, sh.thigh), rz: sh.thigh * 0.95 + loose * 0.1 },
  ];
}

/** Trousers: legs tapering thigh to ankle (`loose` widens them), and a shoe with a rounded toe per leg. */
function trousers(
  k: MeshKit,
  sh: BodyShape,
  shoePart: number,
  shoeColor?: Vec3,
  o: { loose?: number; stripe?: boolean } = {},
): void {
  const loose = o.loose ?? 0;
  const rings = legRings(sh, loose);
  for (const side of [-1, 1]) {
    const x = side * sh.legX;
    k.loft(x, 0, splitRings(rings, SIT_KNEE_RINGS), 10, legStyle(Part.bottom, side));
    if (o.stripe) {
      const pts = rings.filter((r) => r.y > 0.1).map((r): [number, number] => [x + side * r.rx, r.y]);
      sideStripe(k, pts, legStyle(Part.accent, side));
    }
    shoe(k, x, legStyle(shoePart, side, shoeColor), sh.shoeScale);
  }
  pelvis(k, sh);
}

/** Thin stripe following a silhouette given as (x, y) points, bottom to top. */
function sideStripe(k: MeshKit, pts: readonly (readonly [number, number])[], s: Style): void {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as readonly [number, number];
    const b = pts[i] as readonly [number, number];
    k.tube([a[0], a[1], 0], [b[0], b[1], 0], 0.008, 0.008, 4, s, false, 0.5, 1.4);
  }
}

function shoe(k: MeshKit, x: number, s: Style, size: number): void {
  k.ellipsoid([x, 0.04, -0.05], 0.05 * size, 0.042, 0.118 * size, 4, 9, s);
  k.ellipsoid([x, 0.062, -0.13 * size], 0.034, 0.03, 0.04, 3, 6, s);
}

/** Hip band in the trouser colour with a visible waistband step. */
function pelvis(k: MeshKit, sh: BodyShape): void {
  const half = sh.pelvis;
  k.loft(
    0,
    0,
    [
      { y: 0.8, rx: half - 0.016, rz: 0.098 },
      { y: 0.88, rx: half, rz: 0.106 },
      { y: 0.92, rx: half - 0.004, rz: 0.104 },
    ],
    10,
    body(Part.bottom),
  );
}

interface TorsoOptions {
  /** Lowest ring (hem height) and its extra flare radius. */
  readonly y0?: number;
  readonly flare?: number;
  readonly grow?: number;
  /** Rings below this height are left out (a bodice or vest that starts at the waist). */
  readonly from?: number;
}

/** Torso depths (rz) at the hip, waist, chest, 1.31, shoulder, 1.40, 1.44 and 1.47 rings. */
const RZ_MAN = [0.105, 0.1, 0.106, 0.104, 0.1, 0.088, 0.07, 0.052] as const;
const RZ_WOMAN = [0.1, 0.088, 0.092, 0.092, 0.086, 0.076, 0.062, 0.05] as const;
const TORSO_Y = [HIP, 1.08, 1.25, 1.31, 1.36, 1.4, 1.44, 1.47] as const;

/** Shoulder profile as a share of the shoulder ring's half width: the slope from the shoulder to the neck. */
const SLOPE = [0.884, 0.605, 0.302] as const;

function torsoRings(sh: BodyShape, o: TorsoOptions = {}): Ring[] {
  const g = o.grow ?? 0;
  const rz = sh === WOMAN ? RZ_WOMAN : RZ_MAN;
  const rx = [
    sh.hip,
    sh.waist,
    sh.chest,
    sh.chest + (sh.shoulder - sh.chest) * 0.6 + 0.003,
    sh.shoulder,
    sh.shoulder * SLOPE[0],
    sh.shoulder * SLOPE[1],
    sh.shoulder * SLOPE[2],
  ];
  const rings: Ring[] = TORSO_Y.map((y, i) => ({
    y,
    rx: (rx[i] as number) + g,
    rz: (rz[i] as number) + g + (i === 2 ? sh.chestDepth : 0),
  }));
  if (o.from !== undefined) {
    const cut = splitRings(rings, [o.from]);
    return cut.filter((r) => r.y >= (o.from as number) - 1e-4);
  }
  const y0 = o.y0 ?? 0.88;
  const first = rings[0] as Ring;
  if (y0 < first.y)
    rings.unshift({ y: y0, rx: first.rx + (o.flare ?? 0.026), rz: first.rz + (o.flare ?? 0.026) * 0.5 });
  return rings;
}

/** Shaped torso: narrow waist, sloped shoulders (a modest line for women: no bust shaping). */
function torso(k: MeshKit, part: number, sh: BodyShape, o: TorsoOptions = {}): void {
  k.loft(0, 0, torsoRings(sh, o), 12, body(part));
}

/** Depth of the torso front (z, negative) at height y for a ring list. */
function frontOf(rings: readonly Ring[], y: number): number {
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1] as Ring;
    const b = rings[i] as Ring;
    if (y <= b.y + 1e-6) {
      const t = Math.max(0, Math.min(1, (y - a.y) / Math.max(1e-6, b.y - a.y)));
      const rz = a.rz + (b.rz - a.rz) * t;
      const dz = (a.dz ?? 0) + ((b.dz ?? 0) - (a.dz ?? 0)) * t;
      return dz - rz;
    }
  }
  const last = rings[rings.length - 1] as Ring;
  return (last.dz ?? 0) - last.rz;
}

/**
 * A thin plate lying on the front of a torso between y0 and y1 (a shirt front, a lapel, a placket): half widths
 * hw0 at the bottom and hw1 at the top around x = cx. It is built in one box per torso ring so it follows the
 * curves of the surface, and sits at the surface of the ellipse at its own half width, standing `depth` proud.
 */
function plate(
  k: MeshKit,
  rings: readonly Ring[],
  y0: number,
  y1: number,
  cx: number,
  hw0: number,
  hw1: number,
  s: Style,
  depth = 0.004,
): void {
  const ys = [y0, ...rings.map((r) => r.y).filter((y) => y > y0 + 1e-4 && y < y1 - 1e-4), y1];
  const hwAt = (y: number): number => hw0 + ((hw1 - hw0) * (y - y0)) / (y1 - y0);
  const zAt = (y: number): number => {
    const hw = hwAt(y) + Math.abs(cx);
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1] as Ring;
      const b = rings[i] as Ring;
      if (y <= b.y + 1e-6) {
        const t = Math.max(0, Math.min(1, (y - a.y) / Math.max(1e-6, b.y - a.y)));
        const rx = a.rx + (b.rx - a.rx) * t;
        const rz = a.rz + (b.rz - a.rz) * t;
        const dz = (a.dz ?? 0) + ((b.dz ?? 0) - (a.dz ?? 0)) * t;
        return dz - rz * Math.sqrt(Math.max(0.05, 1 - (hw / rx) ** 2)) - 0.001;
      }
    }
    return frontOf(rings, y);
  };
  for (let i = 1; i < ys.length; i++) {
    const ya = ys[i - 1] as number;
    const yb = ys[i] as number;
    const za = zAt(ya);
    k.box(cx, za, ya, yb, hwAt(ya), depth, s, hwAt(yb), depth, zAt(yb) - za);
  }
}

/** Collar ring around the neck base (a band 3 cm tall). */
function collar(k: MeshKit, sh: BodyShape, part: number, color?: Vec3): void {
  k.frustum(0, 0, 1.458, 1.492, sh.neck + 0.016, sh.neck + 0.009, 10, body(part, color), false);
}

/** The neck column. */
function neck(k: MeshKit, sh: BodyShape): void {
  k.frustum(0, 0, 1.455, 1.53, sh.neck * 1.08, sh.neck, 8, body(Part.skin), false);
}

/** Open shell of the given rings (bottom to top) leaving a gap at the front, e.g. the opening of a vest. */
function openShell(k: MeshKit, rings: readonly Ring[], gap: number, s: Style): void {
  const cols = 14;
  const n = rings.length - 1;
  const front = (3 * Math.PI) / 2;
  k.grid(
    n,
    cols,
    (i, j) => {
      const r = rings[n - i] as Ring;
      const half = Math.min(1.2, gap / (2 * Math.max(0.05, r.rx)));
      const ph = front + half + ((2 * Math.PI - 2 * half) * j) / cols;
      return [Math.cos(ph) * r.rx, r.y, (r.dz ?? 0) + Math.sin(ph) * r.rz];
    },
    s,
    false,
    () => [0, 1, 0],
  );
}

/** Rounded tote bag: a loft closed at the bottom. */
function tote(k: MeshKit, cx: number, cz: number, y0: number, y1: number, hw: number, hd: number, s: Style): void {
  const h = y1 - y0;
  k.loft(
    cx,
    cz,
    [
      { y: y0, rx: hw * 0.55, rz: hd * 0.5 },
      { y: y0 + h * 0.18, rx: hw * 0.95, rz: hd * 0.9 },
      { y: y0 + h * 0.6, rx: hw, rz: hd },
      { y: y1, rx: hw * 0.82, rz: hd * 0.86 },
    ],
    8,
    s,
    true,
  );
}

/** A dark gun in the right hand, rigged to the right arm limb (barrel along the hanging arm, -Y at rest). */
function weapon(k: MeshKit, kind: WeaponKind, armX: number): void {
  const g = armStyle(Part.fixed, 1, GUN);
  if (kind === 'pistol') {
    k.box(armX, -0.03, 0.62, 0.84, 0.013, 0.02, g);
    k.box(armX, 0.024, 0.77, 0.88, 0.012, 0.034, g);
    return;
  }
  const a: Vec3 = [armX, 0.99, -0.035];
  const b = MUZZLE_REST.rifle;
  const at = (t: number, dz = 0): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + dz];
  k.tube(at(0), at(0.17), 0.02, 0.02, 6, g, true, 0.7, 1.7);
  k.tube(at(0.17), at(0.4), 0.024, 0.024, 6, g, true, 0.75, 1.1);
  k.tube(at(0.4), at(1), 0.009, 0.009, 6, g);
  k.tube(at(0.42, 0.016), at(0.66, 0.016), 0.022, 0.022, 6, g, true, 0.8, 0.8);
  const mag = at(0.32);
  k.tube([mag[0], mag[1], 0.0], [mag[0] - 0.012, mag[1] - 0.05, 0.085], 0.015, 0.015, 6, g, true, 0.8, 1.2);
  const grip = at(0.2);
  k.tube([grip[0], grip[1], 0.0], [grip[0], grip[1] + 0.025, 0.07], 0.014, 0.012, 6, g, true, 0.8, 1);
}

/** Long A-line skirt of a dress and the swaying hem below it. */
function skirt(k: MeshKit, part: number, upper: readonly Ring[], hem: readonly Ring[], hemTop: number): void {
  k.loft(0, 0, upper, 12, body(part));
  k.loft(0, 0, hem, 14, { part, limb: Limb.hem, pivot: [hemTop, 0] });
}

/** Thin stripe down the front of a robe between y values, following the given rings (an open-front line). */
function frontLine(k: MeshKit, rings: readonly Ring[], s: Style, r = 0.0045): void {
  for (let i = 1; i < rings.length; i++) {
    const a = rings[i - 1] as Ring;
    const b = rings[i] as Ring;
    k.tube([0, a.y, frontOf(rings, a.y) - 0.002], [0, b.y, frontOf(rings, b.y) - 0.002], r, r, 4, s, false, 0.5, 1);
  }
}

function build(outfit: OutfitId, look: LookOverrides, opts: PedestrianOptions): MeshKit {
  const k = new MeshKit();
  const sex = bodySexOf(outfit);
  const sh = BODY_SHAPES[sex];
  const hair = (d: HairStyle): HairStyle => look.hair ?? d;
  const tache = (d: boolean): boolean => look.moustache ?? d;
  const beard = (d: boolean): boolean => look.beard ?? d;
  // The Blender body (clothes, neck, hands, shoes) replaces the procedural one; the head, headwear and carried bags
  // stay procedural.
  const blend = blenderBody(outfit);
  if (blend) k.mesh(blend, body(Part.skin));
  const headOf = (h: HairStyle, m: boolean, b: boolean): void => {
    if (!blend) neck(k, sh);
    buildHead(k, { sex, hair: h, moustache: m, beard: b });
  };
  switch (outfit) {
    case 'm_rank_choxa': {
      if (!blend) {
        // Rank: very full trousers, wide at hip/thigh, tapering to a narrow ankle cuff.
        for (const side of [-1, 1]) {
          const x = side * 0.1;
          k.loft(
            x,
            0,
            splitRings(
              [
                { y: 0.08, rx: 0.066, rz: 0.07 },
                { y: 0.2, rx: 0.09, rz: 0.092 },
                { y: 0.42, rx: 0.14, rz: 0.125 },
                { y: 0.7, rx: 0.172, rz: 0.15 },
                { y: 0.96, rx: 0.176, rz: 0.135 },
              ],
              SIT_KNEE_RINGS,
            ),
            10,
            legStyle(Part.bottom, side),
          );
          // Klash: white knitted-upper shoes with an upturned toe.
          const klash = legStyle(Part.fixed, side, WHITE_KLASH);
          k.ellipsoid([x, 0.036, -0.055], 0.048, 0.04, 0.118, 4, 9, klash);
          k.ellipsoid([x, 0.068, -0.15], 0.032, 0.03, 0.04, 3, 6, klash);
        }
        // Choxa: collarless short jacket tucked in (same cloth), long sleeves.
        const o = { y0: 0.98, grow: 0.004 };
        torso(k, Part.top, sh, o);
        plate(k, torsoRings(sh, o), 1.3, 1.45, 0, 0.05, 0.05, body(Part.top));
        // Pishtên: thick wound sash in woven cream and red turns.
        k.frustum(0, 0, 0.86, 0.94, 0.215, 0.22, 12, body(Part.fixed, SASH_CREAM), true, 1, 0.76);
        k.frustum(0, 0, 0.94, 0.98, 0.225, 0.222, 12, body(Part.fixed, SASH_RED), true, 1, 0.78);
        k.frustum(0, 0, 0.98, 1.02, 0.222, 0.215, 12, body(Part.fixed, SASH_CREAM), true, 1, 0.78);
        k.frustum(0, 0, 1.02, 1.07, 0.21, 0.195, 12, body(Part.fixed, SASH_RED), true, 1, 0.76);
        arms(k, sh, Part.top, 0.9, { cuff: WHITE_KLASH });
      }
      headOf(hair('elder'), tache(true), beard(false));
      // Jamana: turban wrap around a felt klaw cap, fringe hanging at the side.
      k.loft(
        0,
        0.005,
        [
          { y: 1.655, rx: 0.118, rz: 0.12 },
          { y: 1.7, rx: 0.132, rz: 0.134 },
          { y: 1.745, rx: 0.126, rz: 0.128 },
          { y: 1.785, rx: 0.088, rz: 0.09 },
          { y: 1.805, rx: 0.04, rz: 0.04 },
        ],
        12,
        headStyle(Part.headwear),
      );
      k.frustum(0, 0.005, 1.742, 1.8, 0.075, 0.055, 10, headStyle(Part.hair), true);
      for (const [y0, r] of [
        [1.68, 0.137],
        [1.722, 0.133],
      ] as const)
        k.frustum(0, 0.005, y0, y0 + 0.014, r, r, 12, headStyle(Part.headwear), false);
      k.box(0.125, 0.05, 1.58, 1.69, 0.014, 0.03, headStyle(Part.headwear), 0.006, 0.02);
      break;
    }
    case 'm_modern_casual': {
      if (!blend) {
        trousers(k, sh, Part.shoes);
        // Open jacket (top colour) over a shirt (accent) with a visible shirt front and collar.
        const o = { y0: 0.82, flare: 0.034, grow: 0.01 };
        torso(k, Part.top, sh, o);
        const rings = torsoRings(sh, o);
        plate(k, rings, 0.98, 1.44, 0, 0.022, 0.036, body(Part.accent), 0.005);
        collar(k, sh, Part.accent);
        arms(k, sh, Part.top, 0.9);
      }
      headOf(hair('full'), tache(false), beard(true));
      break;
    }
    case 'm_tracksuit': {
      if (!blend) {
        trousers(k, sh, Part.shoes, undefined, { loose: 0.014, stripe: true });
        const o = { y0: 0.86, flare: 0.034, grow: 0.006 };
        torso(k, Part.top, sh, o);
        const rings = torsoRings(sh, o);
        plate(k, rings, 0.95, 1.46, 0, 0.007, 0.007, body(Part.accent), 0.004);
        collar(k, sh, Part.top);
        for (const side of [-1, 1]) {
          const flank = rings.filter((r) => r.y >= 1.0 && r.y < 1.44);
          sideStripe(
            k,
            flank.map((r): [number, number] => [side * (r.rx + 0.002), r.y]),
            body(Part.accent),
          );
          sideStripe(
            k,
            [
              [side * (sh.armX + 0.05), 1.3],
              [side * (sh.armX + 0.04), 1.12],
              [side * (sh.armX + 0.033), 0.92],
            ],
            armStyle(Part.accent, side),
          );
        }
        arms(k, sh, Part.top, 0.9, { cuff: SHIRT_WHITE });
      }
      headOf(hair('short'), tache(false), beard(false));
      break;
    }
    case 'm_formal': {
      if (!blend) {
        trousers(k, sh, Part.shoes);
        const o = { y0: 0.8, flare: 0.036, grow: 0.008 };
        torso(k, Part.top, sh, o);
        const rings = torsoRings(sh, o);
        // Shirt front, tie, and lapels as thin tapered prisms from the collar to the button point.
        plate(k, rings, 1.18, 1.46, 0, 0.032, 0.036, body(Part.fixed, SHIRT_WHITE), 0.005);
        plate(k, rings, 1.14, 1.4, 0, 0.022, 0.011, body(Part.accent), 0.007);
        plate(k, rings, 1.4, 1.44, 0, 0.011, 0.014, body(Part.accent), 0.008);
        collar(k, sh, Part.fixed, SHIRT_WHITE);
        for (const side of [-1, 1]) plate(k, rings, 1.2, 1.44, side * 0.05, 0.007, 0.022, body(Part.top), 0.008);
        arms(k, sh, Part.top, 0.9, { cuff: SHIRT_WHITE });
      }
      headOf(hair('sidepart'), tache(true), beard(false));
      break;
    }
    case 'f_kras': {
      if (!blend) {
        // Kras: ankle-length dress with a fitted bodice and an A-line skirt; the lower skirt sways (limb 5).
        const bodice = torsoRings(sh, { from: 1.0 });
        k.loft(0, 0, bodice, 12, body(Part.bottom));
        skirt(
          k,
          Part.bottom,
          [
            { y: 0.5, rx: 0.25, rz: 0.2 },
            { y: 0.78, rx: 0.203, rz: 0.155 },
            { y: 1.02, rx: 0.15, rz: 0.105 },
          ],
          [
            { y: 0.05, rx: 0.3, rz: 0.24 },
            { y: 0.5, rx: 0.25, rz: 0.2 },
          ],
          0.95,
        );
        for (const side of [-1, 1]) shoe(k, side * 0.08, legStyle(Part.shoes, side), 0.8);
        // Hêlek: sleeveless open-front vest over the bodice, jewel-tone accent.
        openShell(
          k,
          [
            { y: 1.02, rx: 0.152, rz: 0.108 },
            { y: 1.08, rx: 0.13, rz: 0.096 },
            { y: 1.25, rx: sh.chest + 0.007, rz: 0.104 },
            { y: 1.34, rx: 0.178, rz: 0.1 },
          ],
          0.03,
          body(Part.accent),
        );
        k.frustum(0, 0, 0.99, 1.04, 0.164, 0.164, 12, body(Part.fixed, GOLD), true, 1, 0.68);
        // Very long flared sleeves (kras) hanging round the hands.
        arms(k, sh, Part.bottom, 0.86, { flare: 0.045, handY: 0.8 });
      }
      headOf(hair('long'), tache(false), beard(false));
      // Coin headband with a few coins across the forehead, lying on the hair and the skull.
      k.loft(
        0,
        0,
        [
          { y: 1.68, rx: 0.096, rz: 0.1, dz: 0.004 },
          { y: 1.705, rx: 0.094, rz: 0.098, dz: 0.004 },
        ],
        14,
        headStyle(Part.fixed, GOLD),
        false,
      );
      for (let i = -2; i <= 2; i++) {
        const x = i * 0.03;
        k.ellipsoid(
          [x, 1.672, faceZ(x, 1.672, WOMAN.jaw) - 0.002],
          0.011,
          0.011,
          0.004,
          3,
          6,
          headStyle(Part.fixed, GOLD),
        );
      }
      // Light scarf trailing from the headband down the back, over the hair: a soft rounded fall, not a flat sheet.
      k.loft(
        0,
        0,
        [
          { y: 1.3, rx: 0.026, rz: 0.012, dz: 0.142 },
          { y: 1.36, rx: 0.044, rz: 0.016, dz: 0.142 },
          { y: 1.46, rx: 0.052, rz: 0.02, dz: 0.134 },
          { y: 1.56, rx: 0.046, rz: 0.026, dz: 0.122 },
          { y: 1.62, rx: 0.034, rz: 0.03, dz: 0.108 },
        ],
        8,
        headStyle(Part.headwear),
        true,
      );
      break;
    }
    case 'f_modern': {
      if (!blend) {
        trousers(k, sh, Part.shoes, undefined, { loose: 0.018 });
        // A-line tunic to mid-thigh, deeper than the hips at every height.
        k.loft(
          0,
          0,
          [
            // Snug where the hands hang (≈ 0.76–0.88), flaring only below them.
            { y: 0.66, rx: sh.hip + 0.024, rz: 0.15 },
            { y: 0.76, rx: sh.pelvis + 0.008, rz: 0.134 },
            ...torsoRings(sh, { from: HIP, grow: 0.006 }).map((r) =>
              r.y === HIP ? { ...r, rx: Math.max(r.rx, sh.hip + 0.01), rz: Math.max(r.rz, 0.114) } : r,
            ),
          ],
          12,
          body(Part.top),
        );
        arms(k, sh, Part.top, 1.12);
        // Same default hair as the far model (long), so a passer-by doesn't change hairstyle at the LOD switch.
      }
      headOf(hair('long'), tache(false), beard(false));
      if (opts.bags === false) break;
      // Shoulder bag on the left hip with its strap, and a tote in the right hand.
      tote(k, -(sh.armX + 0.06), 0.02, 0.8, 0.98, 0.032, 0.1, body(Part.accent));
      k.tube([-0.25, 0.98, 0.02], [-0.19, 1.4, 0.02], 0.006, 0.006, 4, body(Part.accent));
      tote(k, sh.armX + 0.03, -0.01, 0.56, 0.76, 0.05, 0.085, armStyle(Part.accent, 1));
      k.tube(
        [sh.armX + 0.012, 0.76, -0.01],
        [sh.armX, HAND_Y + 0.01, -0.008],
        0.005,
        0.005,
        4,
        armStyle(Part.accent, 1),
        false,
      );
      break;
    }
    case 'f_modern_hijab': {
      if (!blend) {
        trousers(k, sh, Part.shoes, undefined, { loose: 0.014 });
        // Long coat to mid-thigh.
        k.loft(
          0,
          0,
          [
            { y: 0.6, rx: 0.205, rz: 0.15 },
            { y: 0.85, rx: Math.max(0.19, sh.pelvis + 0.012), rz: 0.13 },
            { y: 0.92, rx: sh.pelvis + 0.008, rz: 0.12 },
            { y: 1.0, rx: 0.14, rz: 0.1 },
          ],
          12,
          body(Part.top),
          false,
        );
        torso(k, Part.top, sh, { y0: 0.9, grow: 0.004 });
        arms(k, sh, Part.top, 0.9);
      }
      headOf('none', false, false);
      hijabWrap(k, { sex, frontEnd: 1.2, backEnd: 1.3, width: 0.19 });
      break;
    }
    case 'f_abaya': {
      if (!blend) {
        // Abaya: full-length loose robe with a gentle flare; the hem sways.
        const upper: Ring[] = [
          { y: 0.5, rx: 0.236, rz: 0.19 },
          { y: 0.7, rx: 0.218, rz: 0.165 },
          { y: 0.9, rx: 0.2, rz: 0.14 },
          ...torsoRings(sh, { from: 1.0, grow: 0.022 }),
        ];
        k.loft(0, 0, upper, 14, body(Part.top));
        k.loft(
          0,
          0,
          [
            { y: 0.03, rx: 0.28, rz: 0.22 },
            { y: 0.5, rx: 0.236, rz: 0.19 },
          ],
          14,
          { part: Part.top, limb: Limb.hem, pivot: [0.95, 0] },
        );
        frontLine(
          k,
          upper.filter((r) => r.y <= 1.36),
          body(Part.accent),
        );
        for (const side of [-1, 1]) shoe(k, side * 0.08, legStyle(Part.shoes, side), 0.75);
        arms(k, sh, Part.top, 0.9, { flare: 0.02, width: sh.armX + 0.016 });
      }
      headOf('none', false, false);
      hijabWrap(k, { sex, frontEnd: 1.12, backEnd: 1.28, width: 0.2 });
      break;
    }
    case 'k_child': {
      if (!blend) {
        trousers(k, sh, Part.shoes);
        torso(k, Part.top, sh, { y0: 0.88, flare: 0.034 });
        arms(k, sh, Part.top, 1.15);
      }
      headOf('short', false, false);
      // School backpack with shoulder straps.
      k.box(0, 0.115, 0.98, 1.4, 0.115, 0.06, body(Part.accent), 0.105, 0.05);
      k.box(0, 0.185, 1.0, 1.26, 0.09, 0.012, body(Part.accent));
      for (const x of [-0.07, 0.07]) k.box(x, -0.02, 1.0, 1.44, 0.016, 0.115, body(Part.accent), 0.016, 0.1);
      break;
    }
  }
  if (opts.weapon) weapon(k, opts.weapon, MAN.armX);
  return k;
}

/**
 * Procedural pedestrian for an outfit (about 1.72 m adult; the child is about 1.15 m with a larger head ratio).
 * `opts.weapon` adds a gun in the right hand for police and crews.
 */
export function createPedestrianGeometry(
  outfit: OutfitId,
  look: LookOverrides = {},
  opts: PedestrianOptions = {},
): BufferGeometry {
  const g = build(outfit, look, opts).build();
  if (outfit === 'k_child') {
    // Children (~1.15 m): body scaled to 66 %, head scaled 80 % about the neck so it stays relatively large.
    const BODY = 0.66;
    const HEAD = 0.8;
    const neckY = NECK * BODY;
    const pos = g.getAttribute('position');
    const rig = g.getAttribute('rig');
    const part = g.getAttribute('part');
    for (let i = 0; i < pos.count; i++) {
      const limb = rig.getX(i);
      // The neck grows with the head; the collar and shoulders stay with the body.
      const isHead =
        limb === Limb.head || (limb === Limb.body && part.getX(i) === Part.skin && pos.getY(i) > NECK - 0.08);
      if (isHead) {
        pos.setXYZ(i, pos.getX(i) * HEAD, neckY + (pos.getY(i) - NECK) * HEAD, pos.getZ(i) * HEAD);
      } else {
        pos.setXYZ(i, pos.getX(i) * BODY, pos.getY(i) * BODY, pos.getZ(i) * BODY);
      }
      rig.setXYZ(i, limb, limb === Limb.head ? neckY : rig.getY(i) * BODY, rig.getZ(i) * BODY);
    }
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  return g;
}
