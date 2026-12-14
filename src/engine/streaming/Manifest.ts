import { z } from 'zod';

/** Manifest of a baked, chunked world (written by tools/city, read at boot). */
export const ChunkEntrySchema = z.object({
  cx: z.number().int(),
  cz: z.number().int(),
  terrain: z.string(),
  mesh: z.string().nullable(),
  props: z.string().nullable(),
  nav: z.string().nullable(),
  buildings: z.number().int().nonnegative(),
  roads: z.number().int().nonnegative(),
  triangles: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type ChunkEntry = z.infer<typeof ChunkEntrySchema>;

export const WorldManifestSchema = z.object({
  version: z.literal(2),
  name: z.string(),
  generatedAt: z.string(),
  origin: z.object({ lat: z.number(), lon: z.number(), elevation: z.number() }),
  bbox: z.object({ minLat: z.number(), minLon: z.number(), maxLat: z.number(), maxLon: z.number() }),
  chunkSize: z.number().positive(),
  terrainCell: z.number().positive(),
  bounds: z.object({ minX: z.number(), minZ: z.number(), maxX: z.number(), maxZ: z.number() }),
  far: z.object({ file: z.string(), radius: z.number().positive(), cell: z.number().positive() }),
  chunks: z.array(ChunkEntrySchema),
  /** Shared unit meshes for prop instances; `propTypes[type]` is the mesh name inside `propLibrary`. */
  propLibrary: z.string(),
  /** Low-detail tiles (building boxes + roads) drawn beyond the full-detail chunk ring. */
  lod: z.object({
    tileSize: z.number().positive(),
    tiles: z.array(z.string()),
    /** Optional coarser tiles (big boxes, flat roofs, arterials) drawn past a tier's `lodCoarseFrom`; older bakes lack it. */
    coarse: z.object({ dir: z.string(), tiles: z.array(z.string()) }).optional(),
  }),
  propTypes: z.array(z.string()),
  /** City map (raster + roads) for the minimap and the full map; written by tools/city/13-map.ts. */
  map: z.string().optional(),
  sources: z.array(z.object({ name: z.string(), version: z.string(), license: z.string() })),
  attribution: z.array(z.string()).min(1),
});
export type WorldManifest = z.infer<typeof WorldManifestSchema>;
