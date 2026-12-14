import { z } from 'zod';

/**
 * Ground look (late-spring Slemani): ground-class colours, the mountain/plain tint used where the city data has no
 * land cover, procedural detail scales for the terrain shader, and the grass tufts drawn around the camera.
 * Colours are sRGB hex strings (as a painter picks them); the game converts them to linear.
 */
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Unit = z.number().min(0).max(1);
const Range = z.tuple([z.number(), z.number()]).refine(([a, b]) => a < b, 'range must increase');

export const TerrainLookSchema = z.object({
  /** Base colour per GroundClass (0 bare/urban, 1 grass, 2 water, 3 paved, 4 trees, 5 sand, 6 farmland). */
  ground: z.array(Hex).length(7),
  /** Compacted concrete / gravel of courtyards, yards and lanes inside the mapped city (replaces brown earth there). */
  urbanYard: Hex,
  /** Paved weight given to urban yards (less weeds, grey grain, slab joints) and the noise-patch range over which a
   * yard turns into brown vacant-lot earth. */
  yard: z.object({ paved: Unit, vacantPatch: Range }),
  /** Shader colours: weeds on urban earth, worn dirt, sun-dried and lush grass tones. */
  weeds: Hex,
  dirt: Hex,
  dryGrass: Hex,
  lushGrass: Hex,
  /** Crop / fallow colours picked per field, with how green each one is (drives grass tufts on it). */
  fields: z
    .array(z.object({ color: Hex, green: Unit }))
    .min(2)
    .max(6),
  /** Field size (m) along / across the furrows and the furrow direction (radians from +x). */
  fieldSize: z.tuple([z.number().positive(), z.number().positive()]),
  fieldAngle: z.number(),
  mountain: z.object({
    /** Grassy lower slopes, oak scrub, greener gullies, limestone rock (light / dark), pale summits. */
    grass: Hex,
    scrub: Hex,
    gully: Hex,
    rock: Hex,
    rockDark: Hex,
    summit: Hex,
    /** Countryside plain: fields with brown earth patches. */
    plain: Hex,
    earth: Hex,
  }),
  rules: z.object({
    /** Coarse slope (rise / run over 125 m) at which bare ground turns into mountainside. */
    mountainSlope: Range,
    /** Height above Sara Square (m) at which bare ground is mountainside whatever its slope. */
    mountainHeight: Range,
    /** Coarse slope range over which rock replaces scrub. */
    rockSlope: Range,
    /** Height range (m) where vegetation thins out towards pale summits. */
    summitHeight: Range,
    /** Laplacian (m per m², ×1000) at which a hollow reads as a green gully, and a ridge as bare rock. */
    gullyCurvature: z.number().positive(),
    /** Share of the countryside plain drawn as fields. */
    plainFields: Unit,
    /** Size (m) of the CPU noise patches that vary scrub density and field/earth mix. */
    patchSize: z.number().positive(),
  }),
  detail: z.object({
    /** Value-noise wavelengths (m): macro colour patches (two octaves), meso clumps, micro grain. */
    macro: z.tuple([z.number().positive(), z.number().positive()]),
    meso: z.number().positive(),
    micro: z.number().positive(),
    /** Camera distance (m) over which micro grain and bump fade out (no shimmer far away). */
    microFade: Range,
    bumpFade: Range,
    /** Camera distance (m) over which the finest soil / blade speckle fades out. */
    speckleFade: Range,
    /** Bump strength for grass / earth grain and for rock strata. */
    bump: z.number().min(0),
    /** Steepness (1 − normal.y, scaled by outcrop noise 0.4–2.0) over which slopes turn to rock outcrops. */
    rockSteepness: Range,
    /** Height of limestone strata bands (m). */
    strata: z.number().positive(),
    /** Camera distance (m) over which the strata bands (colour and bump) fade out. */
    strataFade: Range,
    /** Concrete slab size (m) of paved yards, joint width (m), how much a joint darkens the slab and the per-slab
     * brightness variation (± half of `tone`). */
    slab: z.object({ size: z.number().positive(), joint: z.number().positive(), dark: Unit, tone: Unit }),
  }),
});
export type TerrainLook = z.infer<typeof TerrainLookSchema>;

