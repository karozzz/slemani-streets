import { z } from 'zod';
import { FacadeStyleId } from './facades';

/**
 * Runtime landmark models (ADR-028). The offline pipeline bakes every landmark into the chunk building mesh and
 * the LOD tiles; for the icons below the baked triangles are dropped when their chunk / LOD tile loads and a
 * detailed procedural model is placed instead. Footprints are local metres (x east, z south) measured from the
 * loaded baked geometry with a probe (the building's wall outline), base heights from the physics terrain.
 * Facts and guesses behind each model: docs/landmarks-brief.md.
 */

const XZSchema = z.tuple([z.number(), z.number()]);
const RGBSchema = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

export const LandmarkModelIdSchema = z.enum(['grand_millennium', 'saray', 'block']);
export type LandmarkModelId = z.infer<typeof LandmarkModelIdSchema>;

/**
 * A landmark modelled by hand (ADR-037): a meshopt `.glbz` under `public/models`, packed by `npm run landmark` from
 * a Blender dump. Its origin stands on the ground at the footprint centre, +y is up and its front looks along +z.
 */
export const LandmarkAssetSchema = z.object({
  url: z.string().regex(/^\/models\/[a-z0-9_]+\.glbz$/),
  /** Compass heading the model's front faces. */
  heading: z.number().min(0).max(360),
  /** Low-detail model (`<id>_lod.glbz`, no collider) drawn beyond `lodDistance` of the camera (ADR-041). */
  lodUrl: z
    .string()
    .regex(/^\/models\/[a-z0-9_]+\.glbz$/)
    .optional(),
  /**
   * Low-detail full model (`<id>_low.glbz`, export_lite.py `low`) drawn up close instead of `url` on tiers with `low`:
   * no window/door reliefs or small props, a sixth of the rubble; same silhouette, street layout and collider.
   */
  lowUrl: z
    .string()
    .regex(/^\/models\/[a-z0-9_]+\.glbz$/)
    .optional(),
  /** Camera distance (m, to the footprint centre) where the full model gives way to `lodUrl`. */
  lodDistance: z.number().positive().default(350),
  /**
   * World x/z of the model's origin when it is not the footprint's frame centre: a model of several buildings is
   * built on its group sheet's frame, while `footprint` covers only the part whose baked roof it replaces.
   */
  origin: XZSchema.optional(),
});
export type LandmarkAssetSpec = z.infer<typeof LandmarkAssetSchema>;

/**
 * Per quality tier: every asset's `lodDistance` is scaled by `lodScale`; the full model casts the sun shadow only with
 * `fullShadow`, the LOD only within `lodShadowRadius` m of the camera (Medium's shadow pass, §13 budget).
 */
export const LandmarkTierSchema = z.object({
  lodScale: z.number().min(0.1).max(1),
  fullShadow: z.boolean(),
  lodShadowRadius: z.number().min(0),
  /** Up close, draw an asset's `lowUrl` instead of its full `url` where it has one. */
  low: z.boolean(),
});
export type LandmarkTier = z.infer<typeof LandmarkTierSchema>;
export const LANDMARK_TIERS = z
  .object({ high: LandmarkTierSchema, medium: LandmarkTierSchema, low: LandmarkTierSchema })
  .parse({
    high: { lodScale: 1, fullShadow: true, lodShadowRadius: 100_000, low: false },
    medium: { lodScale: 0.4, fullShadow: false, lodShadowRadius: 250, low: true },
    low: { lodScale: 0.12, fullShadow: false, lodShadowRadius: 0, low: true },
  });

/** The full-model variant a tier draws up close: `lowUrl` or `url`, as the tier allows. */
export function nearUrl(tier: LandmarkTier, asset: LandmarkAssetSpec): string {
  return tier.low && asset.lowUrl ? asset.lowUrl : asset.url;
}

