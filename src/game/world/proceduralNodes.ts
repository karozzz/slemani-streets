import type { Node } from 'three/webgpu';
import {
  abs,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalViewGeometry,
  normalize,
  positionView,
  select,
  sin,
  smoothstep,
  vec2,
  vec3,
} from 'three/tsl';

export type FloatNode = Node<'float'>;
export type Vec2Node = Node<'vec2'>;
export type Vec3Node = Node<'vec3'>;

/** Lifts a plain number to a float node. */
export function num(x: FloatNode | number): FloatNode {
  return typeof x === 'number' ? float(x) : x;
}

/** Cheap 2D hash in [0, 1); inputs are wrapped first so large world coordinates keep full float precision. */
export function hash2(a: FloatNode, b: FloatNode | number): FloatNode {
  const wa = fract(a.div(289)).mul(289);
  const wb = fract(num(b).div(289)).mul(289);
  return fract(sin(dot(vec2(wa, wb), vec2(12.9898, 78.233))).mul(43758.5453));
}

export type Rgb = readonly [number, number, number];

/** Picks one colour of `colors` from a hash in [0, 1) with a select chain. */
export function palette(colors: readonly Rgb[], h: FloatNode): Vec3Node {
  const n = colors.length;
  const last = colors[n - 1] as Rgb;
  let node: Vec3Node = vec3(last[0], last[1], last[2]);
  for (let i = n - 2; i >= 0; i--) {
    const c = colors[i] as Rgb;
    node = select(h.lessThan((i + 1) / n), vec3(c[0], c[1], c[2]), node);
  }
  return node;
}

/** Smooth value noise in [0, 1] from the hash (patches, stains, streaks). */
export function valueNoise(x: FloatNode, y: FloatNode): FloatNode {
  const ix = floor(x);
  const iy = floor(y);
  const fx = fract(x);
  const fy = fract(y);
  const ux = fx.mul(fx).mul(float(3).sub(fx.mul(2)));
  const uy = fy.mul(fy).mul(float(3).sub(fy.mul(2)));
  const a = hash2(ix, iy);
  const b = hash2(ix.add(1), iy);
  const c = hash2(ix, iy.add(1));
  const d = hash2(ix.add(1), iy.add(1));
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

/** 1 inside [lo, hi] of `x`, soft over `aa` at both edges. */
export function inRange(
  x: FloatNode,
  lo: FloatNode | number,
  hi: FloatNode | number,
  aa: FloatNode | number,
): FloatNode {
  const l = num(lo);
  const h = num(hi);
  return smoothstep(l.sub(aa), l, x).mul(float(1).sub(smoothstep(h, h.add(aa), x)));
}

/** Thin line mask at the integer crossings of `x` (a groove every 1 unit), `half` wide in the same units. */
export function gridLine(x: FloatNode, half: FloatNode | number, aa: FloatNode | number): FloatNode {
  const d = abs(fract(x.add(0.5)).sub(0.5));
  const w = num(half);
  return float(1).sub(smoothstep(w, w.add(aa), d));
}

/**
 * Procedural bump: perturbs the geometric view-space normal by the screen-space gradient of `height` (metres),
 * after Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU" (unnormalised surface derivatives, so the
 * bump keeps its real-world size at any distance). The result is meant for `material.normalNode`.
 *
 * `maxSlope` caps the tilt (tan of the angle off the geometric normal). Steps in `height` that are only a pixel or
 * two wide (joints, slab bands, frames seen from afar) give huge per-quad gradients; uncapped, every 2 × 2 pixel
 * quad straddling such an edge tilts hard while its neighbour does not, which draws dark dashes along the edge.
 */
export function bumpNormal(height: FloatNode, maxSlope: number): Vec3Node {
  const sigmaX = dFdx(positionView);
  const sigmaY = dFdy(positionView);
  const n = normalViewGeometry;
  const r1 = cross(sigmaY, n);
  const r2 = cross(n, sigmaX);
  const det = dot(sigmaX, r1);
  const scale = max(abs(det), 1e-12);
  const grad = r1
    .mul(dFdx(height))
    .add(r2.mul(dFdy(height)))
    .mul(det.sign());
  const limit = min(float(1), scale.mul(maxSlope).div(max(length(grad), 1e-20)));
  return normalize(n.mul(scale).sub(grad.mul(limit)));
}
