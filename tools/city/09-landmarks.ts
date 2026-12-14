import { encodeFacade, FacadeStyleId } from '../../src/content/facades.ts';
import type { Building, Features } from './04-normalize.ts';
import type { Ground } from './05-terrain.ts';
import { centroid, type XZ } from './lib/geom.ts';
import type { MeshBuilder } from './lib/mesh.ts';
import { ALEM, alemCrescentRings, alemLayout, alemRodLength, alemYaw } from '../../src/content/landmarkModels.ts';
import {
  beam,
  box,
  cylinder,
  dome,
  extrudeCrescent,
  pointedDomeProfile,
  sphere,
  verticalPolygon,
  type RGB,
} from './lib/shapes.ts';

/**
 * Step 09 — landmark generators (handoff §7.4). Each landmark keeps its real OSM/Overture footprint and position;
 * generators replace the generic extrusion style/height and add the parts that make it recognisable
 * (domes, minarets, arcades, flag, stands…). Dimensions/colours not found in sources are GUESSES documented in
 * docs/landmarks-brief.md and are meant to be corrected from G's reference photos.
 */

const PROP = (base = -400): [number, number, number, number] => encodeFacade(base, FacadeStyleId.plainProp, 0);

const C = {
  minaret: [0.88, 0.83, 0.72] as RGB,
  minaretBand: [0.72, 0.5, 0.36] as RGB,
  dome: [0.36, 0.6, 0.57] as RGB, // GUESS: turquoise-green, common on Slemani mosques
  domeGreatMosque: [0.42, 0.58, 0.56] as RGB, // GUESS
  gold: [0.86, 0.68, 0.24] as RGB,
  drum: [0.84, 0.79, 0.68] as RGB,
  brick: [0.74, 0.5, 0.36] as RGB,
  sarayPlaster: [0.8, 0.67, 0.5] as RGB,
  redBrick: [0.6, 0.32, 0.24] as RGB,
  concrete: [0.66, 0.66, 0.63] as RGB,
  militaryGreen: [0.33, 0.37, 0.3] as RGB,
  steel: [0.7, 0.72, 0.74] as RGB,
  seatBlue: [0.18, 0.32, 0.58] as RGB,
  flagRed: [0.78, 0.08, 0.1] as RGB,
  flagWhite: [0.96, 0.96, 0.94] as RGB,
  flagGreen: [0.08, 0.46, 0.2] as RGB,
  flagSun: [0.98, 0.76, 0.12] as RGB,
} as const;

export interface BuildingCtx {
  readonly m: MeshBuilder;
  readonly b: Building;
  readonly outer: readonly XZ[];
  readonly base: number;
  readonly top: number;
  readonly cx: number;
  readonly cz: number;
  readonly seed: number;
  readonly ground: Ground;
}

export interface BuildingOverride {
  readonly id: string;
  readonly style: number;
  readonly height: number;
  readonly wall?: RGB;
  readonly roof?: RGB;
  readonly extras?: (ctx: BuildingCtx) => void;
}

/** Minimum-area bounding rectangle over the footprint's edge directions. */
export function minAreaRect(ring: readonly XZ[]): { cx: number; cz: number; w: number; d: number; angle: number } {
  let best = { cx: 0, cz: 0, w: 0, d: 0, angle: 0, area: Infinity };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as XZ;
    const b = ring[(i + 1) % ring.length] as XZ;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, z] of ring) {
      const u = x * c + z * s;
      const v = -x * s + z * c;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < best.area) {
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = { cx: mu * c - mv * s, cz: mu * s + mv * c, w: maxU - minU, d: maxV - minV, angle: ang, area };
    }
  }
  return { cx: best.cx, cz: best.cz, w: best.w, d: best.d, angle: best.angle };
}

