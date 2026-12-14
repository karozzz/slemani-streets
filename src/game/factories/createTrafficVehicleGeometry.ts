import type { BufferGeometry } from 'three/webgpu';
import { MeshKit, Part, type Style, type Vec3 } from './meshKit';

export type TrafficModelId = 'sedan' | 'suv' | 'pickup' | 'minibus' | 'hatchback';
export const TRAFFIC_MODEL_IDS: readonly TrafficModelId[] = ['sedan', 'suv', 'pickup', 'minibus', 'hatchback'];

/** Generic regional vehicle classes (no real brands/logos). */
export const TRAFFIC_MODEL_DIMENSIONS: Record<TrafficModelId, { length: number; width: number; height: number }> = {
  sedan: { length: 4.55, width: 1.78, height: 1.46 },
  suv: { length: 4.95, width: 1.98, height: 1.9 },
  pickup: { length: 5.3, width: 1.86, height: 1.8 },
  minibus: { length: 7.0, width: 2.05, height: 2.6 },
  hatchback: { length: 4.0, width: 1.72, height: 1.48 },
};

export const TRAFFIC_TYRE_COLOR: Vec3 = [0.03, 0.03, 0.03];
export const TRAFFIC_GLASS_COLOR: Vec3 = [0.06, 0.09, 0.12];
const RIM: Vec3 = [0.74, 0.75, 0.78];
const HUB: Vec3 = [0.3, 0.3, 0.32];
const HEAD: Vec3 = [1, 0.96, 0.8];
const TAIL: Vec3 = [0.85, 0.04, 0.04];
const AMBER: Vec3 = [1, 0.58, 0.06];
const TRIM: Vec3 = [0.1, 0.1, 0.11];
const LINER: Vec3 = [0.015, 0.015, 0.015];
export const TRAFFIC_PLATE_COLOR: Vec3 = [0.88, 0.88, 0.84];
const SEAM: Vec3 = [0.08, 0.08, 0.09];
/** Police light bar housing (G14): its height above the roof and half width; the lenses sit on top of it. */
const POLICE_BAR_HEIGHT = 0.1;
const POLICE_BAR_HALF_WIDTH = 0.55;

/** Fixed colours used by the wheel cylinders (tyre, rim, hub). */
export const TRAFFIC_WHEEL_COLORS: readonly Vec3[] = [TRAFFIC_TYRE_COLOR, RIM, HUB];

const paint: Style = { part: Part.top };
const accent: Style = { part: Part.accent };
const fixed = (color: Vec3): Style => ({ part: Part.fixed, color });

type Poly = ReadonlyArray<readonly [number, number]>;

interface Shape {
  readonly wheelR: number;
  readonly clearance: number;
  /** Wheel centre z for the front and rear axle. */
  readonly axles: readonly [number, number];
  /** Lower-body top line (z, y), nose to tail; its end points give the nose and tail faces. */
  readonly skin: Poly;
  readonly cabin: {
    readonly belt: number;
    readonly roof: number;
    /** Base and roof z of the windscreen (front), roof and base z of the rear window. */
    readonly zf0: number;
    readonly zf1: number;
    readonly zr1: number;
    readonly zr0: number;
    /** Cabin side inset from the body side. */
    readonly inset: number;
    /** Glass bottom and top as offsets from belt / roof. */
    readonly sill: number;
    readonly header: number;
  };
  /** Side window z ranges on both sides; `rightExtra` / `leftExtra` add panes on one side only. */
  readonly windows: ReadonlyArray<readonly [number, number]>;
  readonly leftExtra?: ReadonlyArray<readonly [number, number]>;
  readonly seams: readonly number[];
  readonly bumperY: readonly [number, number];
  readonly headY: readonly [number, number];
  readonly headHalf: number;
  readonly tailY: readonly [number, number];
  readonly tailHalf: number;
  readonly mirrorZ: number;
}

