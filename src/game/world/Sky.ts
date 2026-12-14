import {
  BackSide,
  Mesh,
  MeshBasicNodeMaterial,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  type Node,
  type RenderTarget,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  clamp,
  dot,
  float,
  floor,
  length,
  max,
  mix,
  normalize,
  cameraProjectionMatrix,
  cameraViewMatrix,
  positionLocal,
  positionWorldDirection,
  pow,
  select,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
  densityFogFactor,
  fog,
  rangeFogFactor,
} from 'three/tsl';
import { LIGHTING, SUN_DIRECTION } from '../../content/lighting';
import { TIME_OF_DAY } from '../../content/timeOfDay';
import type { TierId } from '../../engine/render/QualityTiers';
import { SKY } from './nightUniforms';
import { hash2, valueNoise, type FloatNode, type Vec2Node } from './proceduralNodes';

const THRESHOLD_CLEAR = 0.74;
const THRESHOLD_OVERCAST = 0.4;
/** Per-octave domain rotation and lacunarity: breaks up the value-noise lattice so no axis stripes show. */
/** Clip depth of the dome as a fraction of w: just inside the far plane. */
const DOME_DEPTH = 0.99999;
/** Draws after opaque and transparent scene objects. */
const CLOUD_RENDER_ORDER = 1000;
const OCTAVE_ROTATION = 0.8;
const LACUNARITY = 2.03;

type Rgb = readonly [number, number, number];

/** The time-dependent sky inputs (the TSL node reads the same values from `SKY` uniforms). */
export interface SkyLook {
  readonly zenith: Rgb;
  readonly horizon: Rgb;
  /** Fog colour the lowest band of the sky fades into. */
  readonly haze: Rgb;
  readonly glow: Rgb;
  readonly sunDir: Rgb;
  /** Sun disc visibility (0 once it has set). */
  readonly sunDisc: number;
}

/** The daytime sky of `LIGHTING` (the look probes and the noon keys use). */
export const DAY_SKY: SkyLook = {
  zenith: LIGHTING.sky.zenith,
  horizon: LIGHTING.sky.horizon,
  haze: LIGHTING.sky.horizon,
  glow: LIGHTING.sky.glowColor,
  sunDir: SUN_DIRECTION,
  sunDisc: 1,
};

/**
 * Sky colour (linear RGB, before tone mapping) towards the unit direction (x, y, z), without stars and moon. The
 * TSL node below evaluates the same maths on the GPU; this copy is for unit tests and CPU-side colour matching.
 */
export function skyColorAt(
  dir: { readonly x: number; readonly y: number; readonly z: number },
  look: SkyLook = DAY_SKY,
): [number, number, number] {
  const { x, y, z } = dir;
  const s = LIGHTING.sky;
  const b = s.belowHorizon;
  if (y < 0) return [look.haze[0] * b, look.haze[1] * b, look.haze[2] * b];
  const t = Math.pow(Math.min(1, Math.max(0, y)), s.gradientPower);
  const band = smooth01(0, TIME_OF_DAY.horizonBand, y);
  const sd = look.sunDir;
  const sunDot = Math.max(0, x * sd[0] + y * sd[1] + z * sd[2]);
  const glow =
    Math.pow(sunDot, s.haloPower) * s.haloStrength + Math.pow(sunDot, s.discPower) * s.discStrength * look.sunDisc;
  const channel = (i: 0 | 1 | 2): number => {
    const gradient = look.horizon[i] + (look.zenith[i] - look.horizon[i]) * t;
    return look.haze[i] + (gradient - look.haze[i]) * band + glow * look.glow[i];
  };
  return [channel(0), channel(1), channel(2)];
}