export const TERRAIN_LOOK: TerrainLook = TerrainLookSchema.parse({
  ground: [
    '#857a68', // bare earth (grey-brown); inside the city only vacant lots use it, see urbanYard
    '#5a8540', // grass: irrigated parks and gardens
    '#3b5c63', // water
    '#8a8781', // paved
    '#3f722b', // under trees
    '#a39477', // sand (pale earth, rarely real sand)
    '#6e8c3c', // farmland
  ],
  urbanYard: '#9b968c',
  yard: { paved: 0.6, vacantPatch: [0.75, 0.85] },
  weeds: '#617d34',
  dirt: '#7d6a52',
  dryGrass: '#878a43',
  lushGrass: '#477636',
  fields: [
    { color: '#5e8f34', green: 1 },
    { color: '#7a9a3e', green: 0.9 },
    { color: '#94a04c', green: 0.6 },
    { color: '#86704f', green: 0 },
    { color: '#a39468', green: 0.15 },
  ],
  fieldSize: [140, 60],
  fieldAngle: 0.42,
  mountain: {
    grass: '#62783a',
    scrub: '#4c5b2e',
    gully: '#4e7a2e',
    rock: '#a19c90',
    rockDark: '#7c7a73',
    summit: '#b3ad9a',
    plain: '#7a8f45',
    earth: '#8c7658',
  },
  rules: {
    mountainSlope: [0.08, 0.2],
    mountainHeight: [140, 280],
    rockSlope: [0.3, 0.62],
    summitHeight: [850, 1400],
    gullyCurvature: 2.5,
    plainFields: 0.8,
    patchSize: 700,
  },
  detail: {
    macro: [160, 41],
    meso: 4.5,
    micro: 0.45,
    microFade: [14, 45],
    bumpFade: [10, 60],
    speckleFade: [3, 12],
    bump: 0.9,
    rockSteepness: [0.12, 0.3],
    strata: 2.6,
    strataFade: [80, 400],
    slab: { size: 0.8, joint: 0.02, dark: 0.22, tone: 0.1 },
  },
});

export const GrassTierSchema = z.object({
  /** Tufts are scattered on a grid of `cell` metres inside this radius around the camera; 0 = none. */
  radius: z.number().min(0),
  cell: z.number().positive(),
  /** Slots re-scattered per frame at most (spreads a teleport over several frames). */
  perFrame: z.number().int().positive(),
});
export type GrassTier = z.infer<typeof GrassTierSchema>;

export const GrassFieldSchema = z.object({
  tiers: z.object({ high: GrassTierSchema, medium: GrassTierSchema, low: GrassTierSchema }),
  /** Blades per tuft, tuft footprint radius (m) and blade height range (m). */
  blades: z.number().int().min(3).max(12),
  spread: z.number().positive(),
  height: Range,
  /** Chance a slot on urban earth gets a (weed) tuft; parks, gardens and fields always get one. */
  weedChance: Unit,
  /** Wind sway amplitude (m at the tip) and speed (rad/s). */
  sway: z.number().min(0),
  swaySpeed: z.number().positive(),
  /** Keep-out raster resolution (m per cell) for roads, sidewalks and buildings. */
  maskCell: z.number().positive(),
});
export type GrassFieldConfig = z.infer<typeof GrassFieldSchema>;

export const GRASS_FIELD: GrassFieldConfig = GrassFieldSchema.parse({
  tiers: {
    high: { radius: 38, cell: 0.85, perFrame: 900 },
    medium: { radius: 26, cell: 1.2, perFrame: 500 },
    low: { radius: 0, cell: 1, perFrame: 1 },
  },
  blades: 9,
  spread: 0.22,
  height: [0.22, 0.48],
  weedChance: 0.35,
  sway: 0.07,
  swaySpeed: 1.7,
  maskCell: 1,
});
