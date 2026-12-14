import { z } from 'zod';

const Pole = z.object({
  /** Cylinder radius at scale 1 (m); scales with the instance. */
  radius: z.number().positive(),
  /** Cylinder height above the base (m); only needs to reach above a car. */
  height: z.number().positive(),
});

/**
 * Static Rapier cylinders for heavy street props (lamp posts, tree trunks, signal poles), so cars stop on them
 * instead of driving through. Built only near the player to keep the collider count low.
 */
export const PropCollidersSchema = z.object({
  lamp: Pole,
  /** Trunk of a baked or median tree (generic and species trees alike). */
  tree: Pole,
  signalPole: Pole,
  /** Chunk-centre distance from the player within which a chunk's props get colliders / beyond which they go (m). */
  addRadius: z.number().positive(),
  removeRadius: z.number().positive(),
  /** Colliders created per frame while a chunk streams in. */
  batch: z.number().int().positive(),
});
export type PropCollidersConfig = z.infer<typeof PropCollidersSchema>;

export const PROP_COLLIDERS: PropCollidersConfig = PropCollidersSchema.parse({
  lamp: { radius: 0.14, height: 4 },
  tree: { radius: 0.22, height: 3 },
  signalPole: { radius: 0.1, height: 3.2 },
  // Chunks are 250 m: the player's chunk plus the neighbours they approach (props ≥ ~75 m ahead), with hysteresis.
  addRadius: 200,
  removeRadius: 300,
  batch: 60,
});

/**
 * Road sheets that the terrain collider lies under: the bake drapes a road on the drawn lattice's highest ground, so on
 * a steep side slope the asphalt can stand most of a metre over the heightfield and walkers and cars sank into it.
 * Road triangles whose highest corner stands `min`..`max` m over the terrain get a collider of their own; the upper
 * bound leaves bridge decks (where the ground below is meant to stay reachable) alone.
 */
export const RoadColliderSchema = z
  .object({ min: z.number().positive(), max: z.number().positive() })
  .refine((r) => r.min < r.max, 'min must be below max');
export const ROAD_COLLIDER = RoadColliderSchema.parse({ min: 0.25, max: 1.8 });