function smooth01(lo: number, hi: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/** Cloud visibility (0..1) for a view direction of height `y`: 0 at and below the horizon, 1 overhead. */
export function cloudMaskAt(y: number): number {
  const c = LIGHTING.clouds;
  return smooth01(c.horizonFadeStart, c.horizonFadeEnd, y);
}

/** Cloud-shape noise, normalised to roughly [0, 1]: `octaves` value-noise layers, each rotated and doubled. */
function cloudFbm(p: Vec2Node, octaves: number): FloatNode {
  const cs = Math.cos(OCTAVE_ROTATION) * LACUNARITY;
  const sn = Math.sin(OCTAVE_ROTATION) * LACUNARITY;
  let q = p;
  let amp = 0.5;
  let norm = 0;
  let sum: FloatNode = float(0);
  for (let i = 0; i < octaves; i++) {
    sum = sum.add(valueNoise(q.x, q.y).mul(amp));
    norm += amp;
    amp *= 0.5;
    q = vec2(q.x.mul(cs).sub(q.y.mul(sn)), q.x.mul(sn).add(q.y.mul(cs))).add(vec2(17.3, 9.1));
  }
  return sum.div(norm);
}

/** Star field: one hashed star per lit grid cell of the view direction, a soft point at a random spot in it. */
function starField(d: Node<'vec3'>): FloatNode {
  const tod = TIME_OF_DAY;
  const p = d.mul(tod.starDensity);
  const cell = floor(p);
  const h = hash2(cell.x.add(cell.z.mul(157)), cell.y.add(cell.z.mul(0.37)));
  const lit = smoothstep(1 - tod.starShare, 1, h);
  const spot = vec3(hash2(cell.y, cell.x.add(11)), hash2(cell.z, cell.y.add(5)), hash2(cell.x, cell.z.add(3)))
    .mul(0.6)
    .add(0.2);
  const point = smoothstep(0.3, 0, length(p.sub(cell).sub(spot)));
  return lit.mul(point).mul(tod.starBrightness);
}

/**
 * Sky gradient with a warm sun glow, stars and the moon as a TSL node, for `scene.backgroundNode` and the
 * environment bake. Everything time-dependent comes from the `SKY` uniforms. It is cloud-free on purpose: three
 * draws the background over every pixel before the city, so it must stay cheap, and the PMREM filter would only turn
 * cloud detail into shimmer. Clouds live in `CloudDome`.
 */
export function createSkyNode(opts: { stars?: boolean } = {}): Node<'vec3'> {
  const s = LIGHTING.sky;
  const tod = TIME_OF_DAY;
  const withStars = opts.stars !== false;
  return Fn(() => {
    const d = positionWorldDirection;
    const up = pow(clamp(d.y, 0, 1), float(s.gradientPower));
    const band = smoothstep(0, tod.horizonBand, d.y);
    const sunDot = max(dot(d, SKY.sunDir), 0);
    const glow = pow(sunDot, float(s.haloPower))
      .mul(s.haloStrength)
      .add(pow(sunDot, float(s.discPower)).mul(s.discStrength).mul(SKY.sunDisc));
    const gradient = mix(SKY.horizon, SKY.zenith, up);
    let above = mix(SKY.haze, gradient, band).add(SKY.glow.mul(glow));
    const moonDot = max(dot(d, SKY.moonDir), 0);
    const moonLight = pow(moonDot, float(tod.moonDiscPower))
      .mul(tod.moonDiscStrength)
      .add(pow(moonDot, float(tod.moonHaloPower)).mul(tod.moonHaloStrength));
    above = above.add(vec3(...tod.moonDiscColor).mul(moonLight.mul(SKY.moon)));
    if (withStars) {
      // Stars fade out towards the haze near the horizon and around the moon.
      const fade = smoothstep(0.02, 0.25, d.y).mul(float(1).sub(pow(moonDot, float(8)).mul(SKY.moon)));
      above = above.add(vec3(0.9, 0.93, 1).mul(starField(d).mul(SKY.stars).mul(fade)));
    }
    return select(d.y.lessThan(0), SKY.haze.mul(s.belowHorizon), above);
  })();
}

/**
 * Cloud colour and alpha for a view direction. The direction is projected onto a plane at height `altitude`, so clouds
 * shrink towards the horizon; coverage rises there too. Self-shadowing probes the density once more towards the sun.
 */
function cloudLayer(d: Node<'vec3'>, sunDot: FloatNode, detail: TierId): { colour: Node<'vec3'>; alpha: FloatNode } {
  const c = LIGHTING.clouds;
  const octaves = c.octaves[detail];
  const wind = (c.windDirectionDeg * Math.PI) / 180;
  const windX = Math.cos(wind) * c.windSpeed;
  const windZ = Math.sin(wind) * c.windSpeed;
  const toSun = normalize(vec2(SKY.sunDir.x, SKY.sunDir.z).add(vec2(1e-4, 0))).mul(c.selfShadowOffset);

  const y = clamp(d.y, 0, 1);
  const plane = vec2(d.x, d.z)
    .div(y.add(c.altitude))
    .mul(c.scale)
    .add(vec2(time.mul(windX), time.mul(windZ)));
  const warped =
    detail === 'low' || c.warp === 0
      ? plane
      : plane.add(
          vec2(
            valueNoise(plane.x.mul(0.7), plane.y.mul(0.7)),
            valueNoise(plane.y.mul(0.7).add(31.7), plane.x.mul(0.7).add(7.9)),
          )
            .sub(0.5)
            .mul(c.warp * 2),
        );

  const coverage = clamp(float(c.coverage).add(float(1).sub(y).mul(c.horizonDensity)), 0, 1);
  const threshold = mix(float(THRESHOLD_CLEAR), float(THRESHOLD_OVERCAST), coverage);
  const densityAt = (p: Vec2Node): FloatNode =>
    smoothstep(threshold.sub(c.softness), threshold.add(c.softness), cloudFbm(p, octaves));

  const density = densityAt(warped);
  const occluder = densityAt(warped.add(toSun));
  const lit = float(1).sub(occluder.mul(c.selfShadowStrength)).sub(density.mul(0.15));
  const body = mix(SKY.cloudShadow, SKY.cloudLit, clamp(lit, 0, 1));
  const edge = density.mul(float(1).sub(density)).mul(4);
  const silver = pow(max(sunDot, 0), float(c.silverPower)).mul(c.silverStrength).mul(edge).mul(SKY.sunDisc);
  // The silver lining follows the cloud light, relative to the daytime cloud colour (unchanged by day).
  const silverTint = SKY.cloudLit.div(vec3(...c.sunlitColor));
  const colour = body.add(vec3(1.0, 0.95, 0.85).mul(silverTint).mul(silver));

  const fade = smoothstep(c.horizonFadeStart, c.horizonFadeEnd, d.y);
  const tinted = mix(SKY.haze, colour, smoothstep(0, 0.4, d.y));
  return { colour: tinted, alpha: density.mul(c.opacity).mul(fade) };
}

function buildCloudMaterial(detail: TierId): MeshBasicNodeMaterial {
  const sun = SKY.sunDir;
  const material = new MeshBasicNodeMaterial({ side: BackSide, transparent: true, depthTest: true, depthWrite: false });
  const dir = positionLocal.normalize();
  const layer = cloudLayer(dir, max(dot(dir, sun), 0), detail);
  material.colorNode = layer.colour;
  material.opacityNode = layer.alpha;
  /* Rotation-only view transform with the depth pinned just inside the far plane: the dome surrounds the camera at
   * any distance, terrain and buildings in front of it win the depth test, and it never gets clipped by `far`. */
  material.vertexNode = Fn(() => {
    const view = cameraViewMatrix.mul(vec4(positionLocal, 0));
    const clip = cameraProjectionMatrix.mul(vec4(view.xyz, 1));
    return vec4(clip.xy, clip.w.mul(DOME_DEPTH), clip.w);
  })();
  material.fog = false;
  return material;
}

/**
 * The cloud layer as a camera-independent unit dome, drawn after the opaque scene. The vertex stage pins it to the
 * far plane, so nothing needs to follow the camera and only pixels the sky shows through pay for the cloud shader.
 */
export class CloudDome {
  readonly mesh: Mesh;
  private readonly geometry = new SphereGeometry(1, 24, 12);
  private material: MeshBasicNodeMaterial;
  private tier: TierId;

  constructor(tier: TierId) {
    this.tier = tier;
    this.material = buildCloudMaterial(tier);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = CLOUD_RENDER_ORDER;
  }

  /** Recompiles for a tier's octave count; a no-op when it is already current. */
  setTier(tier: TierId): void {
    if (tier === this.tier) return;
    this.tier = tier;
    const old = this.material;
    this.material = buildCloudMaterial(tier);
    this.mesh.material = this.material;
    old.dispose();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Bakes the sky into a prefiltered environment map (PMREM) for ambient reflections on paint, glass and chrome. The
 * bake scene, its material and the PMREM generator are built once and every re-bake renders into the same target,
 * so the day/night re-bakes compile nothing and allocate no new textures. The renderer must be initialised.
 */
export class SkyEnvironmentBaker {
  private parts: { scene: Scene; material: MeshBasicNodeMaterial; geometry: SphereGeometry } | null = null;
  private generator: PMREMGenerator | null = null;
  private target: RenderTarget | null = null;

  constructor(private readonly renderer: WebGPURenderer) {}

  /** Renders the current sky (the `SKY` uniforms) into the environment map; null when the backend cannot. */
  bake(): Texture | null {
    if (this.parts === null) {
      const scene = new Scene();
      const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
      material.colorNode = createSkyNode({ stars: false });
      material.fog = false;
      material.toneMapped = false;
      const geometry = new SphereGeometry(50, 32, 16);
      scene.add(new Mesh(geometry, material));
      this.parts = { scene, material, geometry };
    }
    this.generator ??= new PMREMGenerator(this.renderer);
    try {
      this.target = this.generator.fromScene(this.parts.scene, 0, 0.1, 100, {
        size: LIGHTING.environmentSize,
        renderTarget: this.target,
      });
      return this.target.texture;
    } catch {
      return null;
    }
  }

  /** Frees the map and the bake resources; a later `bake` builds them again. */
  dispose(): void {
    this.target?.dispose();
    this.target = null;
    this.generator?.dispose();
    this.generator = null;
    if (this.parts !== null) {
      this.parts.geometry.dispose();
      this.parts.material.dispose();
      this.parts = null;
    }
  }
}

/**
 * Distance haze: the usual squared-exponential fog, plus a fade that reaches the full haze colour just before the
 * camera's far plane (from `LIGHTING.farFade` of it). Exponential fog alone is only ~70–85 % dense at the far plane,
 * so far terrain ended in a visible clipped edge against the horizon; the haze colour is the `SKY.haze` uniform the
 * lowest band of the sky fades into, so the fade is seamless at any time of day.
 */
export class HazeFog {
  private readonly density = uniform(0);
  private readonly fadeStart = uniform(0);
  private readonly fadeEnd = uniform(1);
  readonly node: Node<'vec4'>;
  /** How much haze covers a fragment (0 clear, 1 fully hazed), for additive effects that must not use the fog. */
  readonly factor: FloatNode;

  constructor() {
    this.factor = max(densityFogFactor(this.density), rangeFogFactor(this.fadeStart, this.fadeEnd));
    this.node = fog(SKY.haze, this.factor);
  }

  /** Squared-exponential density (per metre) and the camera far distance (m). */
  set(density: number, far: number): void {
    this.density.value = density;
    this.fadeStart.value = far * LIGHTING.farFade[0];
    this.fadeEnd.value = far * LIGHTING.farFade[1];
  }
}