const SHAPES: Record<TrafficModelId, Shape> = {
  sedan: {
    wheelR: 0.31,
    clearance: 0.17,
    axles: [-1.325, 1.325],
    skin: [
      [-2.175, 0.66],
      [-1.95, 0.8],
      [-0.8, 0.9],
      [-0.7, 0.94],
      [1.6, 0.94],
      [2.05, 0.92],
      [2.175, 0.8],
    ],
    cabin: {
      belt: 0.94,
      roof: 1.42,
      zf0: -0.74,
      zf1: -0.05,
      zr1: 0.85,
      zr0: 1.58,
      inset: 0.12,
      sill: 0.07,
      header: 0.06,
    },
    windows: [
      [-0.52, 0.07],
      [0.17, 0.82],
      [0.92, 1.3],
    ],
    seams: [-0.62, 0.12, 0.87],
    bumperY: [0.19, 0.46],
    headY: [0.5, 0.64],
    headHalf: 0.16,
    tailY: [0.64, 0.78],
    tailHalf: 0.17,
    mirrorZ: -0.52,
  },
  suv: {
    wheelR: 0.38,
    clearance: 0.26,
    axles: [-1.425, 1.425],
    skin: [
      [-2.375, 0.92],
      [-2.28, 1.0],
      [-1.2, 1.03],
      [-1.08, 1.12],
      [2.3, 1.12],
      [2.375, 1.1],
    ],
    cabin: {
      belt: 1.12,
      roof: 1.82,
      zf0: -1.04,
      zf1: -0.34,
      zr1: 2.3,
      zr0: 2.36,
      inset: 0.1,
      sill: 0.08,
      header: 0.07,
    },
    windows: [
      [-0.75, -0.02],
      [0.12, 0.9],
      [1.05, 2.25],
    ],
    seams: [-0.92, 0.05, 0.95],
    bumperY: [0.28, 0.58],
    headY: [0.68, 0.86],
    headHalf: 0.15,
    tailY: [0.74, 1.0],
    tailHalf: 0.09,
    mirrorZ: -0.7,
  },
  pickup: {
    wheelR: 0.38,
    clearance: 0.26,
    axles: [-1.55, 1.55],
    skin: [
      [-2.55, 0.9],
      [-2.45, 1.0],
      [-1.2, 1.06],
      [-1.1, 1.08],
      [0.66, 1.08],
      [0.72, 0.9],
      [2.55, 0.9],
    ],
    cabin: {
      belt: 1.08,
      roof: 1.78,
      zf0: -1.15,
      zf1: -0.45,
      zr1: 0.55,
      zr0: 0.66,
      inset: 0.1,
      sill: 0.08,
      header: 0.07,
    },
    windows: [
      [-0.95, -0.08],
      [0.02, 0.56],
    ],
    seams: [-1.0, -0.03, 0.62],
    bumperY: [0.28, 0.56],
    headY: [0.66, 0.84],
    headHalf: 0.15,
    tailY: [0.58, 0.78],
    tailHalf: 0.1,
    mirrorZ: -0.8,
  },
  minibus: {
    wheelR: 0.4,
    clearance: 0.22,
    axles: [-2.05, 2.05],
    skin: [
      [-3.4, 0.95],
      [-3.3, 1.0],
      [3.3, 1.0],
      [3.4, 0.95],
    ],
    cabin: { belt: 1.0, roof: 2.5, zf0: -3.37, zf1: -3.2, zr1: 3.3, zr0: 3.37, inset: 0.01, sill: 0.2, header: 0.2 },
    windows: [
      [-2.4, -1.58],
      [-1.46, -0.6],
      [-0.48, 0.38],
      [0.5, 1.36],
      [1.48, 2.34],
      [2.46, 3.2],
    ],
    leftExtra: [[-3.2, -2.52]],
    seams: [],
    bumperY: [0.24, 0.54],
    headY: [0.62, 0.84],
    headHalf: 0.2,
    tailY: [0.62, 0.9],
    tailHalf: 0.1,
    mirrorZ: -3.1,
  },
  // Small five-door city hatch: short nose, near-vertical tailgate glass.
  hatchback: {
    wheelR: 0.3,
    clearance: 0.16,
    axles: [-1.25, 1.25],
    skin: [
      [-2.0, 0.64],
      [-1.8, 0.78],
      [-0.85, 0.88],
      [-0.75, 0.92],
      [1.9, 0.92],
      [2.0, 0.86],
    ],
    cabin: {
      belt: 0.92,
      roof: 1.44,
      zf0: -0.75,
      zf1: -0.05,
      zr1: 1.62,
      zr0: 1.9,
      inset: 0.11,
      sill: 0.07,
      header: 0.06,
    },
    windows: [
      [-0.52, 0.07],
      [0.17, 0.8],
      [0.9, 1.5],
    ],
    seams: [-0.62, 0.12, 0.85],
    bumperY: [0.19, 0.45],
    headY: [0.5, 0.62],
    headHalf: 0.15,
    tailY: [0.66, 0.84],
    tailHalf: 0.12,
    mirrorZ: -0.52,
  },
};