/** Footprint vertex furthest in a direction, pulled `inset` metres back towards the centroid. */
function cornerToward(ring: readonly XZ[], cx: number, cz: number, dx: number, dz: number, inset: number): XZ {
  let best = ring[0] as XZ;
  let bestDot = -Infinity;
  for (const p of ring) {
    const d = (p[0] - cx) * dx + (p[1] - cz) * dz;
    if (d > bestDot) {
      bestDot = d;
      best = p;
    }
  }
  const vx = cx - best[0];
  const vz = cz - best[1];
  const len = Math.hypot(vx, vz) || 1;
  return [best[0] + (vx / len) * inset, best[1] + (vz / len) * inset];
}

/** Slender minaret: banded octagonal shaft, muezzin balcony, upper shaft, conical cap and golden finial. */
export function minaret(m: MeshBuilder, x: number, groundY: number, z: number, height: number, radius: number): void {
  const f = PROP();
  const shaftTop = groundY + height * 0.76;
  const bands = Math.max(3, Math.round((shaftTop - groundY) / 4));
  const seg = (shaftTop - groundY) / bands;
  for (let i = 0; i < bands; i++) {
    const r0 = radius * (1 - 0.06 * (i / bands));
    const r1 = radius * (1 - 0.06 * ((i + 1) / bands));
    cylinder(m, x, groundY + i * seg, z, r0, r1, seg * 0.85, 8, C.minaret, f, false);
    cylinder(m, x, groundY + i * seg + seg * 0.85, z, r1 * 1.03, r1 * 1.03, seg * 0.15, 8, C.minaretBand, f, false);
  }
  // Balcony (şerefe) with a parapet ring.
  cylinder(m, x, shaftTop, z, radius * 0.95, radius * 1.55, 0.6, 12, C.minaret, f);
  cylinder(m, x, shaftTop + 0.6, z, radius * 1.55, radius * 1.55, 0.9, 12, C.minaretBand, f);
  const upperTop = groundY + height * 0.9;
  cylinder(m, x, shaftTop + 0.6, z, radius * 0.75, radius * 0.72, upperTop - shaftTop - 0.6, 8, C.minaret, f);
  cylinder(m, x, upperTop, z, radius * 0.85, 0.02, height * 0.1, 8, C.dome, f, false);
  alem(m, x, upperTop + height * 0.1, z, 1.4);
}

/**
 * Alem: the gold finial of a mosque. A slender rod with stacked spheres under a crescent whose horns open upward and
 * whose face looks along the qibla (src/content/landmarkModels.ts). The alem is baked exactly `finialHeight` tall (the
 * height of the plain finial it replaces); the runtime pass (MosqueFinials) shows every gold finial `heightScale`
 * taller so it reads from afar, so a baked alem is detected and swapped for the same model at that size. Gold stays
 * C.gold so that detector recognises it.
 */
function alem(m: MeshBuilder, x: number, y: number, z: number, finialHeight: number): void {
  const f = PROP();
  const layout = alemLayout(alemRodLength(finialHeight) / ALEM.heightScale);
  cylinder(m, x, y, z, layout.rod.radius, layout.rod.radius, layout.rod.length, ALEM.rod.sides, C.gold, f, false);
  for (const s of layout.spheres) sphere(m, x, y + s.y, z, s.radius, 6, 10, C.gold, f);
  const { outer, inner } = alemCrescentRings(layout);
  const c = layout.crescent;
  extrudeCrescent(
    m,
    x,
    y,
    z,
    outer,
    inner,
    { outer: c.cy, inner: c.cy + c.innerOffset },
    c.thickness,
    alemYaw(),
    C.gold,
    f,
  );
}

/** Dome on a drum with a golden finial; centre (x, z) at roof height `y`. */
export function domeOnDrum(m: MeshBuilder, x: number, y: number, z: number, r: number, color: RGB): void {
  const f = PROP();
  cylinder(m, x, y, z, r * 1.04, r * 1.04, r * 0.35, 20, C.drum, f, false);
  cylinder(m, x, y + r * 0.35, z, r * 1.08, r * 1.08, 0.25, 20, C.minaretBand, f, false);
  dome(m, x, y + r * 0.35 + 0.25, z, r, r * 1.08, 8, 20, color, f, pointedDomeProfile);
  const apex = y + r * 0.35 + 0.25 + r * 1.08;
  alem(m, x, apex - 0.1, z, Math.max(1.2, r * 0.25));
}

