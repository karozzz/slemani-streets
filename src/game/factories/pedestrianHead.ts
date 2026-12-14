import { blenderHead } from './blenderHeads';
import { BODY_SHAPES, type BodySex } from '../../content/pedestrians';
import { Limb, type MeshKit, Part, type Style, type Vec3 } from './meshKit';

/** Height of the neck joint the head turns about (the head's rig pivot). */
export const NECK = 1.52;

/** Hair styles the models know. Which a pedestrian wears is fixed per outfit (geometry is built once per outfit). */
export type HairStyle =
  'short' | 'long' | 'none' | 'elder' | 'full' | 'sidepart' | 'buzz' | 'ponytail' | 'bun' | 'braid' | 'bob';

export const headStyle = (part: number, color?: Vec3): Style => ({
  part,
  limb: Limb.head,
  pivot: [NECK, 0],
  ...(color ? { color } : {}),
});

const DARK: Vec3 = [0.05, 0.04, 0.04];
const EYE_WHITE: Vec3 = [0.93, 0.92, 0.9];
const IRIS: Vec3 = [0.16, 0.09, 0.05];
const LIPS_MAN: Vec3 = [0.56, 0.37, 0.32];
const LIPS_WOMAN: Vec3 = [0.66, 0.36, 0.31];

/** Skull ellipsoid: centre height and radii (x, y, z). */
const CY = 1.625;
const RX = 0.093;
const RY = 0.114;
const RZ = 0.104;
const CROWN = CY + RY;
const SKULL_LAT = 10;
const SKULL_LON = 14;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (v: number): number => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

/** Weights of the lower, front part of the head that the jaw taper and the chin act on. */
const frontWeight = (z: number): number => clamp01((-z - 0.01) / 0.05);
const lowerWeight = (y: number): number => clamp01((1.6 - y) / 0.07);

/** Face flattening: the front of the head sits 8 % closer to the middle line beyond z = -0.06. */
const flatten = (z: number): number => (z < -0.06 ? -0.06 + (z + 0.06) * 0.92 : z);

/**
 * A point of the skull at polar angle `th` (0 = crown) and azimuth `ph` (3 pi / 2 = straight ahead): an ellipsoid whose
 * lower front half is narrowed to a jaw (`jaw` is the width factor), with a slightly forward chin, a flatter face and
 * a touch of cheekbone.
 */
function skullPoint(th: number, ph: number, jaw: number): Vec3 {
  const st = Math.sin(th);
  let x = st * Math.cos(ph) * RX;
  const y = CY + Math.cos(th) * RY;
  let z = st * Math.sin(ph) * RZ;
  const fw = frontWeight(z);
  const lw = lowerWeight(y);
  x *= 1 - (1 - jaw) * fw * lw;
  z -= 0.006 * fw * lw;
  const cheek = 0.004 * fw * Math.exp(-(((y - 1.605) / 0.022) ** 2)) * Math.exp(-(((Math.abs(x) - 0.065) / 0.03) ** 2));
  x += Math.sign(x) * cheek;
  return [x, y, flatten(z)];
}

/** Z of the face surface at (x, y): features sit on it so nothing floats in front of or sinks into the skull. */
export function faceZ(x: number, y: number, jaw: number): number {
  const by = (y - CY) / RY;
  const lw = lowerWeight(y);
  let x0 = x;
  let z0 = 0;
  let fw = 0;
  for (let n = 0; n < 4; n++) {
    z0 = -RZ * Math.sqrt(Math.max(0, 1 - (x0 / RX) ** 2 - by * by));
    fw = frontWeight(z0);
    x0 = x / (1 - (1 - jaw) * fw * lw);
  }
  return flatten(z0 - 0.006 * fw * lw);
}

interface Rot {
  readonly yaw?: number;
  readonly pitch?: number;
}

