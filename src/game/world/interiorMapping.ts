/**
 * Interior mapping (van Dongen 2008) maths for punched windows: a view ray entering a room box behind the glass.
 * Facade space: x along the wall (`u`, same direction as the shader's tangent), y up, z inwards (away from the street).
 * The room spans x in [-width/2, width/2] around the bay centre, y in [0, height] above the floor, z in [0, depth].
 * `interiorNodes.ts` evaluates the same maths per fragment in TSL; this is its CPU twin.
 */

export type RoomWall = 'back' | 'left' | 'right' | 'floor' | 'ceiling';

export interface RoomBox {
  width: number;
  height: number;
  depth: number;
}

export interface RoomHit {
  wall: RoomWall;
  /** Distance along the (unit) ray from the glass plane. */
  t: number;
  x: number;
  y: number;
  z: number;
}

/** Added to direction magnitudes so rays parallel to a wall never divide by zero. */
export const ROOM_RAY_EPSILON = 1e-5;

/**
 * Converts a world view ray (camera to surface) into facade space. `tangent` is the unit facade tangent in the
 * xz plane (the direction `u` grows), `normal` the unit outward facade normal in xz; the inward component is
 * positive for a camera in front of the wall.
 */
export function facadeRay(
  view: { x: number; y: number; z: number },
  tangent: { x: number; z: number },
  normal: { x: number; z: number },
): { u: number; v: number; inward: number } {
  return {
    u: view.x * tangent.x + view.z * tangent.z,
    v: view.y,
    inward: -(view.x * normal.x + view.z * normal.z),
  };
}

/** Distance along a ray component to the slab boundary it leaves through: `hi` when `dir > 0`, else `lo`. */
function slab(origin: number, dir: number, lo: number, hi: number): number {
  const away = dir > 0 ? hi - origin : origin - lo;
  return away / (Math.abs(dir) + ROOM_RAY_EPSILON);
}

/**
 * Where a ray entering the room at (x, y) on the glass plane with facade direction (u, v, inward) first meets the
 * room box. The entry point must lie inside the box footprint and the ray must go inwards.
 */
export function roomRayHit(
  x: number,
  y: number,
  dir: { u: number; v: number; inward: number },
  room: RoomBox,
): RoomHit {
  const tx = slab(x, dir.u, -room.width / 2, room.width / 2);
  const ty = slab(y, dir.v, 0, room.height);
  const tz = room.depth / (Math.max(dir.inward, 0) + ROOM_RAY_EPSILON);
  const t = Math.min(tx, ty, tz);
  let wall: RoomWall;
  if (tz <= tx && tz <= ty) wall = 'back';
  else if (tx <= ty) wall = dir.u > 0 ? 'right' : 'left';
  else wall = dir.v > 0 ? 'ceiling' : 'floor';
  return { wall, t, x: x + dir.u * t, y: y + dir.v * t, z: dir.inward * t };
}
