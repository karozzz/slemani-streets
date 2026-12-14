import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Vector3,
  type Matrix4,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  dot,
  float,
  fract,
  length,
  mix,
  normalize,
  positionWorld,
  pow,
  reflect,
  sin,
  smoothstep,
  sqrt,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl';
import { WATER, type WaterTuning } from '../../content/water';
import { NIGHT, SKY } from './nightUniforms';

/** Seconds on the water clock; held still on tiers whose water does not move. */
export const WATER_TIME = uniform(0);

/** A fountain jet found in a landmark model, in world space. */
export interface Jet {
  readonly x: number;
  readonly z: number;
  readonly baseY: number;
  readonly height: number;
}

type Detect = WaterTuning['detect'];

const byteOf = (a: BufferAttribute, i: number, c: number): number => Math.round(a.getComponent(i, c) * 255);

function isWater(s: BufferAttribute, i: number, d: Detect): boolean {
  return byteOf(s, i, 0) === d.waterRough && byteOf(s, i, 1) === 0 && byteOf(s, i, 2) === 0;
}

function isJet(s: BufferAttribute, i: number, d: Detect): boolean {
  const emit = byteOf(s, i, 2);
  return byteOf(s, i, 0) === d.jetRough && byteOf(s, i, 1) === 0 && emit >= d.jetEmit[0] && emit <= d.jetEmit[1];
}

/**
 * Takes the water triangles out of a landmark model's index and returns them as a world-space water surface with a
 * foam strip along every shore edge (`_foam` 1 at the edge, 0 inside), or null when the model has no water.
 */
