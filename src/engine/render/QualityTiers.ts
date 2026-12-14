/** Quality tiers (handoff §13). Pure data + selection logic; unit-tested. */
export type TierId = 'high' | 'medium' | 'low';

export interface QualityTier {
  readonly id: TierId;
  /** Upper bound on the device pixel ratio; dynamic resolution scales below it (ResolutionGovernor). */
  readonly maxPixelRatio: number;
  /** Radius in metres within which full-detail city chunks are loaded. */
  readonly chunkRadius: number;
  /** Radius in metres for low-detail city tiles. */
  readonly lodRadius: number;
  /** LOD tiles whose centre lies farther than this draw their coarse variant (Infinity = never). */
  readonly lodCoarseFrom: number;
  readonly viewDistance: number;
  readonly fogNear: number;
  /** Sun shadow map size; 0 disables shadows. */
  readonly shadowMapSize: 0 | 1024 | 2048;
}

export const TIERS: Record<TierId, QualityTier> = {
  high: {
    id: 'high',
    maxPixelRatio: 1.5,
    chunkRadius: 600,
    lodRadius: 5000,
    // Past the fog's start the coarse tiles look the same and draw ~0.7 M fewer triangles.
    lodCoarseFrom: 1500,
    viewDistance: 30000,
    fogNear: 1500,
    shadowMapSize: 2048,
  },
  medium: {
    id: 'medium',
    maxPixelRatio: 1.25,
    chunkRadius: 400,
    lodRadius: 2000,
    lodCoarseFrom: 400,
    viewDistance: 20000,
    fogNear: 1000,
    shadowMapSize: 1024,
  },
  low: {
    id: 'low',
    maxPixelRatio: 1,
    chunkRadius: 350,
    lodRadius: 1200,
    lodCoarseFrom: 0,
    viewDistance: 12000,
    fogNear: 600,
    shadowMapSize: 0,
  },
};

export interface DeviceHints {
  readonly isTouch: boolean;
  readonly deviceMemoryGB: number | null;
  readonly hardwareConcurrency: number;
  readonly isWebGPU: boolean;
  /** Unmasked GPU renderer string (WEBGL_debug_renderer_info) when the browser shares it. */
  readonly gpu?: string | null;
  /** Physical pixels the canvas would cover at full size (screen size × device pixel ratio²). */
  readonly screenPixels?: number;
}

export type GpuClass = 'weak' | 'strong' | 'unknown';

/**
 * Conservative GPU table: integrated/old/software GPUs are weak, known discrete or Apple M-series are strong; anything
 * unrecognised stays unknown and the core/memory rules decide alone.
 */
const WEAK_GPU =
  /swiftshader|llvmpipe|software|microsoft basic|intel.*(hd|uhd) graphics|gma|mali-(t|4)|mali-g(5\d|7[0-6])\b|adreno.*\b[1-5]\d\d\b|powervr|apple a(9|1[0-2])\b/i;
const STRONG_GPU =
  /rtx|gtx 10[6-8]0|gtx 16|radeon rx|radeon pro|arc a\d|apple m\d|adreno.*\b7[3-9]\d\b|adreno.*\b8\d\d\b/i;

export function gpuClass(renderer: string | null | undefined): GpuClass {
  if (!renderer) return 'unknown';
  if (WEAK_GPU.test(renderer)) return 'weak';
  if (STRONG_GPU.test(renderer)) return 'strong';
  return 'unknown';
}

/** Above ~1440p worth of physical pixels a desktop with an unproven GPU starts medium (fill rate, not geometry). */
const BIG_SCREEN_PIXELS = 2560 * 1440 * 1.2;

const STEP_DOWN: Record<TierId, TierId> = { high: 'medium', medium: 'low', low: 'low' };

/**
 * Initial guess before dynamic resolution takes over: weak devices start low, phones medium (low when they have
 * ≤ 4 GB or ≤ 4 cores — mid-range phones can't hold shadows plus a full crowd), desktops high (medium with ≤ 4
 * cores or ≤ 4 GB). A weak GPU costs one tier; a big screen without a known-strong GPU costs one tier on desktops.
 * The governor only ever steps down, so starting a tier too high costs a few rough seconds.
 */
export function initialTier(h: DeviceHints): TierId {
  if ((h.deviceMemoryGB !== null && h.deviceMemoryGB <= 2) || h.hardwareConcurrency <= 2) return 'low';
  const modest = (h.deviceMemoryGB !== null && h.deviceMemoryGB <= 4) || h.hardwareConcurrency <= 4;
  const gpu = gpuClass(h.gpu);
  let tier: TierId = h.isTouch ? (modest ? 'low' : 'medium') : modest ? 'medium' : 'high';
  if (gpu === 'weak') tier = STEP_DOWN[tier];
  else if (!h.isTouch && gpu !== 'strong' && (h.screenPixels ?? 0) > BIG_SCREEN_PIXELS) tier = STEP_DOWN[tier];
  return tier;
}

/** Player overrides layered on a tier (settings: draw distance, shadows off). */
export interface TierOverrides {
  readonly drawDistance: 'near' | 'normal' | 'far';
  readonly shadows: 'auto' | 'off';
}

export const DRAW_DISTANCE_SCALE: Record<TierOverrides['drawDistance'], number> = { near: 0.75, normal: 1, far: 1.25 };

export function effectiveTier(base: QualityTier, o: TierOverrides): QualityTier {
  const k = DRAW_DISTANCE_SCALE[o.drawDistance];
  return {
    ...base,
    chunkRadius: Math.round(base.chunkRadius * k),
    lodRadius: Math.round(base.lodRadius * k),
    lodCoarseFrom: Math.round(base.lodCoarseFrom * k),
    viewDistance: Math.round(base.viewDistance * k),
    fogNear: Math.round(base.fogNear * k),
    shadowMapSize: o.shadows === 'off' ? 0 : base.shadowMapSize,
  };
}

/**
 * Phones whose player chose full graphics (the one-time prompt): render near the panel's real resolution and start
 * a tier higher (shadows back on), accepting a steady 30 FPS instead of blurring the picture to chase 60.
 */
export const SHARP_PHONE_MAX_PIXEL_RATIO = 2;

export function sharpPhoneTier(id: TierId): TierId {
  return id === 'low' ? 'medium' : 'high';
}

/** After the ~3 s probe (or when dynamic resolution bottoms out): step down one tier below 80 % of 60 FPS. */
export function tierAfterProbe(current: TierId, avgFps: number): TierId {
  if (avgFps >= 48) return current;
  return STEP_DOWN[current];
}

/** Crowd density setting → share of the tier's people, animals and cars. */
export const CROWD_SHARE: Record<'low' | 'medium' | 'full', number> = { low: 0.5, medium: 0.75, full: 1 };

/**
 * The GPU's renderer string from a throwaway WebGL context (null when hidden or unavailable). Firefox and Safari mask
 * it; the masked string still names the vendor class often enough for the table, else it reads as unknown.
 */
export function readGpuRenderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return null;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const value: unknown = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return typeof value === 'string' ? value : null;
}
