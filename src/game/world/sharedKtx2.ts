import type { WebGPURenderer } from 'three/webgpu';
import { LoadingManager } from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import transcoderJs from 'three/examples/jsm/libs/basis/basis_transcoder.js?url';
import transcoderWasm from 'three/examples/jsm/libs/basis/basis_transcoder.wasm?url';

let shared: { renderer: WebGPURenderer; loader: KTX2Loader } | null = null;

/**
 * The one KTX2 loader (one Basis worker pool) for the surface arrays and the character textures; the transcoder
 * is bundled by Vite, so its hashed URLs are mapped through the manager. Kept for the session (normal maps load late).
 */
export function sharedKtx2Loader(renderer: WebGPURenderer): KTX2Loader {
  if (shared?.renderer === renderer) return shared.loader;
  shared?.loader.dispose();
  const manager = new LoadingManager();
  manager.setURLModifier((url) =>
    url.endsWith('basis_transcoder.js') ? transcoderJs : url.endsWith('basis_transcoder.wasm') ? transcoderWasm : url,
  );
  const loader = new KTX2Loader(manager).setTranscoderPath('/').detectSupport(renderer);
  shared = { renderer, loader };
  return loader;
}
