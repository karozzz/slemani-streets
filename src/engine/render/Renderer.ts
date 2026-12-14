import { WebGPURenderer } from 'three/webgpu';
import { skipOpaqueShadowColor } from './OpaqueShadowNodes';

export type Backend = 'webgpu' | 'webgl2';

export interface RendererInit {
  readonly renderer: WebGPURenderer;
  readonly backend: Backend;
}

/** The 3D backend could not be created (unsupported or blocklisted GPU/driver, out of memory); `cause` has the original error. */
export class RendererInitError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('renderer failed to initialise', options);
    this.name = 'RendererInitError';
  }
}

/**
 * Creates the three.js renderer (ADR-004). The WebGL2 backend is the default (ADR-024);
 * `?renderer=webgpu` opts into the WebGPU backend.
 */
export async function createRenderer(canvas: HTMLCanvasElement, opts: { forceWebGL: boolean }): Promise<RendererInit> {
  if (!opts.forceWebGL) stripIdentitySwizzle();
  let renderer: WebGPURenderer;
  try {
    renderer = new WebGPURenderer({
      canvas,
      antialias: false,
      forceWebGL: opts.forceWebGL,
      powerPreference: 'high-performance',
    });
    await renderer.init();
    skipOpaqueShadowColor(renderer);
  } catch (cause) {
    throw new RendererInitError({ cause });
  }
  const backend: Backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  return { renderer, backend };
}

interface ViewDescriptor {
  swizzle?: string;
}
interface TextureProto {
  createView(descriptor?: ViewDescriptor): unknown;
}

/**
 * three r186 puts `swizzle: 'rgba'` on every WebGPU texture view, but Chrome rejects that member unless the
 * device enabled 'texture-component-swizzle', so the first render throws and the game never leaves the loading
 * screen. 'rgba' is the identity (the default), so dropping it changes nothing else.
 */
function stripIdentitySwizzle(): void {
  const ctor = (globalThis as { GPUTexture?: { prototype: TextureProto } }).GPUTexture;
  if (!ctor) return;
  const proto = ctor.prototype;
  const createView = proto.createView;
  if ((createView as { swizzleShim?: boolean }).swizzleShim) return;
  const patched = function (this: TextureProto, descriptor?: ViewDescriptor): unknown {
    if (descriptor?.swizzle !== 'rgba') return createView.call(this, descriptor);
    const copy = { ...descriptor };
    delete copy.swizzle;
    return createView.call(this, copy);
  };
  Object.assign(patched, { swizzleShim: true });
  proto.createView = patched;
}

/** Whether a 3D backend is available: a WebGL2 context, or WebGPU when it was asked for. */
export function hasAnyBackend(preferWebGPU: boolean): boolean {
  if (preferWebGPU && 'gpu' in navigator) return true;
  const gl = document.createElement('canvas').getContext('webgl2');
  if (gl === null) return false;
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return true;
}
