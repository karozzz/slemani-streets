import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardNodeMaterial,
  type Node,
  type UniformNode,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cos,
  distance,
  float,
  fract,
  mix,
  positionGeometry,
  select,
  sin,
  smoothstep,
  step,
  time,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import type { GrassFieldConfig, GrassTier, TerrainLook } from '../../content/terrain';
import { radialOrder, tuftJitter, windowStart, wrap, type TuftJitter } from './grassScatter';
import { groundPatterns, valueNoise } from './TerrainMaterial';
import { hash2i } from './terrainTint';

type FloatNode = Node<'float'>;
type Vec3Node = Node<'vec3'>;
type FloatUniform = UniformNode<'float', number>;

/** What a tuft stands on: vegetation (parks, gardens, mountain grass), a field, or weeds on urban earth. */
export const TuftKind = { veg: 0, field: 1, weed: 2 } as const;
export type TuftKind = (typeof TuftKind)[keyof typeof TuftKind];

export interface TuftGround {
  /** Ground height (m) at the tuft. */
  h: number;
  /** Base ground colour (linear RGB) at the tuft. */
  r: number;
  g: number;
  b: number;
  kind: TuftKind;
}

/** Outcome of a ground query: a tuft, no tuft here, or data not streamed in yet (ask again later). */
export const TuftSample = { place: 0, none: 1, pending: 2 } as const;
export type TuftSample = (typeof TuftSample)[keyof typeof TuftSample];

/** Ground lookups for the tufts, implemented by City (terrain tiles, ground classes, keep-out masks). */
export type TuftGroundSource = (x: number, z: number, rand: number, out: TuftGround) => TuftSample;

const UNSET = -0x7fffffff;

/** Unit tuft: `blades` thin triangles of height ≤ 1 leaning out from a disc of radius `spread` (metres). */
function tuftGeometry(blades: number, spread: number): { position: Float32Array; tip: Float32Array } {
  const position = new Float32Array(blades * 9);
  const tip = new Float32Array(blades * 3);
  for (let b = 0; b < blades; b++) {
    const a = hash2i(b, 1) * Math.PI * 2;
    const rad = Math.sqrt(hash2i(b, 2)) * spread;
    const bx = Math.cos(a) * rad;
    const bz = Math.sin(a) * rad;
    const face = hash2i(b, 3) * Math.PI;
    const half = 0.03 + hash2i(b, 4) * 0.016;
    const fx = Math.cos(face) * half;
    const fz = Math.sin(face) * half;
    const lean = 0.08 + hash2i(b, 5) * 0.14;
    const height = 0.6 + hash2i(b, 6) * 0.4;
    const o = b * 9;
    position.set(
      [bx - fx, 0, bz - fz, bx + fx, 0, bz + fz, bx + Math.cos(a) * lean, height, bz + Math.sin(a) * lean],
      o,
    );
    tip.set([0, 0, height], b * 3);
  }
  return { position, tip };
}

/**
 * Grass tufts around the camera: one instanced draw call of crossed blade triangles, scattered on a jittered grid
 * that moves with the camera (toroidal slots, a bounded number re-scattered per frame, no per-frame allocation).
 * Tufts take the terrain colour (shared macro noise), skip dirt patches and bare fields, sway in the wind and shrink
 * away towards the edge of the radius.
 */
export class GrassField {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly tuft: InstancedBufferAttribute;
  private readonly tint: InstancedBufferAttribute;
  private readonly radiusUniform: FloatUniform;
  private tier: GrassTier;
  private size = 0;
  private slotI = new Int32Array(0);
  private slotJ = new Int32Array(0);
  /** Window cells nearest the camera first, so a teleport fills in around the player first. */
  private order: Uint32Array = new Uint32Array(0);
  private readonly jitter: TuftJitter = { u: 0, v: 0, r: 0 };
  /**
   * Window start the last full scan ended settled at: every slot holds its cell and none is waiting for terrain. While
   * the window stays there, `update` has nothing to do and skips the scan over all slots.
   */
  private settledI = UNSET;
  private settledJ = UNSET;
  private readonly ground: TuftGround = { h: 0, r: 0, g: 0, b: 0, kind: TuftKind.veg };

