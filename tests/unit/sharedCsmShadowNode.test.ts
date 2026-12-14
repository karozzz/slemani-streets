import { describe, expect, it, vi } from 'vitest';
import { DirectionalLight, type NodeBuilder } from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SharedCsmShadowNode } from '../../src/engine/render/SharedCsmShadowNode';

describe('SharedCsmShadowNode', () => {
  it('builds the shadow graph once and hands the same node to every material builder', () => {
    const graph = {};
    const build = vi
      .spyOn(CSMShadowNode.prototype, 'setup')
      .mockReturnValue(graph as ReturnType<CSMShadowNode['setup']>);
    const node = new SharedCsmShadowNode(new DirectionalLight(), { cascades: 3 });
    expect(node.setup({} as NodeBuilder)).toBe(graph);
    expect(node.setup({} as NodeBuilder)).toBe(graph);
    expect(build).toHaveBeenCalledTimes(1);
    build.mockRestore();
  });
});