export const LandmarkOverrideSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  model: LandmarkModelIdSchema,
  /** Baked wall outline (open ring). Holes (courtyards) need not be listed: they lie inside the ring. */
  footprint: z.array(XZSchema).min(3),
  /** Courtyards cut out of the model (open rings inside `footprint`). */
  holes: z.array(z.array(XZSchema).min(3)),
  /** Metres around the outline that still count as inside (crowns overhang the walls a little). */
  margin: z.number().min(0).max(10),
  /**
   * LOD tiles bake each building as its minimum-area rectangle, whose corners stick out of an irregular outline:
   * there the filter uses that rectangle grown by this margin (and no style test).
   */
  lodMargin: z.number().min(0).max(10),
  /** World-height range of baked vertices to drop. */
  hideMinY: z.number(),
  hideMaxY: z.number(),
  /** Baked facade style ids to drop (the landmark's own style + its baked extras); others stay untouched. */
  styles: z.array(z.number().int().min(0).max(15)).min(1),
  /** Ground height the model stands on (m, world y). */
  groundY: z.number(),
  /** Static collider for the model's lower walls (the baked walls' collider is dropped with them). */
  collider: z.boolean(),
  /** Hand-made model shown instead of the procedural one, which stays as the fallback if this fails to load. */
  asset: LandmarkAssetSchema.optional(),
  /** Height of the `block` greybox fallback (m). */
  blockHeight: z.number().positive().optional(),
  /**
   * Night floodlight wash (shader only, no real light), eased in with the street lamps: emissive `color` × `strength`
   * on the model between world heights `fromY` and `toY`. `fall` fades it towards `toY` (0 = even, 1 = gone at the
   * top, like an uplight); `walls` keeps it to upright faces (0 = every face, 1 = walls only).
   */
  nightWash: z
    .object({
      color: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]),
      strength: z.number().min(0).max(2),
      fromY: z.number(),
      toY: z.number(),
      fall: z.number().min(0).max(1),
      walls: z.number().min(0).max(1),
    })
    .refine((w) => w.toY > w.fromY, 'nightWash: toY must be above fromY')
    .optional(),
  /**
   * Drop whole baked prop instances (trees, tanks, lamps) and grass tufts inside footprint + margin, so none pokes
   * through the model's floors (ADR-041). Without it only props entirely inside the outline lose their triangles.
   */
  clearProps: z.boolean().default(false),
  /**
   * More outlines (world x/z) beside the footprint, which alone places the model: their baked building triangles are
   * dropped too (same height range, any facade style) and, with their own `clearProps`, their props and grass.
   */
  areas: z
    .array(
      z.object({
        outline: z.array(XZSchema).min(3),
        margin: z.number().min(0).max(10),
        clearProps: z.boolean().default(false),
        /** Cut baked crowd walks out of it (water a baked footway crosses, say); vehicle lanes stay. */
        clearCrowd: z.boolean().default(false),
        /**
         * A car-free precinct whose model paves its own lanes: the baked road, junction and sidewalk triangles go, its
         * lane edges leave the traffic graph (and the street dressing that follows them) and become crowd walks, and
         * its sidewalk walks are dropped.
         */
        pedestrian: z.boolean().default(false),
        /** Crowd walks added with a pedestrian area (world x, y, z), e.g. through a gate passage the bake lacks. */
        walkLinks: z.array(z.array(z.tuple([z.number(), z.number(), z.number()])).min(2)).default([]),
        /** False: a pedestrian area's lanes become no walks (a model's raised road lies over them; its walkLinks do). */
        laneWalks: z.boolean().default(true),
        /**
         * Car-only walls (world x/z segments from `hideMinY` to `hideMaxY`) across the ways a car could still drive
         * in; people, walkers, rays and the camera pass through them.
         */
        carBarriers: z.array(z.tuple([XZSchema, XZSchema])).default([]),
        /** Runtime compound walls and gates stay out of it (a model's own gate on a baked street); roads stay. */
        noDressing: z.boolean().default(false),
        /** Bare-ground albedo (sRGB #rrggbb) the terrain takes inside it instead of its class colour (no grass look). */
        groundColor: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      }),
    )
    .default([]),
});
export type LandmarkOverride = z.infer<typeof LandmarkOverrideSchema>;

