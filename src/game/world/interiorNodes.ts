import { abs, clamp, float, max, min, mix, select, smoothstep, vec3 } from 'three/tsl';
import type { FacadeLook } from '../../content/facades';
import { palette, type FloatNode, type Vec3Node } from './proceduralNodes';
import { ROOM_RAY_EPSILON } from './interiorMapping';

export interface RoomNodeInput {
  /** Entry point on the glass plane: metres from the bay centre and above the floor. */
  x: FloatNode;
  y: FloatNode;
  /** Unit view ray in facade space (see `facadeRay`). */
  dirU: FloatNode;
  dirV: FloatNode;
  dirInward: FloatNode;
  bayWidth: FloatNode;
  floorHeight: FloatNode;
  /** Per-window random values in [0, 1) (one hash per decision, from `bayI`, `floorI`, `seedI`). */
  rnd: (k: number) => FloatNode;
  /** 0 beyond the fine-detail distance, 1 close up: gates the door and furniture shapes. */
  fine: FloatNode;
  /** 1 for a lit room (warm, brighter), 0 otherwise. */
  lit: FloatNode;
}

/** Soft-edged box mask: 1 inside [lo, hi] on one axis. */
function band(x: FloatNode, lo: FloatNode, hi: FloatNode, soft: number): FloatNode {
  return smoothstep(lo.sub(soft), lo.add(soft), x).mul(float(1).sub(smoothstep(hi.sub(soft), hi.add(soft), x)));
}

/**
 * Colour of the room seen through a window: a ray from the glass into a box (back wall, side walls, floor, ceiling),
 * the TSL twin of `roomRayHit` in `interiorMapping.ts`. Flat tones per surface with a mild depth falloff, a door
 * or a furniture band on the back wall.
 */
export function roomColor(input: RoomNodeInput, look: FacadeLook['room']): Vec3Node {
  const { x, y, dirU, dirV, dirInward, bayWidth, floorHeight, rnd, fine, lit } = input;
  const depth = float(look.depth).mul(
    rnd(1)
      .sub(0.5)
      .mul(2 * look.depthVariation)
      .add(1),
  );
  const half = bayWidth.mul(0.5);
  const eps = float(ROOM_RAY_EPSILON);

  const tx = select(dirU.greaterThan(0), half.sub(x), half.add(x)).div(abs(dirU).add(eps));
  const ty = select(dirV.greaterThan(0), floorHeight.sub(y), y).div(abs(dirV).add(eps));
  const tz = depth.div(max(dirInward, 0).add(eps));
  const t = min(min(tx, ty), tz);
  const isBack = float(1).sub(smoothstep(0, 1e-4, tz.sub(min(tx, ty))));
  const isSide = float(1)
    .sub(isBack)
    .mul(float(1).sub(smoothstep(0, 1e-4, tx.sub(ty))));
  const isVertical = float(1).sub(isBack).sub(isSide);
  const hitX = x.add(dirU.mul(t));
  const hitY = y.add(dirV.mul(t));
  const hitZ = dirInward.mul(t);

  const wallPaint = palette(look.walls, rnd(2));
  const floorTone = mix(palette(look.floors, rnd(3)), wallPaint, 0.25).mul(look.floorShade);
  const ceilingTone = wallPaint.mul(look.ceilingShade);

  // Back wall: optional door and optional low furniture band.
  const backPaint = wallPaint.mul(look.backShade);
  const doorX = rnd(4).sub(0.5).mul(bayWidth.mul(0.6));
  const doorMask = band(hitX, doorX.sub(0.45), doorX.add(0.45), 0.04)
    .mul(float(1).sub(smoothstep(1.95, 2.05, hitY)))
    .mul(float(1).sub(smoothstep(look.doorShare - 1e-4, look.doorShare, rnd(5))))
    .mul(fine);
  const furnitureMask = band(hitX, half.mul(-0.85), half.mul(0.85), 0.08)
    .mul(float(1).sub(smoothstep(0.85, 0.95, hitY)))
    .mul(float(1).sub(smoothstep(look.furnitureShare - 1e-4, look.furnitureShare, rnd(6))))
    .mul(fine);
  const doorPaint = palette(look.doors, rnd(7));
  const furniturePaint = palette(look.furniture, rnd(8));
  const back = mix(mix(backPaint, furniturePaint, furnitureMask), doorPaint, doorMask.mul(float(1).sub(furnitureMask)));

  const sideShade = select(dirU.greaterThan(0), float(0.92), float(1));
  const side = wallPaint.mul(float(look.sideShade)).mul(sideShade);
  const vertical = select(dirV.greaterThan(0), ceilingTone, floorTone);

  const surface = back.mul(isBack).add(side.mul(isSide)).add(vertical.mul(isVertical));
  const falloff = float(1).sub(clamp(hitZ.div(depth), 0, 1).mul(look.depthFalloff));
  const lightened = surface.mul(falloff).mul(look.exposure);
  const warm = mix(lightened, lightened.mul(vec3(1.3, 1.05, 0.7)), look.litTint).mul(look.litBoost);
  return mix(lightened, warm, lit);
}
