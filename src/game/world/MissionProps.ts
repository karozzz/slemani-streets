import type { Object3D } from 'three/webgpu';
import type { MissionProp, Target } from '../../content/missions';
import type { TierId } from '../../engine/render/QualityTiers';
import { Bonfire } from './Bonfire';

type Resolve = (t: Target) => { x: number; y: number; z: number } | null;

interface Shown {
  readonly prop: MissionProp;
  fire: Bonfire | null;
}

/**
 * World props a running mission asks for (the Newroz bonfire): built when the mission's step reaches them, put on the
 * ground at their target (re-resolved every frame, so they settle once the ground is streamed in) and disposed when
 * the step list no longer has them.
 */
export class MissionProps {
  private shown: Shown[] = [];
  private source: readonly MissionProp[] | null = null;

  constructor(
    private readonly root: Object3D,
    private readonly resolve: Resolve,
    private tier: TierId,
  ) {}

  /** The props in force (same array until the step changes); call every frame. */
  update(props: readonly MissionProp[]): void {
    if (props !== this.source) {
      this.source = props;
      const next: Shown[] = [];
      for (const prop of props) {
        const kept = this.shown.find((s) => s.prop === prop);
        if (kept) next.push(kept);
        else next.push({ prop, fire: null });
      }
      for (const s of this.shown) if (!next.includes(s)) s.fire?.dispose();
      this.shown = next;
    }
    for (const s of this.shown) {
      const at = this.resolve(s.prop.at);
      if (!at) continue;
      if (!s.fire) {
        s.fire = new Bonfire(this.tier);
        this.root.add(s.fire.root);
      }
      s.fire.place(at.x, at.y, at.z);
    }
  }

  /** Embers depend on the tier: fires are rebuilt at the new one. */
  setTier(tier: TierId): void {
    if (tier === this.tier) return;
    this.tier = tier;
    for (const s of this.shown) {
      s.fire?.dispose();
      s.fire = null;
    }
  }

  dispose(): void {
    for (const s of this.shown) s.fire?.dispose();
    this.shown = [];
    this.source = null;
  }
}
