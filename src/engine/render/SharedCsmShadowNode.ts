import type { NodeBuilder } from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

/**
 * three's CSMShadowNode builds a fresh node graph (new `reference` nodes, so new node ids in the generated shader text)
 * for every material that receives its shadow. Materials with identical lighting then compile to different programs
 * that differ only by those ids (10 crowd outfits, 6 prop kinds). One graph for all builders makes the text identical
 * so the renderer's program cache shares them.
 */
export class SharedCsmShadowNode extends CSMShadowNode {
  private sharedSetup: ReturnType<CSMShadowNode['setup']> | undefined;

  override setup(builder: NodeBuilder): ReturnType<CSMShadowNode['setup']> {
    this.sharedSetup ??= super.setup(builder);
    return this.sharedSetup;
  }
}