/** Slemani's hand-made landmarks on their baked outlines (reference data for the model code and its tests). */
export const SLEMANI_LANDMARK_OVERRIDES: readonly LandmarkOverride[] = z.array(LandmarkOverrideSchema).parse([
  {
    id: 'grand_millennium',
    model: 'grand_millennium',
    // Overture/OSM outline as baked (irregular octagon, ≈ 41 × 32 m, long axis NW–SE).
    footprint: [
      [-3315.35, -1654.94],
      [-3315.73, -1666.53],
      [-3305.87, -1673.52],
      [-3294.34, -1671.41],
      [-3280.27, -1655.36],
      [-3277.97, -1645.15],
      [-3294.4, -1630.92],
      [-3306.17, -1636.54],
    ],
    holes: [],
    margin: 5,
    lodMargin: 2,
    hideMinY: -60,
    hideMaxY: 400,
    styles: [FacadeStyleId.glassTower, FacadeStyleId.plainProp],
    groundY: -13.6,
    collider: true,
    // Front on the south-east end of the footprint's long axis (139° / 319°), the nearer one to the old
    // porte-cochère guess. UNVERIFIED: G to confirm which way the entrance really faces.
    asset: { url: '/models/grand_millennium.glbz', heading: 139 },
  },
  {
    id: 'saray',
    model: 'saray',
    // Baked outline of the Saray north of Sara Square (≈ 60 × 45 m) and its two courtyards.
    footprint: [
      [-1.19, -99.29],
      [42.84, -77.38],
      [48.48, -88.74],
      [46.47, -89.73],
      [52.01, -100.84],
      [54.31, -99.71],
      [59.76, -110.66],
      [53.57, -113.73],
      [52.62, -111.81],
      [21.39, -127.36],
      [22.67, -129.89],
      [15.93, -133.23],
      [13.03, -127.41],
      [14.49, -126.69],
      [3.97, -105.6],
      [2.35, -106.39],
    ],
    holes: [
      [
        [31.03, -97.71],
        [39.13, -93.74],
        [44.76, -105.17],
        [36.65, -109.15],
      ],
      [
        [23.21, -101.6],
        [28.69, -112.79],
        [20.17, -116.97],
        [14.69, -105.78],
      ],
    ],
    margin: 1,
    lodMargin: 1,
    hideMinY: -20,
    hideMaxY: 60,
    styles: [FacadeStyleId.sarayArcade],
    groundY: 2.6,
    collider: true,
  },
]);

export const GrandMillenniumSpecSchema = z.object({
  /** Architectural height to the spire tip (FACT: 150 m) and storeys (FACT: 38). */
  height: z.number().positive(),
  floors: z.number().int().positive(),
  /** Podium (lobby, ballroom level): storeys, height, how far it reaches beyond the tower plan. */
  podiumFloors: z.number().int().positive(),
  podiumHeight: z.number().positive(),
  podiumGrow: z.number().nonnegative(),
  /** Plan: superellipse exponent (2 = ellipse), scale of the footprint frame, taper of the plan at the roof. */
  planExponent: z.number().min(1.5).max(8),
  planScale: z.number().positive(),
  topTaper: z.number().min(0.5).max(1),
  /** Main roof under the revolving restaurant. */
  shaftTop: z.number().positive(),
  /** Revolving restaurant drum: band heights and radius (× short half-axis). */
  restaurantBottom: z.number().positive(),
  restaurantTop: z.number().positive(),
  restaurantRadius: z.number().positive(),
  /** Crown cap above the drum and the spire. */
  crownTop: z.number().positive(),
  spireBase: z.number().positive(),
  /** White frame: end ribs that rise past the drum and meet at the spire; spine on each broad face. */
  ribWidth: z.number().positive(),
  ribDepth: z.number().positive(),
  ribApex: z.number().positive(),
  spineWidth: z.number().positive(),
  /** Glass mullion fins: one every N plan segments. */
  planSegments: z.number().int().min(24),
  mullionEvery: z.number().int().positive(),
  /** Compass heading the porte-cochère (entrance canopy) faces. */
  entranceHeading: z.number().min(0).max(360),
  colors: z.object({
    glassLow: RGBSchema,
    glassHigh: RGBSchema,
    spandrel: RGBSchema,
    frame: RGBSchema,
    mullion: RGBSchema,
    podium: RGBSchema,
    podiumGlass: RGBSchema,
    restaurantGlass: RGBSchema,
    roof: RGBSchema,
    beacon: RGBSchema,
  }),
});
export type GrandMillenniumSpec = z.infer<typeof GrandMillenniumSpecSchema>;

