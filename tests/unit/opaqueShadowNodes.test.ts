import { describe, expect, it, vi } from 'vitest';
import { MeshStandardMaterial, type Node, type WebGPURenderer } from 'three/webgpu';
import { isOpaqueForShadow, skipOpaqueShadowColor } from '../../src/engine/render/OpaqueShadowNodes';

const colorNode = {} as Node;

function wrapped(): (m: MeshStandardMaterial) => { colorNode: Node | null } {
  const renderer = { _getShadowNodes: (_material: unknown): { colorNode: Node | null } => ({ colorNode }) };
  skipOpaqueShadowColor(renderer as unknown as WebGPURenderer);
  return (m) => renderer._getShadowNodes(m);
}

describe('skipOpaqueShadowColor', () => {
  it('drops the colour node for an opaque material only', () => {
    const get = wrapped();
    expect(get(new MeshStandardMaterial()).colorNode).toBeNull();
    expect(get(new MeshStandardMaterial({ transparent: true })).colorNode).toBe(colorNode);
    expect(get(new MeshStandardMaterial({ alphaTest: 0.5 })).colorNode).toBe(colorNode);
    expect(get(new MeshStandardMaterial({ alphaHash: true })).colorNode).toBe(colorNode);
  });

  it('knows what counts as opaque', () => {
    expect(isOpaqueForShadow(new MeshStandardMaterial({ opacity: 0.5 }))).toBe(true);
    expect(isOpaqueForShadow(new MeshStandardMaterial({ alphaToCoverage: true }))).toBe(false);
  });

  it('warns and leaves the renderer alone when three renames the hook', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(skipOpaqueShadowColor({} as WebGPURenderer)).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