const MOSQUE_NAME = /مزگەوت|mosque|جامع|مسجد/i;
const RELIGIOUS_CLS = new Set(['mosque', 'religious']);

function isMosque(b: Building): boolean {
  return (b.cls !== null && RELIGIOUS_CLS.has(b.cls)) || b.names.all.some((n) => MOSQUE_NAME.test(n));
}

function nameIs(b: Building, re: RegExp): boolean {
  return b.names.all.some((n) => re.test(n));
}

/** Generic Slemani neighbourhood mosque: single dome + single minaret (handoff §7.3). */
function mosqueExtras(ctx: BuildingCtx): void {
  const r = minAreaRect(ctx.outer);
  const radius = Math.max(2.5, Math.min(8, Math.min(r.w, r.d) * 0.3));
  domeOnDrum(ctx.m, r.cx, ctx.top, r.cz, radius, C.dome);
  const area = r.w * r.d;
  const height = Math.max(16, Math.min(30, Math.sqrt(area) * 0.9));
  const a = ((ctx.seed % 360) * Math.PI) / 180;
  const [mx, mz] = cornerToward(ctx.outer, ctx.cx, ctx.cz, Math.cos(a), Math.sin(a), 1.4);
  minaret(ctx.m, mx, ctx.ground.height(mx, mz) - 0.3, mz, height, 1.05);
}

/** Great Mosque (Mizgawti Gawra): brick, two domes, two minarets on the north side (FACT: 2 domes, 2 minarets). */
function greatMosqueExtras(ctx: BuildingCtx): void {
  const r = minAreaRect(ctx.outer);
  const main = Math.max(5, Math.min(8.5, Math.min(r.w, r.d) * 0.22));
  // Prayer hall dome towards the south (qibla) half; mausoleum dome east of it.
  domeOnDrum(ctx.m, r.cx, ctx.top, r.cz + Math.min(r.w, r.d) * 0.12, main, C.domeGreatMosque);
  const [ex, ez] = cornerToward(ctx.outer, ctx.cx, ctx.cz, 0.8, 0.6, Math.min(r.w, r.d) * 0.22);
  domeOnDrum(ctx.m, ex, ctx.top, ez, main * 0.5, C.domeGreatMosque);
  for (const dx of [-1, 1]) {
    const [mx, mz] = cornerToward(ctx.outer, ctx.cx, ctx.cz, dx * 0.7, -0.7, 1.6);
    minaret(ctx.m, mx, ctx.ground.height(mx, mz) - 0.3, mz, 33, 1.3);
  }
}