/** Grand Millennium Sulaimani — dimensions: 150 m / 38 floors FACT, everything else reconstructed (brief). */
export const GRAND_MILLENNIUM: GrandMillenniumSpec = GrandMillenniumSpecSchema.parse({
  height: 150,
  floors: 38,
  podiumFloors: 3,
  podiumHeight: 13,
  podiumGrow: 5,
  planExponent: 2.4,
  planScale: 0.97,
  topTaper: 0.86,
  shaftTop: 120,
  restaurantBottom: 121,
  restaurantTop: 129,
  restaurantRadius: 1.12,
  crownTop: 134,
  spireBase: 133,
  ribWidth: 2.2,
  ribDepth: 2,
  ribApex: 145,
  spineWidth: 3.2,
  planSegments: 72,
  mullionEvery: 2,
  entranceHeading: 160,
  colors: {
    glassLow: [0.13, 0.27, 0.38],
    glassHigh: [0.3, 0.5, 0.64],
    spandrel: [0.42, 0.5, 0.56],
    frame: [0.92, 0.93, 0.94],
    mullion: [0.7, 0.74, 0.77],
    podium: [0.86, 0.83, 0.76],
    podiumGlass: [0.1, 0.16, 0.2],
    restaurantGlass: [0.2, 0.36, 0.46],
    roof: [0.62, 0.64, 0.66],
    beacon: [1, 0.12, 0.08],
  },
});

/** Fake glass reflection of the landmark material (no environment map): sky and street tints, fresnel blend. */
export const LandmarkGlassSchema = z.object({
  horizon: RGBSchema,
  zenith: RGBSchema,
  ground: RGBSchema,
  /** Reflected-direction height at which the zenith tint is reached. */
  zenithAt: z.number().positive(),
  /** Reflection share looking straight at the glass and the extra share at grazing angles. */
  base: z.number().min(0).max(1),
  grazing: z.number().min(0).max(1),
});
export type LandmarkGlass = z.infer<typeof LandmarkGlassSchema>;

export const LANDMARK_GLASS: LandmarkGlass = LandmarkGlassSchema.parse({
  horizon: [0.7, 0.76, 0.8],
  zenith: [0.36, 0.55, 0.82],
  ground: [0.34, 0.32, 0.29],
  zenithAt: 0.7,
  base: 0.22,
  grazing: 0.7,
});

export const SaraySpecSchema = z.object({
  /** FACT: two storeys. */
  floors: z.number().int().positive(),
  floorHeight: z.number().positive(),
  parapet: z.number().nonnegative(),
  /** Opening rhythm along every wall. */
  bayWidth: z.number().positive(),
  /** Ground-floor arcade (square side and courtyards): arch width, height to the crown, depth of the porch. */
  arcadeWidth: z.number().positive(),
  arcadeHeight: z.number().positive(),
  arcadeDepth: z.number().positive(),
  /** Walls at least this long whose outside faces within ~35° of `arcadeHeading` (compass) get the arcade. */
  arcadeMinLength: z.number().positive(),
  arcadeHeading: z.number().min(0).max(360),
  doorWidth: z.number().positive(),
  doorHeight: z.number().positive(),
  windowWidth: z.number().positive(),
  windowHeight: z.number().positive(),
  colors: z.object({
    wall: RGBSchema,
    trim: RGBSchema,
    reveal: RGBSchema,
    arcadeBack: RGBSchema,
    door: RGBSchema,
    window: RGBSchema,
    roof: RGBSchema,
    paving: RGBSchema,
  }),
});
export type SaraySpec = z.infer<typeof SaraySpecSchema>;

/** Saray (Sara building), restored: plastered two-storey courtyard building with round-arched openings (brief). */
export const SARAY: SaraySpec = SaraySpecSchema.parse({
  floors: 2,
  floorHeight: 4.3,
  parapet: 0.9,
  bayWidth: 3.6,
  arcadeWidth: 2.6,
  arcadeHeight: 3.5,
  arcadeDepth: 2.4,
  arcadeMinLength: 15,
  arcadeHeading: 200,
  doorWidth: 1.6,
  doorHeight: 2.9,
  windowWidth: 1.2,
  windowHeight: 2.1,
  colors: {
    wall: [0.8, 0.68, 0.52],
    trim: [0.9, 0.84, 0.72],
    reveal: [0.7, 0.58, 0.44],
    arcadeBack: [0.72, 0.62, 0.5],
    door: [0.36, 0.23, 0.14],
    window: [0.14, 0.16, 0.17],
    roof: [0.62, 0.58, 0.52],
    paving: [0.72, 0.68, 0.6],
  },
});

/**
 * The alem: the gold finial on every mosque dome and minaret. A slender rod carrying stacked spheres (larger below)
 * and, at the top, a flat crescent whose horns open upward, its face turned toward the qibla. Lengths are fractions
 * of the rod length, so one layout serves every size. `detect` describes the old baked finial (a gold rod and a flat
 * gold disc, which read as a cross from afar) so the runtime can find and replace it in chunks baked before this
 * design; the pipeline emits the same alem for new bakes.
 */
