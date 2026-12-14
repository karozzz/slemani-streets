import { RenderPipeline, Vector3, type Camera, type Node, type Scene, type WebGPURenderer } from 'three/webgpu';
import {
  Fn,
  clamp,
  unpackRGBToNormal,
  packNormalToRGB,
  dot,
  float,
  length,
  max,
  mix,
  mrt,
  normalView,
  output,
  pow,
  renderOutput,
  sample,
  smoothstep,
  uniform,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import { pass } from 'three/tsl';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { GRADE_MAX, GREY_PIVOT, LUMA, type GradeSettings } from './ColorGrade';
import type { TierId } from './QualityTiers';

export { gradeColor, vignetteFactor } from './ColorGrade';

export type AntiAliasMode = 'msaa' | 'fxaa' | 'none';

/** Structural twin of the `content/postfx` block (engine code does not import content). */
export interface PostFxSettings {
  readonly antiAlias: Record<TierId, { readonly mode: AntiAliasMode; readonly samples?: number }>;
  readonly ao: Record<TierId, AoSettings | null>;
  readonly grade: GradeSettings & {
    readonly vignette: { readonly strength: Record<TierId, number>; readonly radius: number };
  };
}

export interface AoSettings {
  readonly samples: number;
  readonly radius: number;
  readonly strength: number;
  readonly resolution: number;
}

type PassNode = ReturnType<typeof pass>;
type AoNode = ReturnType<typeof gtao>;
type DenoisePassNode = ReturnType<typeof denoise>;
type OutputNode = RenderPipeline['outputNode'];

interface PipelineLookup {
  get(renderObject: unknown): { pipeline?: unknown };
  getForRender(renderObject: unknown, promises?: Promise<void>[] | null): unknown;
}

/** Programs started on the driver's threads so far, and how many of them are still building. */
export interface ProgramBuilds {
  started: number;
  building: number;
}

/**
 * Makes three build every new program on the driver's own threads (KHR_parallel_shader_compile) instead of one by
 * one on the main thread: an object whose program is still building is skipped until it is ready, so a new kind of
 * object streaming in shows up a few frames later instead of freezing the frame. An object that already has a
 * program (its material changed) still rebuilds in place, so it never blinks out. Without the extension three builds
 * in place, as before. Call once, after the renderer's `init`.
 */
export function buildProgramsInParallel(renderer: WebGPURenderer): ProgramBuilds {
  const builds: ProgramBuilds = { started: 0, building: 0 };
  const pipelines = (renderer as unknown as { _pipelines?: PipelineLookup })._pipelines;
  if (!pipelines || typeof pipelines.getForRender !== 'function' || typeof pipelines.get !== 'function') {
    console.warn('three internals changed: new programs build one by one, blocking');
    return builds;
  }
  const get = pipelines.getForRender;
  const built = (): void => {
    builds.building--;
  };
  pipelines.getForRender = (renderObject, promises = null) => {
    if (promises !== null || pipelines.get(renderObject).pipeline !== undefined) {
      return get.call(pipelines, renderObject, promises);
    }
    const started: Promise<void>[] = [];
    const pipeline = get.call(pipelines, renderObject, started);
    for (const p of started) {
      builds.started++;
      builds.building++;
      p.then(built, built);
    }
    return pipeline;
  };
  return builds;
}

/**
 * Output stage (ADR-031): the scene renders into an offscreen target, one TSL function grades it in linear light,
 * then tone mapping + sRGB output run, then FXAA where the tier asks for it. MSAA tiers resolve the multisampled
 * target instead and skip FXAA. The pipeline reads the drawing-buffer size every frame, so resizes, the dynamic
 * pixel ratio and context recovery need nothing extra here.
 */
export class PostFX {
  private readonly pipeline: RenderPipeline;
  private readonly settings: PostFxSettings;
  private readonly vignetteStrength = uniform(0);
  /** Grade values as uniforms, so the time of day can move them every frame without a rebuild. */
  private readonly contrast = uniform(1);
  private readonly saturation = uniform(1);
  private readonly shadowTint = uniform(new Vector3(1, 1, 1));
  private readonly highlightTint = uniform(new Vector3(1, 1, 1));
  private readonly lift = uniform(0);
  private scenePass: PassNode | null = null;
  private aoPass: AoNode | null = null;
  private denoisePass: DenoisePassNode | null = null;
  private built: { mode: AntiAliasMode; samples: number; ao: AoSettings | null } | null = null;

  constructor(
    renderer: WebGPURenderer,
    private readonly scene: Scene,
    private readonly camera: Camera,
    settings: PostFxSettings,
  ) {
    this.settings = settings;
    this.pipeline = new RenderPipeline(renderer);
    this.setGrade(settings.grade);
  }

  /** Sets the colour grade (contrast, saturation, split tints, lift); the vignette radius stays as configured. */
  setGrade(g: Omit<GradeSettings, 'vignette'>): void {
    this.contrast.value = g.contrast;
    this.saturation.value = g.saturation;
    this.shadowTint.value.set(g.shadowTint[0], g.shadowTint[1], g.shadowTint[2]);
    this.highlightTint.value.set(g.highlightTint[0], g.highlightTint[1], g.highlightTint[2]);
    this.lift.value = g.lift;
  }

  /** Applies a tier: the vignette strength is a uniform; the node graph is rebuilt only when the AA mode changes. */
  setTier(id: TierId): void {
    this.vignetteStrength.value = this.settings.grade.vignette.strength[id];
    const aa = this.settings.antiAlias[id];
    const samples = aa.mode === 'msaa' ? (aa.samples ?? 4) : 0;
    const ao = this.settings.ao[id];
    const b = this.built;
    if (b !== null && b.mode === aa.mode && b.samples === samples && b.ao === ao) return;
    this.build(aa.mode, samples, ao);
  }

  render(): void {
    if (this.built === null) this.setTier('high');
    this.pipeline.render();
  }

  dispose(): void {
    this.scenePass?.dispose();
    this.scenePass = null;
    this.aoPass?.dispose();
    this.aoPass = null;
    this.denoisePass?.dispose();
    this.denoisePass = null;
    this.pipeline.dispose();
  }

  private build(mode: AntiAliasMode, samples: number, ao: AoSettings | null): void {
    this.scenePass?.dispose();
    this.aoPass?.dispose();
    this.aoPass = null;
    this.denoisePass?.dispose();
    this.denoisePass = null;
    const scenePass = pass(this.scene, this.camera, { samples });
    this.scenePass = scenePass;
    let color: Node<'vec4'> = scenePass;
    if (ao) {
      // GTAO from the depth buffer and a view-normal MRT target, applied to the lit colour (no pre-pass: it also
      // dims direct light a little, which `strength` keeps in check).
      scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
      const normals = scenePass.getTextureNode('normal');
      const depth = scenePass.getTextureNode('depth');
      const normal = sample((at) => unpackRGBToNormal(normals.sample(at)));
      const aoPass = gtao(depth, normal, this.camera);
      aoPass.resolutionScale = ao.resolution;
      aoPass.samples.value = ao.samples;
      aoPass.radius.value = ao.radius;
      // GTAO's per-pixel noise reads as a stipple without three's edge-aware denoise pass.
      const clean = denoise(aoPass.getTextureNode(), depth, normal, this.camera);
      this.aoPass = aoPass;
      this.denoisePass = clean;
      // The addon typings declare DenoiseNode as an untyped TempNode; it outputs the filtered vec4.
      const occlusion = mix(float(1), (clean as unknown as Node<'vec4'>).r, ao.strength);
      color = scenePass.getTextureNode('output').mul(vec4(vec3(occlusion), 1));
    }
    const graded = this.grade(color);
    if (mode === 'fxaa') {
      this.pipeline.outputColorTransform = false;
      this.pipeline.outputNode = fxaa(renderOutput(graded)) as OutputNode;
    } else {
      this.pipeline.outputColorTransform = true;
      this.pipeline.outputNode = graded as OutputNode;
    }
    this.pipeline.needsUpdate = true;
    this.built = { mode, samples, ao };
  }

  /** The GPU twin of `gradeColor`. */
  private grade(source: Node<'vec4'>) {
    const g = this.settings.grade;
    const contrast = this.contrast;
    const saturation = this.saturation;
    const shadow = this.shadowTint;
    const highlight = this.highlightTint;
    const lift = this.lift;
    const radius = float(g.vignette.radius);
    const strength = this.vignetteStrength;
    const lumaWeights = vec3(...LUMA);
    const grade = Fn(() => {
      const color = source;
      const base = max(color.rgb, 0).div(GREY_PIVOT);
      const contrasted = pow(base, vec3(contrast)).mul(GREY_PIVOT);
      const luma = dot(contrasted, lumaWeights);
      const saturated = luma.add(contrasted.sub(luma).mul(saturation));
      const t = luma.div(luma.add(GREY_PIVOT * 2));
      const toned = saturated.mul(mix(shadow, highlight, t)).add(lift);
      const d = length(uv().sub(0.5)).mul(Math.SQRT2);
      const vignette = float(1).sub(strength.mul(smoothstep(radius, 1, d)));
      return vec4(clamp(toned.mul(vignette), 0, GRADE_MAX), color.a);
    });
    return grade();
  }
}
