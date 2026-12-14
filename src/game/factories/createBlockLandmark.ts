import type { OrientedRect, XZ } from '../world/LandmarkFootprint';
import { LandmarkKit, MATTE, type RGB } from '../world/LandmarkKit';
import type { LandmarkModel } from './createGrandMillenniumLandmark';
import { outlineCollider } from './createSarayLandmark';

const WALL: RGB = [0.78, 0.72, 0.6];
const ROOF: RGB = [0.62, 0.6, 0.56];

/**
 * Greybox fallback for a landmark that only has a hand-made asset (ADR-037): its footprint extruded to `height`,
 * shown if the asset fails to load.
 */
export function createBlockLandmark(
  footprint: readonly XZ[],
  holes: ReadonlyArray<readonly XZ[]>,
  rect: OrientedRect,
  groundY: number,
  height: number,
): LandmarkModel {
  const k = new LandmarkKit();
  const local = (r: readonly XZ[]): XZ[] => r.map(([x, z]) => [x - rect.cx, z - rect.cz]);
  const outer = local(footprint);
  const courts = holes.map(local);
  for (const ring of [outer, ...courts]) {
    ring.forEach(([u0, v0], i) => {
      const [u1, v1] = ring[(i + 1) % ring.length] as XZ;
      // Winding decides nothing here: the quad faces the side its normal points to, so both faces are drawn.
      const n: [number, number, number] = [v1 - v0, 0, u0 - u1];
      const m: [number, number, number] = [-n[0], 0, -n[2]];
      for (const dir of [n, m])
        k.quad([u0, -3, v0], [u1, -3, v1], [u1, height, v1], [u0, height, v0], dir, dir, dir, dir, WALL, MATTE);
    });
  }
  k.cap(outer, height, ROOF, MATTE, true, courts);
  const frame = { cx: rect.cx, cz: rect.cz, groundY, angle: 0 };
  return { geometry: k.toGeometry(frame), collider: outlineCollider([outer, ...courts], frame) };
}