/** Ellipsoid blob (poles up) with an optional pitch about X then yaw about Y, centred at `c`. */
function blob(
  k: MeshKit,
  c: Vec3,
  rx: number,
  ry: number,
  rz: number,
  lat: number,
  lon: number,
  s: Style,
  rot: Rot = {},
): void {
  const cp = Math.cos(rot.pitch ?? 0);
  const sp = Math.sin(rot.pitch ?? 0);
  const cyw = Math.cos(rot.yaw ?? 0);
  const syw = Math.sin(rot.yaw ?? 0);
  k.grid(
    lat,
    lon,
    (i, j): Vec3 => {
      const th = (i / lat) * Math.PI;
      const ph = (j / lon) * Math.PI * 2;
      const lx = Math.sin(th) * Math.cos(ph) * rx;
      const ly = Math.cos(th) * ry;
      const lz = Math.sin(th) * Math.sin(ph) * rz;
      const py = ly * cp - lz * sp;
      const pz = ly * sp + lz * cp;
      return [c[0] + lx * cyw + pz * syw, c[1] + py, c[2] - lx * syw + pz * cyw];
    },
    s,
    true,
    (i) => {
      const up = i === 0 ? 1 : -1;
      return [up * sp * syw, up * cp, up * sp * cyw];
    },
  );
}

/** Surface tilt at (x, y): yaw and pitch that turn a blob's outward (-Z) axis along the face. */
function tilt(x: number, y: number, jaw: number): Rot {
  const e = 0.004;
  const dzdx = (faceZ(x + e, y, jaw) - faceZ(x - e, y, jaw)) / (2 * e);
  const dzdy = (faceZ(x, y + e, jaw) - faceZ(x, y - e, jaw)) / (2 * e);
  return { yaw: -Math.atan(dzdx), pitch: Math.atan(dzdy) };
}

interface HeadOptions {
  readonly sex: BodySex;
  readonly hair: HairStyle;
  readonly moustache: boolean;
  readonly beard: boolean;
}

/** Skull, ears, eyes, brows, nose, lips and the facial hair; hair and head coverings are added by the callers. */
function face(k: MeshKit, o: HeadOptions): void {
  const shape = BODY_SHAPES[o.sex];
  const jaw = shape.jaw;
  const woman = o.sex === 'woman';
  const skin = headStyle(Part.skin);
  const sculpted = blenderHead(o.sex);
  if (sculpted) {
    // The Blender face (skull, ears, eyes, brows, nose, lips) on the same skull proportions; facial hair stays.
    k.mesh(sculpted, skin);
    if (o.moustache) moustache(k, jaw);
    if (o.beard) beard(k, jaw);
    return;
  }
  k.grid(
    SKULL_LAT,
    SKULL_LON,
    (i, j) => skullPoint((i / SKULL_LAT) * Math.PI, (j / SKULL_LON) * Math.PI * 2, jaw),
    skin,
  );
  // Ears: flattened, tilted back, seated on the side of the skull.
  for (const side of [-1, 1]) {
    blob(k, [side * 0.0925, 1.618, 0.008], 0.0065 * shape.ear, 0.026 * shape.ear, 0.017 * shape.ear, 3, 6, skin, {
      pitch: (15 * Math.PI) / 180,
    });
  }
  for (const side of [-1, 1]) {
    const x = side * 0.032;
    const ey = 1.64;
    const t = tilt(x, ey, jaw);
    const z = faceZ(x, ey, jaw);
    const big = woman ? 1.1 : 1;
    blob(k, [x, ey, z], 0.015 * big, 0.0085 * big, 0.004, 4, 8, headStyle(Part.fixed, EYE_WHITE), t);
    blob(
      k,
      [x + side * 0.001, ey - 0.0005, z - 0.0032],
      0.0062 * big,
      0.0062 * big,
      0.0016,
      2,
      6,
      headStyle(Part.fixed, IRIS),
      t,
    );
    if (woman) {
      blob(k, [x, ey + 0.0086, z - 0.0015], 0.0165, 0.0017, 0.0028, 2, 6, headStyle(Part.fixed, DARK), t);
    }
    // Brow: three tube segments following the forehead, arched and thin for a woman.
    const by = woman ? 1.676 : 1.668;
    const inner = 0.012;
    const outer = woman ? 0.054 : 0.058;
    const arch = woman ? 0.006 : 0.002;
    const r = woman ? 0.003 : 0.0045;
    const path: Vec3[] = [0, 1, 2, 3].map((n): Vec3 => {
      const u = n / 3;
      const px = side * (inner + (outer - inner) * u);
      const py = by + arch * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.05)) - (woman ? 0 : 0.002 * u);
      return [px, py, faceZ(px, py, jaw) - r * 0.4];
    });
    for (let n = 0; n < 3; n++) {
      const a = path[n] as Vec3;
      const b = path[n + 1] as Vec3;
      k.tube(a, b, r, r * (n === 2 ? 0.6 : 1), 4, headStyle(Part.hair), n === 0 || n === 2, 0.7, 1);
    }
  }
  nose(k, woman, jaw);
  const lipY = 1.5755;
  const lipLow = 1.5685;
  const lipColor = woman ? LIPS_WOMAN : LIPS_MAN;
  const full = woman ? 1.12 : 1;
  blob(k, [0, lipY, faceZ(0, lipY, jaw) + 0.001], 0.02, 0.0045 * full, 0.005, 2, 10, headStyle(Part.fixed, lipColor), {
    pitch: tilt(0, lipY, jaw).pitch ?? 0,
  });
  blob(
    k,
    [0, lipLow, faceZ(0, lipLow, jaw) + 0.001],
    0.018,
    0.0058 * full,
    0.0055,
    2,
    10,
    headStyle(Part.fixed, lipColor),
    { pitch: tilt(0, lipLow, jaw).pitch ?? 0 },
  );
  if (o.moustache) moustache(k, jaw);
  if (o.beard) beard(k, jaw);
}

