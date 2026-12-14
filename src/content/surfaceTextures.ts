import { z } from 'zod';

/**
 * World-projected PBR texture sets (ADR-044): one layer per texture class of the landmark exporter
 * (tools/landmarks/export_landmark.py TEXTURE_CLASSES, class 1 = layer 0), built by tools/textures/build_surfaces.py
 * from ambientCG sets (CC0, docs/CREDITS.md). `tile` is the world size (m) one texture repeat covers, set from the
 * repeat the build prints so a brick is ~24 cm long and a granite sett ~12 cm wide.
 */
const Layer = z.object({
  /** Texture class name, as in the exporter. */
  name: z.string(),
  /** ambientCG asset id (credits). */
  source: z.string(),
  /** World metres per texture repeat. */
  tile: z.number().positive(),
  /** How strongly the photo's light/dark detail shows over the vertex colour: 1 = as photographed, >1 = more contrast. */
  detail: z.number().min(0).max(2),
  /** Normal-map strength (UDN blend factor). */
  bump: z.number().min(0).max(3),
  /** Parallax depth (m) from the height map's lowest point (joints, pits) to its top (ADR-046); 0 = flat. */
  relief: z.number().min(0).max(0.1),
  /** Mean of the layer's height map (build_surfaces.py prints it): the relief's cavity keeps the average sky light. */
  heightMean: z.number().min(0).max(1),
  /**
   * How the layer looks on walls, where it differs from floors of the same class (mud: plaster walls vs earth lanes):
   * a linear colour multiplier and the `detail` there. Blends in with verticality; fades out with the detail.
   */
  wall: z
    .object({
      tint: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
      detail: z.number().min(0).max(2),
    })
    .optional(),
  /** Share (0..1) of the High ground's turned second copy; 0 for regular patterns, where it reads as a double one. */
  antiTile: z.number().min(0).max(1).default(1),
});

/** A texture layer index, or -1 = untextured. */
const LayerRef = z.number().int().min(-1).max(8);

const Level = z.enum(['full', 'lite']).nullable();

export const SurfaceTexturesSchema = z.object({
  albedoUrl: z.string(),
  normalUrl: z.string(),
  heightUrl: z.string(),
  layers: z.array(Layer).length(9),
  /** Roads (RoadMaterial) take the asphalt layer, projected from above. */
  roadLayer: z.number().int().min(0).max(8),
  /**
   * Kerb stones (faces in their own frame, tops from above). The pavement tops keep their drawn street-aligned pavers:
   * the world-axis sett photo crossed them at every street not running north-south.
   */
  kerbLayer: LayerRef,
  /**
   * City facades (FacadeMaterial) by wall finish, projected in each wall's own frame (courses follow the floor lines);
   * roofs by finish: tiles / screed take `roof`, bitumen membranes `membrane`.
   */
  facades: z.object({
    render: LayerRef,
    stone: LayerRef,
    brick: LayerRef,
    panel: LayerRef,
    roof: LayerRef,
    membrane: LayerRef,
  }),
  /**
   * Up-facing faces this high (m, start..full) above the floor around them take a layer's `wall` look: the caps of
   * low mud walls.
   */
  wallCap: z.tuple([z.number().min(0), z.number().positive()]),
  /**
   * Landmark ground: the terrain inside a `groundColor` area (the Citadel mound's top and slopes) takes `layer` and,
   * on its flanks, coarse patches that still read where the photo has faded (from the park, 200-300 m off).
   */
  ground: z.object({
    layer: z.number().int().min(0).max(8),
    /** Vegetated ground (parks, lawns, verges, scrub: the vegetation share) takes this layer, `lawns` (0..1) of it. */
    lawnLayer: z.number().int().min(0).max(8),
    lawns: z.number().min(0).max(1),
    /** How much (0..1) the city's bare ground (lots, yards, verges: the terrain's bare share) takes the earth photo. */
    lots: z.number().min(0).max(1),
    /** World size (m) and ± brightness share of the flank's light/dark patches. */
    patchSize: z.number().positive(),
    patchStrength: z.number().min(0).max(0.5),
    /** World size (m) of the dry-scrub patches, and how far (0..1) they turn the flank / the top to dry grass. */
    scrubSize: z.number().positive(),
    scrubFlank: z.number().min(0).max(1),
    scrubTop: z.number().min(0).max(1),
  }),
  /** Per quality tier: `full` = triplanar albedo + normal, `lite` = dominant axis only, null = vertex colours. */
  tiers: z.object({ high: Level, medium: Level, low: Level }),
  /** Beyond this camera distance (m) the detail fades out: mips average it to grey there anyway. */
  fadeEnd: z.number().positive(),
  /**
   * Parallax on the landmarks (ADR-046): `full` levels march the height map (`steps` taps, then `shadowSteps` towards
   * the sun for self-shadowing), `lite` levels shift by one height tap. Fades out between `fadeStart` and `fadeEnd` m
   * and at grazing angles (view-normal cosine `grazing[0]`..`grazing[1]`), where a march would swim.
   */
  relief: z.object({
    steps: z.number().int().min(2).max(32),
    shadowSteps: z.number().int().min(0).max(16),
    /** Occluder height (share of the layer's relief) above the light ray that casts a full shadow is 1 / this. */
    shadowSharpness: z.number().positive(),
    /**
     * Sky light lost at the bottom of the relief (joints, pits), 0..1, scaling with the depth share and rescaled so
     * the layer's average is unchanged (tops a little brighter): otherwise walls 100-250 m off, where the joints are
     * not resolved, just went darker.
     */
    cavity: z.number().min(0).max(1),
    fadeStart: z.number().positive(),
    fadeEnd: z.number().positive(),
    grazing: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
  }),
  /** Hiding the repeat (High's ground also blends a second, turned copy of the texture through world-space blobs). */
  variation: z.object({
    /** Frequency (1/m) and strength (± share) of the slow brightness noise on every textured surface. */
    macroScale: z.number().positive(),
    macroStrength: z.number().min(0).max(0.5),
    /** Frequency (1/m) of the blobs where the second ground copy shows. */
    blendScale: z.number().positive(),
    /** Turn (radians) and scale of the second ground copy. */
    groundAngle: z.number(),
    groundScale: z.number().positive(),
  }),
});