/** Amna Suraka (memorial museum): red-brick compound; T-55 tank and MiG-21 displayed in the courtyard (FACT). */
function amnaSurakaExtras(ctx: BuildingCtx): void {
  const r = minAreaRect(ctx.outer);
  const f = PROP();
  const off = Math.max(r.w, r.d) / 2 + 14;
  const tx = ctx.cx + 6;
  const tz = ctx.cz + off;
  const gy = ctx.ground.height(tx, tz);
  // T-55: hull, tracks, turret, barrel.
  box(ctx.m, tx, gy + 0.5, tz, 3.3, 1.2, 6.2, 0.4, C.militaryGreen, f);
  box(ctx.m, tx, gy, tz, 3.5, 0.9, 6.4, 0.4, [0.18, 0.18, 0.17], f);
  dome(ctx.m, tx, gy + 1.7, tz, 1.25, 0.8, 4, 12, C.militaryGreen, f);
  box(ctx.m, tx + Math.sin(0.4) * 3.2, gy + 2.05, tz + Math.cos(0.4) * 3.2, 0.2, 0.2, 4.2, 0.4, C.militaryGreen, f);
  // MiG-21: fuselage, delta wings, tail fin.
  const jx = ctx.cx - 12;
  const jz = ctx.cz + off + 4;
  const jy = ctx.ground.height(jx, jz);
  const yaw = -0.6;
  box(ctx.m, jx, jy + 1.2, jz, 1.2, 1.2, 13.5, yaw, [0.62, 0.64, 0.6], f);
  box(ctx.m, jx, jy + 1.5, jz, 7, 0.15, 4.5, yaw, [0.6, 0.62, 0.58], f);
  box(ctx.m, jx + Math.sin(yaw) * 5.5, jy + 2, jz + Math.cos(yaw) * 5.5, 0.15, 2.6, 2.6, yaw, [0.6, 0.62, 0.58], f);
  for (const s of [-1, 1]) box(ctx.m, jx + s * 1.2, jy, jz, 0.25, 1.2, 0.25, yaw, [0.2, 0.2, 0.2], f);
}

/** Grand Millennium (~150 m, 38 floors, 2013): glass tower crowned by a revolving-restaurant drum and a mast. */
function grandMillenniumExtras(ctx: BuildingCtx): void {
  const r = minAreaRect(ctx.outer);
  const f = PROP();
  const rad = Math.min(r.w, r.d) * 0.55;
  cylinder(ctx.m, r.cx, ctx.top, r.cz, rad * 0.7, rad, 3, 24, [0.75, 0.77, 0.8], f);
  cylinder(ctx.m, r.cx, ctx.top + 3, r.cz, rad, rad, 4.5, 24, [0.22, 0.32, 0.4], f);
  cylinder(ctx.m, r.cx, ctx.top + 7.5, r.cz, rad, rad * 0.8, 1.5, 24, [0.8, 0.8, 0.82], f);
  cylinder(ctx.m, r.cx, ctx.top + 9, r.cz, 0.6, 0.25, 18, 8, [0.85, 0.85, 0.86], f);
}

export function buildingOverride(b: Building): BuildingOverride | null {
  if (nameIs(b, /grand millennium/i)) {
    return {
      id: 'grand_millennium',
      style: FacadeStyleId.glassTower,
      height: 150,
      wall: [0.5, 0.62, 0.68],
      extras: grandMillenniumExtras,
    };
  }
  if (nameIs(b, /جاف تاوەر|jaff tower/i)) {
    return { id: 'jaff_towers', style: FacadeStyleId.whitePanel, height: 110, wall: [0.86, 0.85, 0.82] };
  }
  if (nameIs(b, /^مزگەوتی گەورەی سلێمانی$|جامع السليمانية الكبير/)) {
    return {
      id: 'great_mosque',
      style: FacadeStyleId.mosqueBrick,
      height: 10,
      wall: C.brick,
      extras: greatMosqueExtras,
    };
  }
  if (nameIs(b, /^سەرا$|^saray$/i)) {
    return { id: 'saray', style: FacadeStyleId.sarayArcade, height: 8.6, wall: C.sarayPlaster };
  }
  if (nameIs(b, /ئەمنە سوورەکە|amna suraka/i)) {
    return {
      id: 'amna_suraka',
      style: FacadeStyleId.brickCompound,
      height: 13.6,
      wall: C.redBrick,
      extras: amnaSurakaExtras,
    };
  }
  if (nameIs(b, /مۆزەخانەی سلێمانی|sulaimaniyya-museum/i)) {
    return { id: 'sulaimani_museum', style: FacadeStyleId.stoneCommercial, height: 7, wall: [0.86, 0.82, 0.72] };
  }
  if (nameIs(b, /family mall/i)) {
    return { id: 'family_mall', style: FacadeStyleId.mallFins, height: 18, wall: [0.82, 0.83, 0.84] };
  }
  if (isMosque(b)) {
    return {
      id: 'mosque',
      style: FacadeStyleId.plainReligious,
      height: 8,
      wall: [0.86, 0.82, 0.72],
      extras: mosqueExtras,
    };
  }
  return null;
}