/** Nose: a small loft from the bridge to the tip with a flare at the nostrils (narrower and shorter for a woman). */
function nose(k: MeshKit, woman: boolean, jaw: number): void {
  const w = woman ? 0.85 : 1;
  const spec: ReadonlyArray<readonly [number, number, number, number]> = [
    [1.648, 0.006, 0.008, 0],
    [1.634, 0.0072, 0.011, 0.008],
    [1.616, 0.009, 0.014, 0.014],
    [1.604, 0.011, 0.015, 0.0185],
    [1.595, 0.017, 0.012, 0.011],
    [1.59, 0.011, 0.007, 0.004],
  ];
  k.loft(
    0,
    0,
    spec.map(([y, rx, rz, p]) => {
      const yy = 1.648 - (1.648 - y) * (woman ? 0.93 : 1);
      return { y: yy, rx: rx * w, rz, dz: faceZ(0, yy, jaw) - p * w + rz };
    }),
    7,
    headStyle(Part.skin),
    false,
  );
}

function moustache(k: MeshKit, jaw: number): void {
  const pts: ReadonlyArray<readonly [number, number]> = [
    [-0.035, 1.582],
    [-0.017, 1.5895],
    [0, 1.588],
    [0.017, 1.5895],
    [0.035, 1.582],
  ];
  const at = ([x, y]: readonly [number, number]): Vec3 => [x, y, faceZ(x, y, jaw) - 0.002];
  for (let n = 0; n < pts.length - 1; n++) {
    k.tube(
      at(pts[n] as readonly [number, number]),
      at(pts[n + 1] as readonly [number, number]),
      0.0065,
      0.0065,
      5,
      headStyle(Part.hair),
      n === 0 || n === pts.length - 2,
      0.8,
      1,
    );
  }
}

/** A short beard: a shell over the jaw and chin that tapers to nothing at its edges and keeps the mouth clear. */
function beard(k: MeshKit, jaw: number): void {
  const rows = 4;
  const cols = 10;
  const front = (3 * Math.PI) / 2;
  k.grid(
    rows,
    cols,
    (i, j) => {
      const u = j / cols;
      const ph = front - 1.35 + 2.7 * u;
      const y = 1.558 - (i / rows) * 0.044;
      const th = Math.acos(Math.max(-1, Math.min(1, (y - CY) / RY)));
      const p = skullPoint(th, ph, jaw);
      const off = 0.007 * Math.sqrt(Math.sin(Math.PI * u)) * (i === 0 ? 0.6 : 1);
      const n = baseNormal(p);
      return [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off];
    },
    headStyle(Part.hair),
    false,
  );
}

