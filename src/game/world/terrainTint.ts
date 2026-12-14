import type { TerrainLook } from '../../content/terrain';
import type { TerrainShade } from '../../engine/render/TerrainMesh';

/**
 * Pure CPU side of the ground look: converts the content palette to linear RGB and decides each terrain vertex's
 * base colour and detail weights from its ground class, height, coarse slope / curvature and a large noise patch.
 * Unit-tested; the shader (TerrainMaterial) adds the fine detail on top.
 */
export type Rgb = readonly [number, number, number];

/** sRGB hex (#rrggbb) → linear RGB. */
export function hexToLinear(hex: string): Rgb {
  const v = parseInt(hex.slice(1), 16);
  const lin = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [lin((v >> 16) & 255), lin((v >> 8) & 255), lin(v & 255)];
}

export interface LinearLook {
  readonly ground: readonly Rgb[];
  readonly urbanYard: Rgb;
  readonly yard: TerrainLook['yard'];
  readonly weeds: Rgb;
  readonly dirt: Rgb;
  readonly dryGrass: Rgb;
  readonly lushGrass: Rgb;
  readonly fields: ReadonlyArray<{ readonly color: Rgb; readonly green: number }>;
  readonly mountain: Readonly<Record<keyof TerrainLook['mountain'], Rgb>>;
  readonly rules: TerrainLook['rules'];
}

export function linearLook(look: TerrainLook): LinearLook {
  const m = look.mountain;
  return {
    ground: look.ground.map(hexToLinear),
    urbanYard: hexToLinear(look.urbanYard),
    yard: look.yard,
    weeds: hexToLinear(look.weeds),
    dirt: hexToLinear(look.dirt),
    dryGrass: hexToLinear(look.dryGrass),
    lushGrass: hexToLinear(look.lushGrass),
    fields: look.fields.map((f) => ({ color: hexToLinear(f.color), green: f.green })),
    mountain: {
      grass: hexToLinear(m.grass),
      scrub: hexToLinear(m.scrub),
      gully: hexToLinear(m.gully),
      rock: hexToLinear(m.rock),
      rockDark: hexToLinear(m.rockDark),
      summit: hexToLinear(m.summit),
      plain: hexToLinear(m.plain),
      earth: hexToLinear(m.earth),
    },
    rules: look.rules,
  };
}

export function smoothstep(range: readonly [number, number], x: number): number {
  const t = Math.max(0, Math.min(1, (x - range[0]) / (range[1] - range[0])));
  return t * t * (3 - 2 * t);
}