export const AlemSpecSchema = z.object({
  /** Whole alem height relative to the finial it replaces (reads at 100 m). */
  heightScale: z.number().min(1).max(2),
  /** Compass bearing the crescent's face looks along (Mecca from Slemani ≈ 205°). */
  qiblaBearing: z.number().min(0).max(360),
  colour: RGBSchema,
  metalness: z.number().min(0).max(1),
  roughness: z.number().min(0).max(1),
  /** Fraction of the gold colour added as emission so it still reads in shade. */
  emissive: z.number().min(0).max(1),
  rod: z.object({ radius: z.number().positive(), sides: z.number().int().min(3).max(16) }),
  /** Spheres on the rod, bottom first: centre height and radius, as fractions of the rod length. */
  spheres: z
    .array(z.object({ at: z.number().min(0).max(1), radius: z.number().positive() }))
    .min(2)
    .max(3),
  crescent: z.object({
    /** Outer radius. */
    outerRadius: z.number().positive(),
    /** Inner (cut-out) circle radius / outer radius. */
    innerRadiusRatio: z.number().min(0.5).max(0.98),
    /** Inner circle centre offset upward / outer radius: larger = longer horns. */
    innerOffsetRatio: z.number().min(0.1).max(1),
    thickness: z.number().positive(),
    segments: z.number().int().min(6).max(48),
  }),
  detect: z.object({
    /** Largest per-channel difference from `colour` that still counts as gold. */
    colourTolerance: z.number().min(0).max(0.3),
    /** A gold cluster at least this tall (m) is a finial; the flag-mast ball has no rod and is shorter. */
    minHeight: z.number().min(0.5).max(3),
    /** Gold vertices closer than this in plan (m) belong to one cluster. */
    mergeRadius: z.number().positive().max(3),
  }),
});
export type AlemSpec = z.infer<typeof AlemSpecSchema>;

export const ALEM: AlemSpec = AlemSpecSchema.parse({
  heightScale: 1.3,
  qiblaBearing: 205,
  colour: [0.86, 0.68, 0.24],
  metalness: 0.7,
  roughness: 0.35,
  emissive: 0.22,
  rod: { radius: 0.035, sides: 8 },
  spheres: [
    { at: 0.4, radius: 0.15 },
    { at: 0.68, radius: 0.11 },
  ],
  crescent: { outerRadius: 0.4, innerRadiusRatio: 0.85, innerOffsetRatio: 0.35, thickness: 0.04, segments: 20 },
  detect: { colourTolerance: 0.05, minHeight: 0.9, mergeRadius: 0.6 },
});

export interface AlemLayout {
  /** Rod from y = 0 up into the crescent's thick bottom. */
  readonly rod: { readonly radius: number; readonly length: number };
  /** Bottom first. */
  readonly spheres: ReadonlyArray<{ readonly y: number; readonly radius: number }>;
  readonly crescent: {
    /** Centre of the outer circle (alem-local y). */
    readonly cy: number;
    readonly outerRadius: number;
    readonly innerRadius: number;
    /** Inner circle centre is this far above `cy`. */
    readonly innerOffset: number;
    readonly thickness: number;
    /** Horn tips: half the tip spacing and the tip height above `cy`. */
    readonly tipX: number;
    readonly tipY: number;
    readonly segments: number;
  };
  /** Base to the horn tips. */
  readonly height: number;
}

/** Alem parts for a rod of `rodLength` metres, standing on y = 0 (shared by the runtime model and the pipeline). */
export function alemLayout(rodLength: number, spec: AlemSpec = ALEM): AlemLayout {
  const L = rodLength;
  const R = spec.crescent.outerRadius * L;
  const r = R * spec.crescent.innerRadiusRatio;
  const d = R * spec.crescent.innerOffsetRatio;
  const tipY = (R * R - r * r + d * d) / (2 * d);
  const tipX = Math.sqrt(Math.max(0, R * R - tipY * tipY));
  const cy = L + R;
  return {
    rod: { radius: spec.rod.radius * L, length: L + R * 0.15 },
    spheres: spec.spheres.map((s) => ({ y: s.at * L, radius: s.radius * L })),
    crescent: {
      cy,
      outerRadius: R,
      innerRadius: r,
      innerOffset: d,
      thickness: spec.crescent.thickness * L,
      tipX,
      tipY,
      segments: spec.crescent.segments,
    },
    height: cy + tipY,
  };
}