  constructor(
    config: GrassFieldConfig,
    look: TerrainLook,
    tier: GrassTier,
    private readonly source: TuftGroundSource,
  ) {
    this.tier = tier;
    const { position, tip } = tuftGeometry(config.blades, config.spread);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    const normals = new Float32Array(position.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geometry.setAttribute('normal', new BufferAttribute(normals, 3));
    geometry.setAttribute('_tip', new BufferAttribute(tip, 1));
    const max = GrassField.slotCount(config);
    this.tuft = new InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.tint = new InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.tuft.setUsage(35048); // DynamicDrawUsage
    this.tint.setUsage(35048);
    geometry.setAttribute('_tuft', this.tuft);
    geometry.setAttribute('_tuftTint', this.tint);
    geometry.instanceCount = 0;
    this.geometry = geometry;

    const { material, radius } = createGrassMaterial(config, look);
    this.radiusUniform = radius;
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
    this.resize();
  }

  /** Slots needed by the densest tier (the instance buffers are allocated once). */
  static slotCount(config: GrassFieldConfig): number {
    let max = 0;
    for (const t of [config.tiers.high, config.tiers.medium, config.tiers.low]) {
      max = Math.max(max, GrassField.sizeFor(t) ** 2);
    }
    return max;
  }

  private static sizeFor(t: GrassTier): number {
    return t.radius > 0 ? Math.ceil((t.radius * 2) / t.cell) : 0;
  }

  setTier(tier: GrassTier): void {
    if (tier === this.tier) return;
    this.tier = tier;
    this.resize();
  }

  private resize(): void {
    this.size = GrassField.sizeFor(this.tier);
    const n = this.size * this.size;
    this.slotI = new Int32Array(n).fill(UNSET);
    this.slotJ = new Int32Array(n).fill(UNSET);
    (this.tuft.array as Float32Array).fill(0);
    this.tuft.needsUpdate = true;
    this.geometry.instanceCount = n;
    this.radiusUniform.value = this.tier.radius;
    this.mesh.visible = n > 0;
    this.order = radialOrder(this.size);
    this.settledI = UNSET;
    this.settledJ = UNSET;
  }

  /**
   * Forgets the tufts of every slot whose cell overlaps the square [x0, x0 + size) x [z0, z0 + size) (a chunk whose
   * terrain was replaced or unloaded), so the next `update` scatters them again from the ground source.
   */
  invalidate(x0: number, z0: number, size: number): void {
    const cell = this.tier.cell;
    const iMin = Math.floor(x0 / cell);
    const iMax = Math.ceil((x0 + size) / cell) - 1;
    const jMin = Math.floor(z0 / cell);
    const jMax = Math.ceil((z0 + size) / cell) - 1;
    for (let s = 0; s < this.slotI.length; s++) {
      const wi = this.slotI[s] as number;
      const wj = this.slotJ[s] as number;
      if (wi === UNSET || wi < iMin || wi > iMax || wj < jMin || wj > jMax) continue;
      this.slotI[s] = UNSET;
      this.slotJ[s] = UNSET;
    }
    this.settledI = UNSET;
    this.settledJ = UNSET;
  }

  /** Re-scatters slots whose cell left the window around (x, z), nearest first, at most `perFrame` per call. */
  update(x: number, z: number): void {
    const size = this.size;
    if (size === 0) return;
    const cell = this.tier.cell;
    const i0 = windowStart(x, size, cell);
    const j0 = windowStart(z, size, cell);
    if (i0 === this.settledI && j0 === this.settledJ) return;
    const n = size * size;
    const tuft = this.tuft.array as Float32Array;
    const tint = this.tint.array as Float32Array;
    const g = this.ground;
    const jit = this.jitter;
    let budget = this.tier.perFrame;
    let changed = false;
    let waiting = false;
    let k = 0;
    for (; k < n && budget > 0; k++) {
      const o = this.order[k] ?? 0;
      const wi = i0 + (o % size);
      const wj = j0 + Math.floor(o / size);
      const s = wrap(wj, size) * size + wrap(wi, size);
      if (this.slotI[s] === wi && this.slotJ[s] === wj) continue;
      budget--;
      tuftJitter(wi, wj, jit);
      const px = (wi + jit.u) * cell;
      const pz = (wj + jit.v) * cell;
      const res = this.source(px, pz, jit.r, g);
      if (res === TuftSample.pending) {
        waiting = true;
        if (tuft[s * 4 + 3] !== 0) {
          tuft[s * 4 + 3] = 0;
          changed = true;
        }
        continue;
      }
      this.slotI[s] = wi;
      this.slotJ[s] = wj;
      changed = true;
      if (res === TuftSample.none) {
        tuft[s * 4 + 3] = 0;
        continue;
      }
      tuft[s * 4] = px;
      tuft[s * 4 + 1] = g.h;
      tuft[s * 4 + 2] = pz;
      tuft[s * 4 + 3] = 0.5 + jit.r;
      tint[s * 4] = g.r;
      tint[s * 4 + 1] = g.g;
      tint[s * 4 + 2] = g.b;
      tint[s * 4 + 3] = g.kind;
    }
    if (k === n && !waiting) {
      this.settledI = i0;
      this.settledJ = j0;
    }
    if (changed) {
      this.tuft.needsUpdate = true;
      this.tint.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as MeshStandardNodeMaterial).dispose();
  }
}

function createGrassMaterial(
  config: GrassFieldConfig,
  look: TerrainLook,
): { material: MeshStandardNodeMaterial; radius: FloatUniform } {
  const pat = groundPatterns(look);
  const tuft = attribute('_tuft', 'vec4');
  const tint = attribute('_tuftTint', 'vec4');
  const tip = attribute('_tip', 'float');
  const radius = uniform(1);
  const local = positionGeometry;
  const x: FloatNode = tuft.x;
  const z: FloatNode = tuft.z;

  // Visibility: tufts shrink away with distance, on dirt patches, on bare fields and outside weed patches.
  const { macro, dry } = pat.macro(x, z);
  const meso = valueNoise(x.div(look.detail.meso), z.div(look.detail.meso));
  const field = pat.field(x, z);
  const kind = tint.w;
  const isField = kind.greaterThan(0.5).and(kind.lessThan(1.5));
  const isWeed = kind.greaterThan(1.5);
  const vegKeep = float(1).sub(pat.dirt(dry, meso));
  const keep = select(
    isWeed,
    pat.weeds(dry, meso),
    select(isField, field.green.mul(smoothstep(1.5, 3, field.edge)), vegKeep),
  );
  const camDist = distance(cameraPosition.xz, vec2(x, z));
  const fade = float(1).sub(smoothstep(radius.mul(0.55), radius, camDist));
  const height = mix(float(config.height[0]), float(config.height[1]), fract(tuft.w))
    .mul(keep)
    .mul(fade)
    .mul(step(0.01, tuft.w));
  // Hidden and fully faded tufts collapse to a point (zero-area triangles draw nothing).
  const spread = smoothstep(0, 0.04, height).mul(fade.mul(0.5).add(0.5));

  // Per-tuft rotation, then wind sway on the upper blade.
  const angle = fract(x.mul(0.37).add(z.mul(0.71))).mul(Math.PI * 2);
  const ca = cos(angle);
  const sa = sin(angle);
  const lx = local.x.mul(ca).sub(local.z.mul(sa));
  const lz = local.x.mul(sa).add(local.z.mul(ca));
  const phase = time.mul(config.swaySpeed).add(x.mul(0.35)).add(z.mul(0.27));
  const gust = sin(phase)
    .mul(0.7)
    .add(sin(phase.mul(2.3).add(1.7)).mul(0.3));
  const bend = local.y.mul(local.y).mul(gust).mul(config.sway).mul(height.mul(2.5).min(1));
  const world = vec3(
    x.add(lx.mul(spread)).add(bend),
    tuft.y.sub(0.04).add(local.y.mul(height)),
    z.add(lz.mul(spread)).add(bend.mul(0.6)),
  );

  // Colour: the terrain's own patterns at the tuft root, darker at the base and lighter at the tips.
  const base: Vec3Node = vec3(tint.x, tint.y, tint.z);
  const vegC = pat.vegetation(base, macro, dry, meso);
  const fieldC = mix(field.color, base, 0.2).mul(macro.mul(0.25).add(0.88));
  const weedC = pat.colors.weeds.mul(macro.mul(0.3).add(0.85));
  const rootColor = varying(select(isWeed, weedC, select(isField, fieldC, vegC)));
  // Blades read against the ground by their gradient: dark roots, sunlit yellower tips, per-tuft brightness.
  const tuftTone = fract(tuft.w.mul(7.31)).mul(0.3).add(0.85);
  const shade = varying(
    vec3(tip.mul(0.85).add(0.5))
      .mul(mix(vec3(1, 1, 1), vec3(1.12, 1.08, 0.78), tip))
      .mul(tuftTone),
  );

  const material = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0, side: DoubleSide });
  material.name = 'grass';
  material.positionNode = world;
  material.colorNode = rootColor.mul(shade);
  // Lit like the ground under it on both sides (a flipped back-face normal would turn blades black).
  material.normalNode = transformNormalToView(vec3(0, 1, 0));
  return { material, radius };
}