export function splitWater(geometry: BufferGeometry, matrix: Matrix4, t: WaterTuning = WATER): BufferGeometry | null {
  const surface = geometry.getAttribute('_surface') as BufferAttribute | undefined;
  const index = geometry.getIndex();
  if (!surface || !index) return null;
  const ix = index.array;
  const kept: number[] = [];
  const water: number[] = [];
  for (let i = 0; i + 2 < ix.length; i += 3) {
    const a = ix[i] ?? 0;
    const b = ix[i + 1] ?? 0;
    const c = ix[i + 2] ?? 0;
    const into =
      isWater(surface, a, t.detect) && isWater(surface, b, t.detect) && isWater(surface, c, t.detect) ? water : kept;
    into.push(a, b, c);
  }
  if (water.length === 0) return null;
  geometry.setIndex(new BufferAttribute(Uint32Array.from(kept), 1));

  const pos = geometry.getAttribute('position') as BufferAttribute;
  const col = geometry.getAttribute('color') as BufferAttribute | undefined;
  const world = (i: number): Vector3 => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(matrix);
  const out = { p: [] as number[], c: [] as number[], f: [] as number[] };
  const push = (v: Vector3, rgb: readonly [number, number, number], foam: number): void => {
    out.p.push(v.x, v.y, v.z);
    out.c.push(...rgb);
    out.f.push(foam);
  };
  // Upward-facing winding, so single-sided shading works whichever way the source cap was wound.
  const tri = (
    a: Vector3,
    b: Vector3,
    c: Vector3,
    rgb: readonly [number, number, number],
    fa: number,
    fb: number,
    fc: number,
  ): void => {
    const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    push(a, rgb, fa);
    if (up >= 0) {
      push(b, rgb, fb);
      push(c, rgb, fc);
    } else {
      push(c, rgb, fc);
      push(b, rgb, fb);
    }
  };
  // Corners are not welded (one vertex per face corner), so edges are matched by position (mm).
  const key = (v: Vector3): string => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`;
  const edges = new Map<
    string,
    { a: Vector3; b: Vector3; opposite: Vector3; rgb: [number, number, number]; n: number }
  >();
  for (let i = 0; i < water.length; i += 3) {
    const v = [world(water[i] ?? 0), world(water[i + 1] ?? 0), world(water[i + 2] ?? 0)] as const;
    const first = water[i] ?? 0;
    const rgb: [number, number, number] = col ? [col.getX(first), col.getY(first), col.getZ(first)] : [0.3, 0.5, 0.55];
    tri(v[0], v[1], v[2], rgb, 0, 0, 0);
    for (let e = 0; e < 3; e++) {
      const a = v[e] as Vector3;
      const b = v[(e + 1) % 3] as Vector3;
      const ka = key(a);
      const kb = key(b);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const hit = edges.get(k);
      if (hit) hit.n++;
      else edges.set(k, { a, b, opposite: v[(e + 2) % 3] as Vector3, rgb, n: 1 });
    }
  }
  const { width, lift } = t.foam;
  for (const { a, b, opposite, rgb, n } of edges.values()) {
    if (n !== 1) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    let nx = -dz / len;
    let nz = dx / len;
    if ((opposite.x - a.x) * nx + (opposite.z - a.z) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const a0 = a.clone().setY(a.y + lift);
    const b0 = b.clone().setY(b.y + lift);
    const a1 = a0.clone().add(new Vector3(nx * width, 0, nz * width));
    const b1 = b0.clone().add(new Vector3(nx * width, 0, nz * width));
    tri(a0, b0, b1, rgb, 1, 1, 0);
    tri(a0, b1, a1, rgb, 1, 0, 0);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(out.p, 3));
  g.setAttribute(
    'normal',
    new Float32BufferAttribute(
      new Float32Array(out.p.length).map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  g.setAttribute('color', new Float32BufferAttribute(out.c, 3));
  g.setAttribute('_foam', new Float32BufferAttribute(out.f, 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** Clusters a landmark model's jet vertices (by `_surface`) into world-space jets: column centre, base and height. */
export function findJets(geometry: BufferGeometry, matrix: Matrix4, d: Detect = WATER.detect): Jet[] {
  const surface = geometry.getAttribute('_surface') as BufferAttribute | undefined;
  if (!surface) return [];
  const pos = geometry.getAttribute('position') as BufferAttribute;
  const v = new Vector3();
  const clusters: { sx: number; sz: number; n: number; lo: number; hi: number }[] = [];
  // ponytail: linear scan over clusters, fine for the few dozen jets of a park.
  for (let i = 0; i < surface.count; i++) {
    if (!isJet(surface, i, d)) continue;
    v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    const c = clusters.find((k) => Math.hypot(k.sx / k.n - v.x, k.sz / k.n - v.z) <= d.jetCluster);
    if (c) {
      c.sx += v.x;
      c.sz += v.z;
      c.n++;
      c.lo = Math.min(c.lo, v.y);
      c.hi = Math.max(c.hi, v.y);
    } else clusters.push({ sx: v.x, sz: v.z, n: 1, lo: v.y, hi: v.y });
  }
  return clusters
    .filter((c) => c.hi - c.lo >= d.jetMinHeight)
    .map((c) => ({ x: c.sx / c.n, z: c.sz / c.n, baseY: c.lo, height: c.hi - c.lo }));
}

/** Water surface: two crossing wave trains tilt the normal, fresnel picks the live sky gradient, foam at the shore. */
export function createWaterMaterial(t: WaterTuning = WATER): MeshStandardNodeMaterial {
  const { waves, fresnel: f, foam } = t;
  const p = positionWorld.xz;
  const k1 = (2 * Math.PI) / waves.length[0];
  const k2 = (2 * Math.PI) / waves.length[1];
  const d1 = vec2(0.8, 0.6);
  const d2 = vec2(-0.45, 0.89);
  const s1 = cos(dot(p, d1).sub(WATER_TIME.mul(waves.speed)).mul(k1));
  const s2 = cos(
    dot(p, d2)
      .sub(WATER_TIME.mul(waves.speed * 0.8))
      .mul(k2),
  ).mul(0.6);
  const slope = vec2(d1.mul(s1).add(d2.mul(s2))).mul(waves.strength);
  const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
  const view = normalize(cameraPosition.sub(positionWorld));
  const facing = clamp(dot(n, view), 0, 1);
  const fres = float(f.base)
    .add(pow(float(1).sub(facing), f.power).mul(1 - f.base))
    .mul(f.strength);
  const r = reflect(view.negate(), n);
  const sky = mix(SKY.horizon, SKY.zenith, clamp(r.y.mul(2), 0, 1));
  const shore = attribute('_foam', 'float');
  const ripple = sin(p.x.mul(3.1).add(WATER_TIME.mul(1.3)))
    .mul(sin(p.y.mul(2.7).sub(WATER_TIME)))
    .mul(0.5)
    .add(0.5);
  const froth = shore.mul(smoothstep(0.3, 0.75, shore.mul(0.6).add(ripple.mul(0.4)))).mul(foam.strength);
  const m = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.1 });
  m.name = 'water';
  m.normalNode = transformNormalToView(n);
  m.colorNode = mix(vertexColor().rgb.mul(float(1).sub(fres)), vec3(0.9, 0.93, 0.95), froth);
  m.emissiveNode = sky.mul(fres).mul(float(1).sub(froth));
  return m;
}

/**
 * One quad per spray particle (and per mist puff after them), all jets of a landmark in one geometry: `_jet` (x, base,
 * z, height), `_corner` (±1), `_seed` (phase 0..1, kind: 0 spray, 1 mist). The vertex shader flies them.
 */
export function createJetGeometry(jets: readonly Jet[], spray: number, mist: number): BufferGeometry {
  const quads = jets.length * (spray + mist);
  const jet = new Float32Array(quads * 16);
  const corner = new Float32Array(quads * 8);
  const seed = new Float32Array(quads * 8);
  const index = new Uint32Array(quads * 6);
  const corners = [-1, -1, 1, -1, 1, 1, -1, 1];
  let q = 0;
  for (const j of jets)
    for (let k = 0; k < spray + mist; k++, q++) {
      const kind = k < spray ? 0 : 1;
      // Golden-ratio phases spread a jet's particles evenly over its cycle.
      const phase = (k * 0.618034 + j.x * 0.37) % 1;
      for (let c = 0; c < 4; c++) {
        jet.set([j.x, j.baseY, j.z, j.height], (q * 4 + c) * 4);
        corner.set([corners[c * 2] ?? 0, corners[c * 2 + 1] ?? 0], (q * 4 + c) * 2);
        seed.set([phase, kind], (q * 4 + c) * 2);
      }
      index.set(
        [0, 1, 2, 0, 2, 3].map((o) => q * 4 + o),
        q * 6,
      );
    }
  const g = new BufferGeometry();
  // The vertex shader places every corner; `position` only gives the draw its vertex count.
  g.setAttribute('position', new Float32BufferAttribute(new Float32Array(quads * 12), 3));
  g.setAttribute('_jet', new Float32BufferAttribute(jet, 4));
  g.setAttribute('_corner', new Float32BufferAttribute(corner, 2));
  g.setAttribute('_seed', new Float32BufferAttribute(seed, 2));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** Spray sprites on a ballistic arc (apex = jet height), and slow night mist round the base lit by the lamps. */
export function createJetMaterial(t: WaterTuning = WATER): MeshBasicNodeMaterial {
  const jet = attribute('_jet', 'vec4');
  const corner = attribute('_corner', 'vec2');
  const seed = attribute('_seed', 'vec2');
  const mistKind = seed.y;
  const h = jet.w;
  // Flight time of a jet h high: 2·sqrt(2h/g).
  const ph = fract(WATER_TIME.div(sqrt(h.mul(8 / 9.81))).add(seed.x));
  const drift = fract(WATER_TIME.mul(0.08).add(seed.x));
  const spin = seed.x.mul(Math.PI * 2 * 13);
  const sprayR = h
    .mul(t.jets.spread)
    .mul(ph)
    .mul(fract(seed.x.mul(7.31)).mul(0.6).add(0.4));
  const mistR = fract(seed.x.mul(5.17)).mul(0.7).add(0.3).mul(t.mist.radius);
  const radius = mix(sprayR, mistR, mistKind);
  const angle = spin.add(WATER_TIME.mul(0.05).mul(mistKind));
  const y = mix(h.mul(ph).mul(float(1).sub(ph)).mul(4), h.mul(0.15).mul(drift).add(0.4), mistKind);
  const centre = vec3(jet.x.add(cos(angle).mul(radius)), jet.y.add(y), jet.z.add(sin(angle).mul(radius)));
  const size = mix(ph.add(1).mul(t.jets.size), float(t.mist.size), mistKind);
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = 'fountain_jets';
  m.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(centre, 1)).add(vec4(corner.mul(size), 0, 0)));
  const sprayFade = smoothstep(0, 0.08, ph)
    .mul(float(1).sub(ph.mul(0.6)))
    .mul(t.jets.opacity);
  const mistFade = sin(drift.mul(Math.PI)).mul(NIGHT.factor).mul(t.mist.opacity);
  const disc = float(1).sub(smoothstep(0.3, 1, length(corner)));
  m.opacityNode = disc.mul(mix(sprayFade, mistFade, mistKind));
  const day = mix(vec3(...t.jets.color), SKY.horizon, 0.3);
  const lit = vec3(...t.mist.lampColor)
    .mul(NIGHT.lamps.mul(0.6))
    .add(SKY.horizon.mul(0.4));
  m.colorNode = mix(day, lit, NIGHT.factor);
  return m;
}
