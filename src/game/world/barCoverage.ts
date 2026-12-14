/**
 * Coverage of a repeating iron-bar pattern, as seen by one pixel. Pure mirror of the shader in `barMaterial.ts`.
 * `phase` is the position in bar periods, `footprint` the periods one pixel spans (fwidth of the phase).
 * Up close the bar edge is a one-pixel linear ramp (anti-aliased); once a period shrinks toward two pixels the
 * result blends to the average coverage `share`, so distant fences read as a steady translucent band.
 */
export interface BarCoverageParams {
  readonly share: number;
  readonly blendStart: number;
  readonly blendEnd: number;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function barCoverage(phase: number, footprint: number, p: BarCoverageParams): number {
  const w = Math.max(footprint, 1e-4);
  const d = Math.abs(phase - Math.floor(phase) - 0.5);
  const edge = clamp01((p.share / 2 + w / 2 - d) / w);
  return edge + (p.share - edge) * smoothstep(p.blendStart, p.blendEnd, w);
}