const ARC_SEGMENTS = 6;
const SKIN_WIDTH = 0.26;
const ARCH_GAP = 0.06;
const TYRE_HALF = 0.1;

function bottomProfile(sh: Shape, z0: number, z1: number): Poly {
  const ra = sh.wheelR + ARCH_GAP;
  const pts: Array<readonly [number, number]> = [[z0, sh.clearance]];
  for (const wz of sh.axles) {
    pts.push([wz - ra, sh.clearance], [wz - ra, sh.wheelR]);
    for (let i = 1; i < ARC_SEGMENTS; i++) {
      const th = Math.PI - (Math.PI * i) / ARC_SEGMENTS;
      pts.push([wz + ra * Math.cos(th), sh.wheelR + ra * Math.sin(th)]);
    }
    pts.push([wz + ra, sh.wheelR], [wz + ra, sh.clearance]);
  }
  pts.push([z1, sh.clearance]);
  return pts;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Procedural traffic vehicle facing −Z, wheels touching y = 0. `taxi` adds the roof sign and the door stripe
 * (both on the accent slot, so non-taxi cars would show them in body colour); off unless asked for. `police` (sedan
 * only, G14) adds a dark light-bar housing on the roof and a wide accent stripe along both sides; the lenses are a
 * separate batch (`createPoliceLensGeometry`) so they can flash.
 */
/** Height (m) of the licence plates' centre above the ground, as the body below draws the plate boxes. */
export const trafficPlateY = (model: TrafficModelId): number => SHAPES[model].bumperY[1] - 0.095;

export function createTrafficVehicleGeometry(
  model: TrafficModelId,
  opts: { taxi?: boolean; police?: boolean } = {},
): BufferGeometry {
  const dims = TRAFFIC_MODEL_DIMENSIONS[model];
  const sh = SHAPES[model];
  const taxi = opts.taxi === true && model === 'sedan';
  const police = opts.police === true && model === 'sedan' && !taxi;
  const k = new MeshKit();
  const hl = dims.length / 2;
  const hw = dims.width / 2;
  const cab = sh.cabin;
  const z0 = sh.skin[0]?.[0] ?? -hl;
  const z1 = sh.skin[sh.skin.length - 1]?.[0] ?? hl;
  const dark = fixed(LINER);

  // Lower body: two thin side skins with wheel arch notches around a solid centre; arch liners fill the notches.
  const arched = bottomProfile(sh, z0, z1);
  const flat: Poly = [
    [z0, sh.clearance],
    [z1, sh.clearance],
  ];
  const inner = hw - SKIN_WIDTH;
  k.profilePrism({
    xa: inner,
    xb: hw,
    top: sh.skin,
    bottom: arched,
    style: paint,
    under: dark,
    faces: { plusX: true, ends: true },
  });
  k.profilePrism({
    xa: -hw,
    xb: -inner,
    top: sh.skin,
    bottom: arched,
    style: paint,
    under: dark,
    faces: { minusX: true, ends: true },
  });
  k.profilePrism({ xa: -inner, xb: inner, top: sh.skin, bottom: flat, style: paint, faces: { ends: true } });
  const ra = sh.wheelR + ARCH_GAP;
  for (const wz of sh.axles) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < ARC_SEGMENTS; i++) {
        const ta = Math.PI - (Math.PI * i) / ARC_SEGMENTS;
        const tb = Math.PI - (Math.PI * (i + 1)) / ARC_SEGMENTS;
        const za = wz + ra * Math.cos(ta);
        const zb = wz + ra * Math.cos(tb);
        const ya = sh.wheelR + ra * Math.sin(ta);
        const yb = sh.wheelR + ra * Math.sin(tb);
        const x = side * inner;
        k.facedQuad([x, sh.clearance, za], [x, sh.clearance, zb], [x, yb, zb], [x, ya, za], [side, 0, 0], dark);
      }
    }
  }

  // Cabin shell with sloped windscreen / rear window; glass sits just proud of the painted pillars.
  const cw = hw - cab.inset;
  const rise = cab.roof - cab.belt;
  k.profilePrism({
    xa: -cw,
    xb: cw,
    top: [
      [cab.zf0, cab.belt],
      [cab.zf1, cab.roof],
      [cab.zr1, cab.roof],
      [cab.zr0, cab.belt],
    ],
    bottom: [
      [cab.zf0, cab.belt - 0.04],
      [cab.zr0, cab.belt - 0.04],
    ],
    style: paint,
    faces: { minusX: true, plusX: true, ends: true },
  });
  const frontZ = (y: number): number => lerp(cab.zf0, cab.zf1, (y - cab.belt) / rise);
  const rearZ = (y: number): number => lerp(cab.zr0, cab.zr1, (y - cab.belt) / rise);
  const gy0 = cab.belt + cab.sill;
  const gy1 = cab.roof - cab.header;
  const glass = fixed(TRAFFIC_GLASS_COLOR);
  const pane = (x: number, sign: number, za: number, zb: number): void => {
    const fl = Math.max(za, frontZ(gy0) + 0.05);
    const fu = Math.max(za, frontZ(gy1) + 0.05);
    const rl = Math.min(zb, rearZ(gy0) - 0.05);
    const ru = Math.min(zb, rearZ(gy1) - 0.05);
    if (rl - fl < 0.05 || ru - fu < 0.05) return;
    k.facedQuad([x, gy0, fl], [x, gy0, rl], [x, gy1, ru], [x, gy1, fu], [sign, 0, 0], glass);
  };
  for (const [za, zb] of sh.windows) {
    pane(cw + 0.004, 1, za, zb);
    pane(-cw - 0.004, -1, za, zb);
  }
  for (const [za, zb] of sh.leftExtra ?? []) pane(-cw - 0.004, -1, za, zb);
  const slopePane = (front: boolean): void => {
    const pa: readonly [number, number] = front ? [cab.zf0, cab.belt] : [cab.zr1, cab.roof];
    const pb: readonly [number, number] = front ? [cab.zf1, cab.roof] : [cab.zr0, cab.belt];
    const dz = pb[0] - pa[0];
    const dy = pb[1] - pa[1];
    const l = Math.hypot(dz, dy);
    const nz = -dy / l;
    const ny = dz / l;
    const at = (y: number): readonly [number, number] => {
      const z = front ? frontZ(y) : rearZ(y);
      return [z + nz * 0.005, y + ny * 0.005];
    };
    const [zl, yl] = at(gy0 + 0.02);
    const [zu, yu] = at(gy1 - 0.02);
    const gx = cw - 0.07;
    k.facedQuad([-gx, yl, zl], [gx, yl, zl], [gx, yu, zu], [-gx, yu, zu], [0, ny, nz], glass);
  };
  slopePane(true);
  slopePane(false);

  // Bumpers, plates, lights, grille.
  const trim = fixed(TRIM);
  const [by0, by1] = sh.bumperY;
  const [hy0, hy1] = sh.headY;
  const [ty0, ty1] = sh.tailY;
  k.box(0, -hl + 0.11, by0, by1, hw - 0.03, 0.11, trim, hw - 0.07, 0.1);
  k.box(0, hl - 0.11, by0, by1, hw - 0.03, 0.11, trim, hw - 0.07, 0.1);
  k.box(0, -hl + 0.01, by1 - 0.15, by1 - 0.04, 0.2, 0.01, fixed(TRAFFIC_PLATE_COLOR));
  k.box(0, hl - 0.01, by1 - 0.15, by1 - 0.04, 0.2, 0.01, fixed(TRAFFIC_PLATE_COLOR));
  k.box(0, z0, hy0 - 0.01, hy1 - 0.01, hw - 0.3 - sh.headHalf, 0.035, trim);
  for (const side of [-1, 1]) {
    k.box(side * (hw - 0.3), z0, hy0, hy1, sh.headHalf, 0.035, fixed(HEAD));
    k.box(side * (hw - 0.09), z0, hy0, hy0 + 0.07, 0.05, 0.035, fixed(AMBER));
    k.box(side * (hw - 0.22), z1, ty0, ty1, sh.tailHalf, 0.03, fixed(TAIL));
    k.box(side * (hw - 0.09), z1, ty0 - 0.08, ty0 - 0.01, 0.05, 0.03, fixed(AMBER));
  }
  // Mirrors on short stalks at the front of the door glass.
  for (const side of [-1, 1]) {
    k.box(side * (cw + 0.05), sh.mirrorZ, cab.belt + 0.04, cab.belt + 0.1, 0.05, 0.02, trim);
    k.box(side * (cw + 0.1), sh.mirrorZ, cab.belt + 0.02, cab.belt + 0.17, 0.04, 0.07, trim);
  }

  // Door seams on both sides (a thin dark line from sill to belt).
  const sillY = sh.clearance + 0.3;
  for (const z of sh.seams) {
    for (const side of [-1, 1]) {
      const x = side * (hw + 0.003);
      k.facedQuad(
        [x, sillY, z - 0.006],
        [x, sillY, z + 0.006],
        [x, cab.belt, z + 0.006],
        [x, cab.belt, z - 0.006],
        [side, 0, 0],
        fixed(SEAM),
      );
    }
  }

  if (police) {
    const zc = (cab.zf1 + cab.zr1) / 2;
    k.box(0, zc, cab.roof - 0.01, cab.roof + POLICE_BAR_HEIGHT, POLICE_BAR_HALF_WIDTH, 0.12, trim);
    for (const side of [-1, 1]) {
      const x = side * (hw + 0.004);
      k.facedQuad(
        [x, 0.48, z0 + 0.5],
        [x, 0.48, z1 - 0.4],
        [x, 0.66, z1 - 0.4],
        [x, 0.66, z0 + 0.5],
        [side, 0, 0],
        accent,
      );
    }
  }
  if (model === 'sedan') {
    if (taxi) {
      const zc = (cab.zf1 + cab.zr1) / 2;
      k.box(0, zc, cab.roof - 0.01, cab.roof + 0.18, 0.3, 0.1, accent, 0.27, 0.085);
      for (const side of [-1, 1]) {
        const x = side * (hw + 0.004);
        k.facedQuad([x, 0.5, -0.9], [x, 0.5, 0.9], [x, 0.6, 0.9], [x, 0.6, -0.9], [side, 0, 0], accent);
      }
    }
  }
  if (model === 'suv') {
    for (const side of [-1, 1]) {
      k.box(side * (cw - 0.2), 0.95, cab.roof - 0.01, cab.roof + 0.07, 0.025, 1.15, trim);
    }
  }
  if (model === 'pickup') {
    const wall = 0.07;
    for (const side of [-1, 1]) {
      k.box(side * (hw - wall / 2), (0.72 + z1) / 2, 0.88, 1.2, wall / 2, (z1 - 0.72) / 2, paint);
    }
    k.box(0, z1 - 0.03, 0.88, 1.2, hw - wall, 0.03, paint);
    k.facedQuad(
      [-(hw - wall), 0.904, 0.74],
      [hw - wall, 0.904, 0.74],
      [hw - wall, 0.904, z1 - 0.06],
      [-(hw - wall), 0.904, z1 - 0.06],
      [0, 1, 0],
      trim,
    );
  }
  if (model === 'minibus') {
    k.box(0, 0.4, cab.roof - 0.01, cab.roof + 0.09, 0.45, 0.6, paint);
    const x = hw + 0.003;
    const dz0 = -3.25;
    const dz1 = -2.55;
    for (const [za, zb, ya, yb] of [
      [dz0, dz0 + 0.014, 0.42, 2.36],
      [dz1 - 0.014, dz1, 0.42, 2.36],
      [dz0, dz1, 0.42, 0.434],
      [dz0, dz1, 2.346, 2.36],
    ] as const) {
      k.facedQuad([x, ya, za], [x, ya, zb], [x, yb, zb], [x, yb, za], [1, 0, 0], fixed(SEAM));
    }
    pane(hw + 0.007, 1, dz0 + 0.07, dz1 - 0.07);
  }

  // Wheels: tyre, rim disc and hub on the outer face, ~2 cm inside the body side.
  for (const z of sh.axles) {
    for (const side of [-1, 1]) {
      const x = side * (hw - 0.02 - TYRE_HALF);
      k.cylinderX(x, sh.wheelR, z, sh.wheelR, TYRE_HALF, 12, fixed(TRAFFIC_TYRE_COLOR));
      k.cylinderX(side * (hw - 0.015), sh.wheelR, z, sh.wheelR * 0.62, 0.01, 8, fixed(RIM));
      k.cylinderX(side * (hw - 0.012), sh.wheelR, z, sh.wheelR * 0.2, 0.01, 6, fixed(HUB));
    }
  }
  return k.build();
}

/** Where a police sedan's lenses sit: on the light bar, centred over the roof (y, z), each `half` wide. */
export function policeLensMount(): { y: number; z: number; half: number } {
  const cab = SHAPES.sedan.cabin;
  return { y: cab.roof + POLICE_BAR_HEIGHT - 0.01, z: (cab.zf1 + cab.zr1) / 2, half: POLICE_BAR_HALF_WIDTH / 2 };
}

/** One light-bar lens, centred on x = 0 and sitting on y = 0, in the instance's colour (slot `top`). */
export function createPoliceLensGeometry(): BufferGeometry {
  const k = new MeshKit();
  k.box(0, 0, 0, 0.09, POLICE_BAR_HALF_WIDTH / 2 - 0.02, 0.1, paint);
  return k.build();
}