/** Kurdistan flag: red / white / green with a golden 21-ray sun (handoff §11 — correct design, never damageable). */
export function kurdistanFlag(
  m: MeshBuilder,
  x: number,
  groundY: number,
  z: number,
  mastHeight: number,
  flagW: number,
): void {
  const f = PROP();
  cylinder(m, x, groundY, z, 1.6, 1.6, 0.8, 16, C.concrete, f);
  cylinder(m, x, groundY + 0.8, z, 0.28, 0.14, mastHeight, 10, C.steel, f);
  dome(m, x, groundY + 0.8 + mastHeight, z, 0.3, 0.3, 3, 8, C.gold, f);
  const h = flagW * (2 / 3);
  const stripe = h / 3;
  const topY = groundY + mastHeight - 0.6;
  const o: [number, number, number] = [x + 0.2, topY - h, z];
  const u: [number, number] = [1, 0];
  verticalPolygon(
    m,
    o,
    u,
    [
      [0, 2 * stripe],
      [flagW, 2 * stripe],
      [flagW, h],
      [0, h],
    ],
    C.flagRed,
    f,
  );
  verticalPolygon(
    m,
    o,
    u,
    [
      [0, stripe],
      [flagW, stripe],
      [flagW, 2 * stripe],
      [0, 2 * stripe],
    ],
    C.flagWhite,
    f,
  );
  verticalPolygon(
    m,
    o,
    u,
    [
      [0, 0],
      [flagW, 0],
      [flagW, stripe],
      [0, stripe],
    ],
    C.flagGreen,
    f,
  );
  const sun: Array<[number, number]> = [];
  const rays = 21;
  const outer = stripe * 0.62;
  const inner = outer * 0.6;
  for (let i = 0; i < rays * 2; i++) {
    const a = Math.PI / 2 + (i / (rays * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? outer : inner;
    sun.push([flagW / 2 + Math.cos(a) * r, 1.5 * stripe + Math.sin(a) * r]);
  }
  verticalPolygon(m, o, u, sun, C.flagSun, f, 0.03);
}

/** Stadium stands and floodlight masts around the pitch polygon. */
function stadium(m: MeshBuilder, ring: readonly XZ[], ground: Ground): void {
  const f = PROP();
  const r = minAreaRect(ring);
  const c = Math.cos(r.angle);
  const s = Math.sin(r.angle);
  const toWorld = (u: number, v: number): XZ => [r.cx + u * c - v * s, r.cz + u * s + v * c];
  const gy = ground.height(r.cx, r.cz);
  const yawU = -r.angle;
  const tiers = 10;
  const depth = Math.min(22, Math.min(r.w, r.d) * 0.16);
  // Long sides (along u) and ends (along v).
  for (const [axis, len, half] of [
    ['v', r.w * 0.86, r.d / 2],
    ['u', r.d * 0.7, r.w / 2],
  ] as const) {
    for (const side of [-1, 1]) {
      for (let t = 0; t < tiers; t++) {
        const inset = half - depth + (t + 0.5) * (depth / tiers);
        const [x, z] = axis === 'v' ? toWorld(0, side * inset) : toWorld(side * inset, 0);
        const sx = axis === 'v' ? len : depth / tiers;
        const sz = axis === 'v' ? depth / tiers : len;
        box(m, x, gy, z, sx, 1.4 + t * 1.25, sz, yawU, t % 2 === 0 ? C.concrete : C.seatBlue, f);
      }
    }
  }
  for (const [u, v] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const [x, z] = toWorld((u * r.w) / 2 - u * 3, (v * r.d) / 2 - v * 3);
    cylinder(m, x, gy, z, 0.6, 0.35, 36, 8, C.steel, f);
    box(m, x, gy + 36, z, 5, 3, 0.6, yawU + Math.atan2(u, v), [0.85, 0.85, 0.8], f);
  }
}

/** Ferris wheel (neutral in-game name; handoff §7.4 chavy_land): rim, spokes, gondolas, A-frame legs. */
export function ferrisWheel(
  m: MeshBuilder,
  x: number,
  groundY: number,
  z: number,
  diameter: number,
  yaw: number,
): void {
  const f = PROP();
  const r = diameter / 2;
  const hubY = groundY + r + 4;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // Wheel plane spans the local u axis (cos yaw, −sin yaw) and Y; the axle runs along (sin yaw, cos yaw).
  const at = (u: number, v: number, w = 0): [number, number, number] => [
    x + u * c + w * s,
    hubY + v,
    z - u * s + w * c,
  ];
  const white: RGB = [0.92, 0.92, 0.9];
  const segments = 32;
  for (const w of [-1.2, 1.2]) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      beam(m, at(Math.cos(a0) * r, Math.sin(a0) * r, w), at(Math.cos(a1) * r, Math.sin(a1) * r, w), 0.5, white, f);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      beam(m, at(0, 0, w), at(Math.cos(a) * r, Math.sin(a) * r, w), 0.25, white, f);
    }
  }
  beam(m, at(0, 0, -2.5), at(0, 0, 2.5), 1.2, [0.6, 0.6, 0.62], f);
  const colours: RGB[] = [
    [0.85, 0.15, 0.15],
    [0.15, 0.4, 0.8],
    [0.95, 0.75, 0.1],
    [0.2, 0.65, 0.3],
  ];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const [gx, gy, gz] = at(Math.cos(a) * r, Math.sin(a) * r - 2.2);
    box(m, gx, gy, gz, 2.2, 2.4, 2.4, yaw, colours[i % colours.length] as RGB, f);
  }
  for (const w of [-4, 4]) {
    for (const side of [-1, 1]) beam(m, at(side * r * 0.45, -(r + 4), w), at(0, 0, w * 0.4), 0.9, [0.7, 0.7, 0.72], f);
  }
}

