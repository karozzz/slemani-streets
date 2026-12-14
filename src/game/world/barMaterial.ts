import { DoubleSide, MeshStandardNodeMaterial } from 'three/webgpu';
import { clamp, float, fract, abs, max, mix, smoothstep, uv, vertexColor } from 'three/tsl';
import type { StreetDressingConfig } from '../../content/streetDressing';

/**
 * Iron-bar panel material: the bar mask is computed from the panel's u coordinate (u counts tiles), anti-aliased with
 * fwidth and blended to the average coverage when bars get thinner than a couple of pixels (see `barCoverage.ts`).
 * Rendered as depth-writing transparency with a tiny cutoff, so there is no mip-average alpha-test cliff.
 */
export function createBarMaterial(bars: StreetDressingConfig['bars']): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({
    name: 'dressing_bars',
    side: DoubleSide,
    roughness: bars.roughness,
    transparent: true,
    depthWrite: true,
  });
  material.colorNode = vertexColor();
  const phase = uv().x.mul(bars.perTile);
  const w = max(phase.fwidth(), 1e-4);
  const d = abs(fract(phase).sub(0.5));
  const edge = clamp(
    float(bars.share / 2)
      .add(w.mul(0.5))
      .sub(d)
      .div(w),
    0,
    1,
  );
  material.opacityNode = mix(edge, float(bars.share), smoothstep(bars.blendStart, bars.blendEnd, w));
  material.alphaTest = bars.cutoff;
  return material;
}