/** Rod length whose alem is `heightScale` times as tall as an old finial of `finialHeight` metres. */
export function alemRodLength(finialHeight: number, spec: AlemSpec = ALEM): number {
  return (finialHeight * spec.heightScale) / alemLayout(1, spec).height;
}

/**
 * The crescent outline in its own plane (x across, y up, alem-local height), as two matching arcs from the right
 * horn tip down through the bottom to the left tip: the outer circle and the cut-out circle. Both have
 * `segments + 1` points and meet at the tips.
 */
export function alemCrescentRings(layout: AlemLayout): {
  outer: Array<[number, number]>;
  inner: Array<[number, number]>;
} {
  const c = layout.crescent;
  const outer: Array<[number, number]> = [];
  const inner: Array<[number, number]> = [];
  const a0 = Math.atan2(c.tipY, c.tipX);
  const b0 = Math.atan2(c.tipY - c.innerOffset, c.tipX);
  for (let i = 0; i <= c.segments; i++) {
    const t = i / c.segments;
    const a = a0 - t * (Math.PI + 2 * a0);
    const b = b0 - t * (Math.PI + 2 * b0);
    outer.push([Math.cos(a) * c.outerRadius, c.cy + Math.sin(a) * c.outerRadius]);
    inner.push([Math.cos(b) * c.innerRadius, c.cy + c.innerOffset + Math.sin(b) * c.innerRadius]);
  }
  return { outer, inner };
}

/** Yaw (radians, about +y) that turns a plane with normal +z to face the qibla bearing (x east, z south). */
export function alemYaw(spec: AlemSpec = ALEM): number {
  return Math.PI - (spec.qiblaBearing * Math.PI) / 180;
}