/** Integer-lattice hash in [0, 1) (deterministic, no trig — identical on every platform). */
export function hash2i(i: number, j: number): number {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [0, 1). */
export function valueNoise2(x: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2i(i, j);
  const b = hash2i(i + 1, j);
  const c = hash2i(i, j + 1);
  const d = hash2i(i + 1, j + 1);
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

/** Inputs for one terrain vertex. */
export interface GroundSample {
  /** GroundClass id (0 bare … 6 farmland). */
  readonly cls: number;
  /** Height above Sara Square (m). */
  readonly h: number;
  /** Coarse slope (rise / run, ~125 m baseline). */
  readonly slope: number;
  /** Coarse Laplacian (m per m²): > 0 in hollows and gullies, < 0 on ridges. */
  readonly curvature: number;
  /** Large-scale noise patch in [0, 1). */
  readonly patch: number;
  /** False on the countryside outside the mapped city (bare ground there is fields and earth). */
  readonly inCity: boolean;
}

type Mutable = [number, number, number];

function mixInto(out: Mutable, a: Rgb, b: Rgb, t: number): Mutable {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

const tmpA: Mutable = [0, 0, 0];
const tmpB: Mutable = [0, 0, 0];
const tmpRock: Mutable = [0, 0, 0];

/**
 * Mountainside colour: grassy / oak-scrub slopes (patchy), greener in gullies, grey limestone on steep faces and
 * ridges, paler towards the summits. Returns the rock share (0–1).
 */
export function mountainTint(look: LinearLook, s: GroundSample, out: Mutable): number {
  const m = look.mountain;
  const r = look.rules;
  const curv = s.curvature * 1000;
  mixInto(out, m.grass, m.scrub, smoothstep([0.3, 0.75], s.patch));
  const gully = smoothstep([0, r.gullyCurvature], curv);
  mixInto(out, out, m.gully, gully * 0.8);
  const ridge = smoothstep([0, r.gullyCurvature], -curv);
  const summit = smoothstep(r.summitHeight, s.h);
  const rock = Math.min(1, smoothstep(r.rockSlope, s.slope + ridge * 0.12 + summit * 0.08) * (1 - gully * 0.7));
  mixInto(out, out, m.summit, summit * 0.55);
  mixInto(tmpRock, m.rock, m.rockDark, s.patch);
  mixInto(out, out, tmpRock, rock);
  return rock;
}

/** Base colour and detail weights for one terrain vertex. */
export function shadeGround(look: LinearLook, s: GroundSample, out: TerrainShade): void {
  const g = look.ground;
  const r = look.rules;
  const pick = (c: Rgb): void => {
    out.r = c[0];
    out.g = c[1];
    out.b = c[2];
  };
  out.veg = out.paved = out.farm = out.water = 0;
  out.weeds = 1;
  switch (s.cls) {
    case 1:
    case 4:
      pick(g[s.cls] ?? look.lushGrass);
      out.veg = 1;
      return;
    case 2:
      pick(g[2] ?? look.dirt);
      out.water = 1;
      return;
    case 3:
      pick(g[3] ?? look.dirt);
      out.paved = 1;
      return;
    case 6:
      pick(g[6] ?? look.lushGrass);
      out.farm = 1;
      return;
    default:
      break;
  }
  // Bare ground (and pale "sand"): urban earth in town, fields on the countryside plain, mountainside on slopes.
  const mountain = Math.max(smoothstep(r.mountainSlope, s.slope), smoothstep(r.mountainHeight, s.h));
  let lowland: Rgb;
  let farm = 0;
  let yard = 0;
  if (s.inCity) {
    const earth = (s.cls === 5 ? g[5] : g[0]) ?? look.dirt;
    if (s.cls === 5) {
      lowland = earth;
    } else {
      // Slemani's core is concrete and gravel courtyards; brown earth only on vacant-lot patches.
      yard = 1 - smoothstep(look.yard.vacantPatch, s.patch);
      lowland = mixInto(tmpB, earth, look.urbanYard, yard);
    }
  } else {
    lowland = mixInto(tmpB, look.mountain.plain, look.mountain.earth, smoothstep([0.45, 0.8], s.patch));
    farm = r.plainFields;
  }
  const rock = mountainTint(look, s, tmpA);
  const c = mixInto(tmpA, lowland, tmpA, mountain);
  pick(c);
  out.veg = mountain * (1 - rock);
  out.farm = farm * (1 - mountain);
  out.paved = look.yard.paved * yard * (1 - mountain);
}

/** Average of several shades weighted by `w` (used for far terrain cells that cover many ground classes). */
export function accumulateShade(acc: TerrainShade, s: TerrainShade, w: number): void {
  acc.r += s.r * w;
  acc.g += s.g * w;
  acc.b += s.b * w;
  acc.weeds += s.weeds * w;
  acc.veg += s.veg * w;
  acc.paved += s.paved * w;
  acc.farm += s.farm * w;
  acc.water += s.water * w;
}

/**
 * Counts the classes (low nibble) of the raster cells in columns c0..c1 and rows r0..r1 (clamped to the raster)
 * into `out` (length 16, cleared first). Returns the number of cells counted.
 */
export function countClasses(
  raster: Uint8Array,
  width: number,
  height: number,
  c0: number,
  r0: number,
  c1: number,
  r1: number,
  out: Uint32Array,
): number {
  out.fill(0);
  const ca = Math.max(0, c0);
  const cb = Math.min(width - 1, c1);
  const ra = Math.max(0, r0);
  const rb = Math.min(height - 1, r1);
  let total = 0;
  for (let r = ra; r <= rb; r++) {
    for (let c = ca; c <= cb; c++) {
      const cls = (raster[r * width + c] ?? 0) & 15;
      out[cls] = (out[cls] ?? 0) + 1;
      total++;
    }
  }
  return total;
}