function baseNormal(p: Vec3): Vec3 {
  const nx = p[0] / (RX * RX);
  const ny = (p[1] - CY) / (RY * RY);
  const nz = p[2] / (RZ * RZ);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

type Table = ReadonlyArray<readonly [number, number]>;

const lerpTable = (t: Table, a: number): number => {
  for (let i = 1; i < t.length; i++) {
    const p = t[i - 1] as readonly [number, number];
    const q = t[i] as readonly [number, number];
    if (a <= q[0]) return p[1] + ((q[1] - p[1]) * (a - p[0])) / Math.max(1e-6, q[0] - p[0]);
  }
  return (t[t.length - 1] as readonly [number, number])[1];
};

interface ShellSpec {
  /** Height (y) where the hair ends, by angle from straight ahead (0 = middle of the forehead, pi = back). */
  readonly ends: Table;
  /** Thickness over the skull at the top of the head, at the temples, and extra at the crown. */
  readonly grow: number;
  readonly low?: number;
  readonly crown?: number;
  /** Extra thickness reached at the end of the hair (flare), and a curl pulling the last row in. */
  readonly flare?: number;
  readonly curl?: number;
  /** Extra volume at the back of the head. */
  readonly back?: number;
  /** A thicker lock over the forehead / to one side: where (angle), how wide and how much. */
  readonly fringe?: { readonly at: number; readonly width: number; readonly amount: number };
  readonly rows?: number;
  readonly cols?: number;
}

/**
 * Hair or cloth shell over the skull: from the crown (or `tops`) down to a per-angle end height, a little thicker
 * than the skull everywhere (at least `low` at the temples) so it never shows skin through and never z-fights.
 */
function shell(k: MeshKit, spec: ShellSpec, jaw: number, s: Style): void {
  const rows = spec.rows ?? 5;
  const cols = spec.cols ?? 20;
  const front = (3 * Math.PI) / 2;
  k.grid(
    rows,
    cols,
    (i, j) => {
      const alpha = -Math.PI + (2 * Math.PI * j) / cols;
      const a = Math.abs(alpha);
      // Row 0 collapses onto the pole: the shell is closed at the crown (no skin spot on top of hair or hijab).
      const top = CROWN;
      const end = lerpTable(spec.ends, a);
      const t = i / rows;
      const angle = (y: number): number => Math.acos(Math.max(-1, Math.min(1, (y - CY) / RY)));
      // Rows are evenly spaced in polar angle, so the crown is a round dome, not a cone.
      const th = angle(top) + (angle(end) - angle(top)) * t;
      const y = CY + Math.cos(th) * RY;
      const p = skullPoint(th, front + alpha, jaw);
      const grow = spec.grow;
      const low = spec.low ?? grow;
      let off = low + (grow - low) * clamp01((y - 1.62) / 0.07);
      off += (spec.crown ?? 0) * clamp01((y - 1.67) / 0.065);
      off += (spec.flare ?? 0) * t * t;
      off += (spec.back ?? 0) * smooth((a - 1.7) / 1.0);
      if (spec.fringe) {
        const f = spec.fringe;
        off += f.amount * Math.exp(-(((alpha - f.at) / f.width) ** 2)) * smooth((y - 1.665) / 0.05);
      }
      if (i === rows) off += spec.curl ?? 0;
      const n = baseNormal(p);
      return [p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off];
    },
    s,
  );
}

const SHORT_ENDS: Table = [
  [0, 1.69],
  [0.4, 1.684],
  [0.8, 1.664],
  [1.15, 1.62],
  [1.3, 1.6],
  [1.42, 1.652],
  [1.95, 1.652],
  [2.15, 1.62],
  [2.5, 1.58],
  [Math.PI, 1.555],
];
const SOFT_ENDS: Table = [
  [0, 1.69],
  [0.4, 1.684],
  [0.8, 1.662],
  [1.15, 1.63],
  [1.4, 1.6],
  [2.0, 1.58],
  [Math.PI, 1.56],
];
const LONG_ENDS: Table = [
  [0, 1.69],
  [0.4, 1.684],
  [0.8, 1.66],
  [1.05, 1.6],
  [1.3, 1.52],
  [2.0, 1.5],
  [Math.PI, 1.5],
];
/** Soft side-swept fringe for the women's styles: breaks the hard, cap-like hairline from the front. */
const WOMAN_FRINGE = { at: 0.35, width: 0.6, amount: 0.014 } as const;
const BOB_ENDS: Table = [
  [0, 1.69],
  [0.4, 1.684],
  [0.8, 1.664],
  [1.1, 1.62],
  [1.4, 1.545],
  [2.0, 1.53],
  [Math.PI, 1.53],
];

/** The hair on the head (the skull is built by `face`). */
function hairStyle(k: MeshKit, hair: HairStyle, jaw: number): void {
  if (hair === 'none') return;
  const h = headStyle(Part.hair);
  switch (hair) {
    case 'full':
      shell(
        k,
        { ends: SHORT_ENDS, grow: 0.012, low: 0.007, crown: 0.012, fringe: { at: 0, width: 0.9, amount: 0.014 } },
        jaw,
        h,
      );
      return;
    case 'sidepart':
      shell(
        k,
        { ends: SHORT_ENDS, grow: 0.009, low: 0.006, crown: 0.01, fringe: { at: -0.7, width: 0.7, amount: 0.016 } },
        jaw,
        h,
      );
      return;
    case 'buzz':
      shell(k, { ends: SHORT_ENDS, grow: 0.006, crown: 0.002, rows: 4 }, jaw, h);
      return;
    case 'elder':
      shell(
        k,
        {
          ends: [
            [0, 1.7],
            [0.5, 1.696],
            [0.9, 1.668],
            [1.2, 1.612],
            [1.35, 1.6],
            [1.45, 1.648],
            [1.95, 1.648],
            [2.15, 1.604],
            [2.5, 1.565],
            [Math.PI, 1.545],
          ],
          grow: 0.007,
          low: 0.006,
          crown: 0.004,
        },
        jaw,
        h,
      );
      return;
    case 'short':
      shell(
        k,
        { ends: SHORT_ENDS, grow: 0.01, low: 0.006, crown: 0.012, fringe: { at: 0.25, width: 0.5, amount: 0.012 } },
        jaw,
        h,
      );
      return;
    case 'long':
      shell(
        k,
        { ends: LONG_ENDS, grow: 0.012, low: 0.009, crown: 0.01, flare: 0.012, back: 0.012, fringe: WOMAN_FRINGE },
        jaw,
        h,
      );
      // Curtains framing the face, in front of the ears and down past the jaw: what makes long hair read from
      // the front.
      for (const side of [-1, 1]) {
        k.loft(
          side * 0.106,
          -0.012,
          [
            { y: 1.34, rx: 0.012, rz: 0.03 },
            { y: 1.42, rx: 0.019, rz: 0.04 },
            { y: 1.52, rx: 0.021, rz: 0.044 },
            { y: 1.6, rx: 0.019, rz: 0.04 },
            { y: 1.665, rx: 0.012, rz: 0.03 },
          ],
          6,
          h,
          false,
        );
      }
      k.loft(
        0,
        0,
        [
          { y: 1.2, rx: 0.08, rz: 0.03, dz: 0.1 },
          { y: 1.3, rx: 0.115, rz: 0.042, dz: 0.098 },
          { y: 1.42, rx: 0.115, rz: 0.048, dz: 0.092 },
          { y: 1.52, rx: 0.115, rz: 0.058, dz: 0.082 },
          { y: 1.59, rx: 0.106, rz: 0.075, dz: 0.056 },
          { y: 1.64, rx: 0.098, rz: 0.088, dz: 0.036 },
        ],
        8,
        h,
        false,
      );
      return;
    case 'ponytail': {
      shell(k, { ends: SOFT_ENDS, grow: 0.01, low: 0.006, crown: 0.008, fringe: WOMAN_FRINGE }, jaw, h);
      const path: Vec3[] = [
        [0, 1.7, 0.092],
        [0, 1.63, 0.165],
        [0, 1.5, 0.19],
        [0, 1.37, 0.17],
      ];
      const radii = [0.032, 0.038, 0.03, 0.012];
      for (let n = 0; n < 3; n++) {
        k.tube(path[n] as Vec3, path[n + 1] as Vec3, radii[n] as number, radii[n + 1] as number, 6, h, n === 2);
      }
      for (const n of [1, 2]) {
        const r = radii[n] as number;
        blob(k, path[n] as Vec3, r, r, r, 3, 6, h);
      }
      blob(k, [0, 1.7, 0.1], 0.036, 0.03, 0.034, 3, 8, headStyle(Part.accent));
      return;
    }
    case 'bun':
      shell(k, { ends: SOFT_ENDS, grow: 0.01, low: 0.006, crown: 0.008, fringe: WOMAN_FRINGE }, jaw, h);
      // A full bun high on the back of the head: visible volume in the silhouette, even from the front.
      blob(k, [0, 1.75, 0.07], 0.064, 0.056, 0.062, 4, 8, h);
      blob(k, [0, 1.712, 0.1], 0.036, 0.012, 0.036, 2, 8, headStyle(Part.accent));
      return;
    case 'braid': {
      shell(k, { ends: SOFT_ENDS, grow: 0.01, low: 0.006, crown: 0.008, fringe: WOMAN_FRINGE }, jaw, h);
      for (let n = 0; n < 6; n++) {
        const y = 1.6 - n * 0.062;
        const r = 0.026 - n * 0.0018;
        blob(k, [0, y, 0.118 + Math.min(n, 1) * 0.008], r, 0.042, r, 3, 6, h);
      }
      blob(k, [0, 1.285, 0.126], 0.014, 0.012, 0.014, 2, 6, headStyle(Part.accent));
      return;
    }
    case 'bob':
      shell(
        k,
        {
          ends: BOB_ENDS,
          grow: 0.016,
          low: 0.014,
          crown: 0.01,
          flare: 0.016,
          curl: -0.008,
          rows: 6,
          fringe: WOMAN_FRINGE,
        },
        jaw,
        h,
      );
      return;
  }
}

/** Head, face and hair of a person (the neck is the caller's). */
export function buildHead(k: MeshKit, o: HeadOptions): void {
  face(k, o);
  hairStyle(k, o.hair, BODY_SHAPES[o.sex].jaw);
}

interface WrapOptions {
  readonly sex: BodySex;
  /** Where the drape ends in front and at the back. */
  readonly frontEnd: number;
  readonly backEnd: number;
  readonly width: number;
}

/**
 * Hijab: a shell over the skull with an oval left open for the face, and a drape from under the chin over the chest
 * and shoulders.
 */
export function hijabWrap(k: MeshKit, o: WrapOptions): void {
  const jaw = BODY_SHAPES[o.sex].jaw;
  const w = headStyle(Part.headwear);
  shell(
    k,
    {
      ends: [
        [0, 1.692],
        [0.8, 1.692],
        [0.83, 1.535],
        [Math.PI, 1.535],
      ],
      grow: 0.012,
      low: 0.012,
      crown: 0.004,
      back: 0.006,
      rows: 7,
      cols: 24,
    },
    jaw,
    w,
  );
  const rows = 5;
  const cols = 14;
  const topY = 1.552;
  k.grid(
    rows,
    cols,
    (i, j) => {
      const ph = (j / cols) * Math.PI * 2;
      const fw = clamp01(-Math.sin(ph));
      const endY = o.backEnd + (o.frontEnd - o.backEnd) * smooth(fw);
      const t = i / rows;
      const y = topY + (endY - topY) * t;
      const u = smooth(t * 1.3);
      const rx = 0.07 + (o.width - 0.07) * u;
      const rz = 0.078 + (0.12 - 0.078) * u;
      const dz = 0.02 * (1 - t) - 0.03 * t * fw;
      return [Math.cos(ph) * rx, y, dz + Math.sin(ph) * rz];
    },
    w,
    true,
    () => [0, 1, 0],
  );
}
