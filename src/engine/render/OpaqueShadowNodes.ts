import type { Material, Node, WebGPURenderer } from 'three/webgpu';

interface ShadowNodes {
  colorNode: Node | null;
}
type GetShadowNodes = (this: unknown, material: Material) => ShadowNodes;

/** Whether the depth-only shadow pass can ignore the material's colour node (its alpha never reaches a discard). */
export function isOpaqueForShadow(material: Material): boolean {
  const m = material as Material & {
    alphaTestNode?: unknown;
    maskNode?: unknown;
    maskShadowNode?: unknown;
    castShadowNode?: unknown;
    transmissionNode?: unknown;
    backdropNode?: unknown;
  };
  return (
    !material.transparent &&
    material.alphaTest === 0 &&
    !material.alphaHash &&
    !material.alphaToCoverage &&
    !('transmission' in material && (material as { transmission: number }).transmission > 0) &&
    !m.alphaTestNode &&
    !m.maskNode &&
    !m.maskShadowNode &&
    !m.castShadowNode &&
    !m.transmissionNode &&
    !m.backdropNode
  );
}

/**
 * three r186 builds every material's shadow-depth fragment as `vec4(0, 0, 0, material.colorNode.a)`, so the whole
 * colour graph is copied into the shadow program just to read one alpha that an opaque material never uses (props
 * 111k chars, buildings 168k of GLSL to compile). There is no public switch for it, so this wraps the private
 * `Renderer._getShadowNodes` and drops the colour node for opaque materials; the shadow material's own constant
 * colour is used instead. If three's internals change, it warns and leaves the renderer alone.
 */
export function skipOpaqueShadowColor(renderer: WebGPURenderer): boolean {
  const target = renderer as unknown as { _getShadowNodes?: GetShadowNodes };
  const original = target._getShadowNodes;
  if (typeof original !== 'function') {
    console.warn('three internals changed: shadow programs keep copying every material colour graph');
    return false;
  }
  target._getShadowNodes = function (this: unknown, material: Material): ShadowNodes {
    const nodes = original.call(this, material);
    // The result is cached per material version, so this runs once per version.
    if (nodes.colorNode !== null && isOpaqueForShadow(material)) nodes.colorNode = null;
    return nodes;
  };
  return true;
}