export const SURFACE_TEXTURES = SurfaceTexturesSchema.parse({
  albedoUrl: '/textures/surfaces_albedo.ktx2',
  normalUrl: '/textures/surfaces_normal.ktx2',
  heightUrl: '/textures/surfaces_height.ktx2',
  layers: [
    // 512 px tile, a brick + joint repeats every 102 px (the courses stagger) -> 5 bricks a repeat, 25 cm each.
    { name: 'brick', source: 'Bricks053', tile: 1.25, detail: 1.5, bump: 0.9, relief: 0.03, heightMean: 0.58 },
    // Mud walls: the model's `Mud` (#7d7163) and the earth photo read as dark cork beside the photos' pale, softly
    // lumpy mud plaster (refs inside i60-i63): lifted to about #b7ab9a with the photo's pebbles at half contrast.
    {
      name: 'mud',
      source: 'Ground109',
      tile: 2,
      detail: 1.1,
      bump: 0.9,
      relief: 0.03,
      heightMean: 0.45,
      wall: { tint: [2.3, 2.4, 2.6], detail: 0.5 },
    },
    // Plaster003 at 1.4 read blotchy on big plain surfaces (the hammam's ochre, city render).
    { name: 'plaster', source: 'Plaster003', tile: 2, detail: 0.9, bump: 0.8, relief: 0.006, heightMean: 0.48 },
    { name: 'stone', source: 'Bricks043', tile: 2.5, detail: 1, bump: 1, relief: 0.035, heightMean: 0.49 },
    // A course of setts repeats every 64 px of 512: 8 courses of ~12 cm a metre.
    {
      name: 'sett',
      source: 'PavingStones111',
      tile: 1,
      detail: 1.4,
      bump: 1.2,
      relief: 0.025,
      heightMean: 0.78,
      antiTile: 0,
    },
    { name: 'asphalt', source: 'Asphalt031', tile: 2.5, detail: 1.3, bump: 0.9, relief: 0.004, heightMean: 0.63 },
    { name: 'concrete', source: 'Concrete034', tile: 2, detail: 1.6, bump: 0.8, relief: 0.004, heightMean: 0.56 },
    { name: 'timber', source: 'Wood060', tile: 1.5, detail: 0.9, bump: 0.6, relief: 0.004, heightMean: 0.59 },
    // Not an exporter class (the landmarks never pick it): the terrain's lawns and park grass.
    { name: 'grass', source: 'Grass001', tile: 1.5, detail: 1, bump: 0.7, relief: 0, heightMean: 0.39 },
  ],
  roadLayer: 5,
  kerbLayer: 6,
  facades: { render: 2, stone: 3, brick: 0, panel: -1, roof: 6, membrane: -1 },
  wallCap: [0.4, 0.9],
  ground: {
    layer: 1,
    lawnLayer: 8,
    lawns: 1,
    lots: 1,
    patchSize: 9,
    patchStrength: 0.3,
    scrubSize: 5,
    scrubFlank: 0.8,
    scrubTop: 0.15,
  },
  tiers: { high: 'full', medium: 'lite', low: null },
  fadeEnd: 220,
  relief: {
    steps: 8,
    shadowSteps: 4,
    shadowSharpness: 6,
    cavity: 0.6,
    fadeStart: 30,
    fadeEnd: 40,
    grazing: [0.08, 0.3],
  },
  variation: { macroScale: 0.18, macroStrength: 0.12, blendScale: 0.15, groundAngle: 0.61, groundScale: 0.83 },
});

/**
 * World-space grime (ADR-045) on the textured surfaces: dirt and damp at the foot of walls and on the floor beside
 * them, from a ground-height field ray-cast around the player (game/world/GroundField.ts). High and Medium only
 * (it rides on the surface-detail material, which Low does not use).
 */
export const GrimeSchema = z.object({
  /** Field window: cells per side and cell size (m); `raysPerFrame` casts per frame while it refills. */
  cells: z.number().int().min(16).max(512),
  cell: z.number().positive(),
  raysPerFrame: z.number().int().positive(),
  /** Wall-clock cap (ms) of one frame's casts: a slow CPU does fewer rays instead of a long task. */
  rayBudgetMs: z.number().positive(),
  /** Neighbourhood (cells) for the floor level beside a wall and for "a wall is near". */
  reach: z.number().int().min(1).max(8),
  /** Height difference (m) that counts as a full wall beside a floor cell. */
  wallHeight: z.number().positive(),
  /** Height (m) of the dirt band at a wall's foot, and the share of it the floor beside walls gets. */
  band: z.number().positive(),
  floor: z.number().min(0).max(1),
  /** Linear colour multiplier at full dirt, strength 0..1, and the world frequency (1/m) of its patchiness. */
  tint: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
  strength: z.number().min(0).max(1),
  noiseScale: z.number().positive(),
});

export const GRIME = GrimeSchema.parse({
  cells: 128,
  cell: 1.5,
  raysPerFrame: 2048,
  rayBudgetMs: 1,
  reach: 2,
  wallHeight: 3,
  band: 1.4,
  floor: 0.7,
  tint: [0.3, 0.25, 0.2],
  strength: 1,
  noiseScale: 0.6,
});
