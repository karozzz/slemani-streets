/** Rec. 709 luma weights (linear RGB). */
export const LUMA: readonly [number, number, number] = [0.2126, 0.7152, 0.0722];
/** Mid grey in linear light: the contrast pivot. */
export const GREY_PIVOT = 0.18;
/** Upper bound for a graded HDR channel; keeps a stray sun-disc value from poisoning later passes. */
export const GRADE_MAX = 64;

type Rgb = readonly [number, number, number];

/** Structural twin of the `content/postfx` grade block (engine code does not import content). */
export interface GradeSettings {
  readonly contrast: number;
  readonly saturation: number;
  readonly shadowTint: Rgb;
  readonly highlightTint: Rgb;
  readonly lift: number;
  readonly vignette: { readonly radius: number };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Corner darkening multiplier at screen position (u, v) in 0..1; 1 inside `radius`, falling to `1 - strength`. */
export function vignetteFactor(u: number, v: number, strength: number, radius: number): number {
  const d = Math.hypot(u - 0.5, v - 0.5) * Math.SQRT2;
  return 1 - strength * smoothstep(radius, 1, d);
}

/**
 * CPU copy of the GPU grade (see PostFX): contrast around mid grey, saturation about luma, split toning by luma,
 * lift, vignette. Input and output are linear RGB; the result is finite and within [0, GRADE_MAX].
 */
export function gradeColor(
  rgb: Rgb,
  grade: GradeSettings,
  vignetteStrength: number,
  u = 0.5,
  v = 0.5,
): [number, number, number] {
  const vig = vignetteFactor(u, v, vignetteStrength, grade.vignette.radius);
  const clean = (x: number): number => (Number.isFinite(x) ? Math.max(x, 0) : 0);
  const contrasted = (x: number): number => GREY_PIVOT * Math.pow(clean(x) / GREY_PIVOT, grade.contrast);
  const c: Rgb = [contrasted(rgb[0]), contrasted(rgb[1]), contrasted(rgb[2])];
  const luma = c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];
  const t = luma / (luma + GREY_PIVOT * 2);
  const channel = (i: 0 | 1 | 2): number => {
    const saturated = luma + (c[i] - luma) * grade.saturation;
    const tint = grade.shadowTint[i] + (grade.highlightTint[i] - grade.shadowTint[i]) * t;
    const value = (saturated * tint + grade.lift) * vig;
    return Math.min(GRADE_MAX, Math.max(0, Number.isFinite(value) ? value : 0));
  };
  return [channel(0), channel(1), channel(2)];
}