/** Site-level extras that are not tied to one building footprint. */
export function siteExtras(
  features: Features,
  ground: Ground,
  meshAt: (x: number, z: number) => MeshBuilder | null,
  log: (m: string) => void,
): void {
  let flag = 0;
  let stadiums = 0;
  for (const a of features.areas) {
    const outer = a.rings[0];
    if (!outer) continue;
    if (a.names.all.some((n) => /پارکی ئازادی|azadi park/i.test(n)) && flag === 0) {
      const [cx, cz] = centroid(outer);
      const m = meshAt(cx, cz);
      if (m) {
        kurdistanFlag(m, cx, ground.height(cx, cz), cz, 32, 9);
        flag++;
      }
    }
    if (a.names.all.some((n) => /یاریگای سلێمانی|sulaymaniyah stadium|sulaimani stadium/i.test(n)) && stadiums === 0) {
      const [cx, cz] = centroid(outer);
      const m = meshAt(cx, cz);
      if (m) {
        stadium(m, outer, ground);
        stadiums++;
      }
    }
  }
  let wheel = 0;
  for (const a of features.areas) {
    const outer = a.rings[0];
    if (
      !outer ||
      wheel > 0 ||
      !a.names.all.some((n) => /چاڤی لاند|chavy ?land|chaviland/i.test(n)) ||
      a.cls !== 'theme_park'
    )
      continue;
    const [cx, cz] = centroid(outer);
    const m = meshAt(cx, cz);
    if (m) {
      ferrisWheel(m, cx, ground.height(cx, cz), cz, 50, 0.4);
      wheel++;
    }
  }
  log(`09 landmarks: flag ${flag}, stadium ${stadiums}, ferris wheel ${wheel}`);
}