/** Slemani's hand-made landmarks (ADR-037; Blender, tools/landmarks/build_*.py) on their baked footprints. */
export const LANDMARK_OVERRIDES: readonly LandmarkOverride[] = z.array(LandmarkOverrideSchema).parse([
  {
    id: 'stadium',
    model: 'block',
    // Hull of the baked horseshoe stand and main-stand block (style stoneCommercial) with the bake's procedural
    // stands, masts and pitch trees (plain props) inside it.
    footprint: [
      [-1363.19, 829.45],
      [-1353.99, 792.5],
      [-1266.26, 698.63],
      [-1250.2, 697.69],
      [-1224.88, 711.91],
      [-1209.7, 745.57],
      [-1210.21, 763.92],
      [-1234.57, 853.32],
      [-1264.75, 881.42],
      [-1296.9, 887.07],
      [-1332.07, 873.19],
      [-1346.68, 858.03],
    ],
    holes: [],
    margin: 2,
    lodMargin: 2,
    hideMinY: -80,
    hideMaxY: 20,
    styles: [FacadeStyleId.stoneCommercial, FacadeStyleId.plainProp],
    groundY: -33.8,
    collider: true,
    blockHeight: 2,
    // Scripted in Blender from reference photos (tools/landmarks/build_stadium.py), world-oriented.
    asset: { url: '/models/stadium.glbz', heading: 180 },
  },
  {
    id: 'family_mall',
    model: 'block',
    // Baked outline of the mall (probed, style mallFins).
    footprint: [
      [-1328.19, 1595.82],
      [-1313.36, 1603.52],
      [-1296.71, 1613.34],
      [-1284.23, 1621.19],
      [-1270.93, 1631.44],
      [-1257.22, 1642.53],
      [-1243.54, 1655.04],
      [-1233.61, 1663.96],
      [-1133.37, 1731.5],
      [-1130.54, 1733.4],
      [-1187.87, 1837.95],
      [-1318.81, 1756.86],
      [-1324.92, 1754.77],
      [-1330.49, 1752.7],
      [-1335.59, 1748.81],
      [-1339.59, 1744.1],
      [-1341.57, 1738.56],
      [-1342.42, 1732.74],
      [-1341.87, 1727.66],
      [-1340.47, 1721.75],
      [-1364.93, 1706.04],
      [-1368.5, 1709.78],
      [-1373.29, 1713.53],
      [-1378.85, 1715.38],
      [-1384.16, 1715.49],
      [-1390.53, 1713.72],
      [-1395.45, 1710.47],
      [-1399.96, 1706.01],
      [-1404.88, 1702.5],
      [-1450.37, 1676.95],
      [-1442.27, 1663.04],
      [-1442.3, 1659.73],
      [-1441.61, 1656.9],
      [-1440.73, 1654.44],
      [-1439.45, 1652.28],
      [-1436.71, 1648.78],
      [-1433.05, 1644.99],
      [-1429.01, 1641.91],
      [-1427.28, 1640.6],
      [-1424.41, 1635.08],
      [-1424.5, 1632.57],
      [-1424.55, 1630.23],
      [-1424.2, 1627.6],
      [-1423.35, 1625.12],
      [-1421.97, 1622.11],
      [-1419.74, 1618.88],
      [-1417.12, 1616.12],
      [-1415.03, 1614.28],
      [-1413.37, 1612.79],
      [-1411.76, 1610.42],
      [-1409.89, 1607.41],
      [-1393.77, 1579.47],
      [-1391.98, 1576.28],
      [-1369.01, 1588.88],
      [-1350.1, 1598.79],
    ],
    holes: [],
    margin: 2,
    lodMargin: 2,
    hideMinY: -100,
    hideMaxY: 20,
    styles: [FacadeStyleId.mallFins],
    groundY: -60.5,
    collider: true,
    blockHeight: 22,
    // Scripted in Blender from reference photos (tools/landmarks/build_family_mall.py), world-oriented; no names or logos.
    asset: { url: '/models/family_mall.glbz', heading: 180 },
  },
  {
    id: 'magma_square',
    model: 'block',
    // Baked L outline of the open-air mall at the university gate (probed, style 0): road row + south-west leg.
    footprint: [
      [-8270.49, -1800.27],
      [-8152.38, -1771.77],
      [-8173.07, -1686.13],
      [-8243.19, -1703.04],
      [-8251.26, -1669.6],
      [-8299.24, -1681.19],
    ],
    holes: [],
    margin: 2,
    lodMargin: 2,
    hideMinY: -80,
    hideMaxY: -40,
    styles: [0],
    // Plaza level: flush with the east (parking) side; the site falls ~7.7 m to the south-west onto a plinth.
    groundY: -61.3,
    collider: true,
    blockHeight: 11,
    // Scripted in Blender from ~235 reference photos (tools/landmarks/build_magma_square.py), world-oriented; no names or logos.
    asset: { url: '/models/magma_square.glbz', heading: 180 },
  },
  {
    id: 'majidi_mall',
    model: 'block',
    // Baked outline of the big mall on the Kirkuk road (probed, style 0): long slab plus the east wing and a west pavilion.
    footprint: [
      [-6604.54, -964.76],
      [-6576.56, -1037.61],
      [-6541.52, -1045.44],
      [-6511.58, -1033.28],
      [-6502.54, -1029.78],
      [-6505.73, -1021.45],
      [-6377.29, -972.14],
      [-6353.3, -1034.64],
      [-6286.61, -1009.02],
      [-6293.54, -991.01],
      [-6310.62, -997.55],
      [-6359.44, -870.56],
    ],
    holes: [],
    margin: 2,
    lodMargin: 2,
    hideMinY: -125,
    hideMaxY: -90,
    styles: [0],
    // Entrance (north-north-east) side level; the site falls ~4 m west to east.
    groundY: -113.2,
    collider: true,
    blockHeight: 14,
    // Scripted in Blender from reference photos (tools/landmarks/build_majidi_mall.py), world-oriented; sign panels blank.
    asset: { url: '/models/majidi_mall.glbz', heading: 180 },
  },
  {
    id: 'sulaimani_museum',
    model: 'block',
    // Baked outline under the "Slemani Museum" map label (probed, style stoneCommercial).
    footprint: [
      [-1600.78, -24.41],
      [-1581.36, -80.8],
      [-1554.45, -71.53],
      [-1573.88, -15.16],
    ],
    holes: [],
    margin: 1,
    lodMargin: 1,
    hideMinY: -60,
    hideMaxY: 20,
    styles: [FacadeStyleId.stoneCommercial],
    groundY: -23.2,
    collider: true,
    blockHeight: 8,
    // Scripted in Blender from reference photos (tools/landmarks/build_sulaimani_museum.py), world-oriented.
    asset: { url: '/models/sulaimani_museum.glbz', heading: 180 },
  },
  {
    id: 'amna_suraka',
    model: 'block',
    // Baked outline of the Red Security building (probed from the chunk mesh, style brickCompound).
    footprint: [
      [-1583.03, -578.33],
      [-1578.9, -586.35],
      [-1606.84, -602.61],
      [-1618.74, -585.38],
      [-1593.25, -574.2],
      [-1589.59, -581],
    ],
    holes: [],
    margin: 1,
    lodMargin: 1,
    hideMinY: -60,
    hideMaxY: 20,
    styles: [FacadeStyleId.brickCompound],
    groundY: -22.6,
    collider: true,
    blockHeight: 13.6,
    // Scripted in Blender from reference photos (tools/landmarks/build_amna_suraka.py), world-oriented.
    asset: { url: '/models/amna_suraka.glbz', heading: 180 },
  },
  {
    id: 'great_mosque',
    model: 'block',
    // Baked prayer-hall outline (probed from the chunk building mesh); the bake's minarets stand on its north corners.
    footprint: [
      [-261.19, -107.95],
      [-258.08, -103.87],
      [-234.89, -99.89],
      [-229.79, -102.09],
      [-227.45, -110.92],
      [-230.7, -115.4],
      [-229.04, -123.24],
      [-224.01, -126.68],
      [-223.26, -134.9],
      [-225.83, -139.07],
      [-249.72, -143.64],
      [-254.64, -140.85],
      [-256.49, -132.05],
      [-253.65, -127.37],
      [-255.03, -120.22],
      [-259.63, -117.39],
    ],
    holes: [],
    // Wide enough to take the baked minarets and hall domes (plain props) with the hall.
    margin: 5,
    lodMargin: 2,
    hideMinY: -20,
    hideMaxY: 60,
    styles: [FacadeStyleId.mosqueBrick, FacadeStyleId.plainProp],
    groundY: 0.6,
    // Warm floodlight on the walls, domes and minarets at night (ADR-034 lamps; values to tune on sight).
    nightWash: { color: [1, 0.74, 0.46], strength: 0.3, fromY: 0.6, toY: 42, fall: 0.5, walls: 0.85 },
    collider: true,
    blockHeight: 11.8,
    // Scripted in Blender from reference photos (tools/landmarks/build_great_mosque.py), world-oriented.
    asset: { url: '/models/great_mosque.glbz', heading: 180 },
  },
  {
    id: 'grand_millennium',
    model: 'grand_millennium',
    // Overture/OSM outline as baked (irregular octagon, ≈ 41 × 32 m, long axis NW–SE).
    footprint: [
      [-3315.35, -1654.94],
      [-3315.73, -1666.53],
      [-3305.87, -1673.52],
      [-3294.34, -1671.41],
      [-3280.27, -1655.36],
      [-3277.97, -1645.15],
      [-3294.4, -1630.92],
      [-3306.17, -1636.54],
    ],
    holes: [],
    margin: 5,
    lodMargin: 2,
    hideMinY: -60,
    hideMaxY: 400,
    styles: [FacadeStyleId.glassTower, FacadeStyleId.plainProp],
    groundY: -13.6,
    collider: true,
    // Front on the south-east end of the footprint's long axis (139° / 319°), the nearer one to the old
    // porte-cochère guess. UNVERIFIED: G to confirm which way the entrance really faces.
    asset: { url: '/models/grand_millennium.glbz', heading: 139 },
  },
  {
    id: 'saray',
    model: 'saray',
    // Baked outline of the Saray north of Sara Square (≈ 60 × 45 m) and its two courtyards.
    footprint: [
      [-1.19, -99.29],
      [42.84, -77.38],
      [48.48, -88.74],
      [46.47, -89.73],
      [52.01, -100.84],
      [54.31, -99.71],
      [59.76, -110.66],
      [53.57, -113.73],
      [52.62, -111.81],
      [21.39, -127.36],
      [22.67, -129.89],
      [15.93, -133.23],
      [13.03, -127.41],
      [14.49, -126.69],
      [3.97, -105.6],
      [2.35, -106.39],
    ],
    holes: [
      [
        [31.03, -97.71],
        [39.13, -93.74],
        [44.76, -105.17],
        [36.65, -109.15],
      ],
      [
        [23.21, -101.6],
        [28.69, -112.79],
        [20.17, -116.97],
        [14.69, -105.78],
      ],
    ],
    margin: 1,
    lodMargin: 1,
    hideMinY: -20,
    hideMaxY: 60,
    styles: [FacadeStyleId.sarayArcade],
    groundY: 2.6,
    collider: true,
    // Scripted in Blender from reference photos (tools/landmarks/build_saray.py), built on this footprint in world
    // orientation, so it needs no turn.
    asset: { url: '/models/saray.glbz', heading: 180 },
  },
]);
