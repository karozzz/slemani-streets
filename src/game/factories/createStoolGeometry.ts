import type { BufferGeometry } from 'three/webgpu';
import { MeshKit, Part, type Style, type Vec3 } from './meshKit';

/** Seat height (m) of the low wooden street stool. */
export const STOOL_HEIGHT = 0.42;

const WOOD: Vec3 = [0.42, 0.28, 0.16];
const WOOD_DARK: Vec3 = [0.3, 0.2, 0.12];

/**
 * The low wooden stool old men sit on outside shops: a round seat on four splayed legs joined by a ring rail, about
 * 0.34 m across. Static model, origin on the ground at the seat centre; rendered with the crowd material.
 */
export function createStoolGeometry(): BufferGeometry {
  const k = new MeshKit();
  const wood: Style = { part: Part.fixed, color: WOOD };
  const dark: Style = { part: Part.fixed, color: WOOD_DARK };
  k.frustum(0, 0, STOOL_HEIGHT - 0.035, STOOL_HEIGHT, 0.17, 0.165, 12, wood);
  k.frustum(0, 0, STOOL_HEIGHT - 0.05, STOOL_HEIGHT - 0.035, 0.15, 0.17, 12, dark, false);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const top: Vec3 = [Math.cos(a) * 0.11, STOOL_HEIGHT - 0.04, Math.sin(a) * 0.11];
    const foot: Vec3 = [Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15];
    k.tube(foot, top, 0.016, 0.02, 5, dark, false);
  }
  k.frustum(0, 0, 0.16, 0.18, 0.14, 0.14, 12, dark, false);
  return k.build();
}
