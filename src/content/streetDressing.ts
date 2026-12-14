import { z } from 'zod';

/**
 * Street dressing tunables: raised medians with painted metal fences, pedestrian railings, bollards and residential
 * compound walls with metal gates. Generated at runtime per chunk from the nav data (docs/street-dressing.md).
 * Colours are linear-ish RGB triples; distances are metres.
 */

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

/** Road class codes as baked in the nav data (`RoadClassCode`): trunk 0, primary 1, secondary 2, tertiary 3 … */
const ClassSet = z.array(z.number().int().min(0).max(7)).min(1);

const TierClutter = z.object({ clutterRadius: z.number().nonnegative(), lightProps: z.boolean() });

export const StreetDressingSchema = z.object({
  /** Sidewalk widths per road class code, mirrored from tools/city/06-roads.ts (SIDEWALK_WIDTH). */
  sidewalkWidth: z.array(z.number().nonnegative()).length(8),
  median: z.object({
    classes: ClassSet,
    minRoadWidth: z.number().positive(),
    /** Shortest median run worth building. */
    minRunLength: z.number().positive(),
    /** Kerb block height above the road surface. */
    kerbHeight: z.number().positive(),
    /** Widest half-width of the kerb strip; narrowed so the inner traffic lanes always clear it. */
    maxHalfWidth: z.number().positive(),
    minHalfWidth: z.number().positive(),
    /** Clearance kept between the strip and the inner edge of a car in the lane next to the centreline. */
    carClearance: z.number().nonnegative(),
    fenceHeight: z.number().positive(),
    postSpacing: z.number().positive(),
    /** Gap left at each real junction end: base + share of the road width. */
    junctionGapBase: z.number().nonnegative(),
    junctionGapPerWidth: z.number().nonnegative(),
    /** Nodes farther than this from the chunk border have every incident edge loaded (edges are ≤ 120 m). */
    reliableNodeDistance: z.number().positive(),
    /** Chance that a given road gets a median fence at all (rest: kerb + planting only). */
    fenceChance: z.number().min(0).max(1),
    shrubSpacing: z.number().positive(),
    shrubChance: z.number().min(0).max(1),
    treeSpacing: z.number().positive(),
    treeChance: z.number().min(0).max(1),
    kerbColors: z.array(Rgb).min(1),
    paintedKerbChance: z.number().min(0).max(1),
    paintedKerbStripe: z.number().positive(),
    fenceColors: z.array(Rgb).min(1),
    shrubColors: z.array(Rgb).min(1),
    blossomColors: z.array(Rgb).min(1),
  }),
  railing: z.object({
    classes: ClassSet,
    minRoadWidth: z.number().positive(),
    /** Distance from the carriageway edge to the railing line (just behind the kerb, clear of street lamps). */
    edgeOffset: z.number().nonnegative(),
    height: z.number().positive(),
    postSpacing: z.number().positive(),
    minRun: z.number().positive(),
    maxRun: z.number().positive(),
    minGap: z.number().positive(),
    maxGap: z.number().positive(),
    coverage: z.number().min(0).max(1),
    colors: z.array(Rgb).min(1),
  }),
  bollard: z.object({
    height: z.number().positive(),
    radius: z.number().positive(),
    /** Bollards stand in a row across the end of a pedestrian street; an even count keeps the centre open. */
    perRow: z.number().int().min(2),
    spacing: z.number().positive(),
    colors: z.array(Rgb).min(1),
    bandColor: Rgb,
  }),
  /** The maker's Instagram banner on many building walls by a street (never near mosques, shrines or memorials). */
  poster: z.object({
    /** Share of chunks (250 m squares) that get banners, how many at most, and how far apart (m). */
    chunkChance: z.number().min(0).max(1),
    perChunk: z.number().int().min(1).max(12),
    spacing: z.number().nonnegative(),
    width: z.number().positive(),
    height: z.number().positive(),
    /** Bottom edge above the wall's foot (clears the shopfronts). */
    bottom: z.number().nonnegative(),
    /** Narrowest wall that can hold it. */
    minWall: z.number().positive(),
    /** Farthest a road centreline may be in front of the wall. */
    streetReach: z.number().positive(),
    /** Extra distance kept beyond each no-weapon zone. */
    zoneMargin: z.number().nonnegative(),
  }),
  wall: z.object({
    classes: ClassSet,
    /** Wall centre line: carriageway edge + sidewalk + this. */
    outerOffset: z.number().nonnegative(),
    thickness: z.number().positive(),
    minHeight: z.number().positive(),
    maxHeight: z.number().positive(),
    /** Low block wall below an iron-bar infill ("mixed" style). */
    mixedBaseHeight: z.number().positive(),
    pillarSpacing: z.number().positive(),
    pillarSize: z.number().positive(),
    lotMin: z.number().positive(),
    lotMax: z.number().positive(),
    /** Share of lots that get a wall at all. */
    coverage: z.number().min(0).max(1),
    /** Multiplier on coverage inside the old core (shopfronts, courtyards) — see `oldCoreRadius`. */
    oldCoreFactor: z.number().min(0).max(1),
    oldCoreRadius: z.number().positive(),
    mixedChance: z.number().min(0).max(1),
    gateChance: z.number().min(0).max(1),
    carGateWidth: z.number().positive(),
    doorWidth: z.number().positive(),
    /** A wall needs this much building-free ground behind it (the yard), else it would hug a facade. */
    yardDepth: z.number().nonnegative(),
    /** Clearance kept to any carriageway other than the street the wall belongs to. */
    roadClearance: z.number().nonnegative(),
    /** Spacing (m) of the validity samples along a wall line; also the resolution of where walls start and stop. */
    sampleStep: z.number().positive(),
    minRun: z.number().positive(),
    wallColors: z.array(Rgb).min(1),
    baseColor: Rgb,
    copingColor: Rgb,
    gateColors: z.array(Rgb).min(1),
  }),
  /** Bus / minibus stops: a shelter (or just a pole where the sidewalk is too narrow) on the kerb side of arterials. */
  busStop: z.object({
    classes: ClassSet,
    /** One candidate per this much sidewalk edge (m) on average; the spacing rule below then thins them out. */
    candidateSpacing: z.number().positive(),
    /** Two stops on the same side of a street are never closer than this (m). */
    minSpacing: z.number().positive(),
    /** Kept free at each real junction end of an edge (m). */
    junctionGap: z.number().nonnegative(),
    /** Distance from the carriageway edge to the front of the prop (clear of the street lamps' line). */
    kerbOffset: z.number().nonnegative(),
    shelterLength: z.number().positive(),
    shelterDepth: z.number().positive(),
    /** Sidewalk width that must stay free beside a prop (pedestrian walkway). */
    minClear: z.number().positive(),
    /** Footprint depth of a bare pole stop, used where the sidewalk is too narrow for a shelter. */
    poleDepth: z.number().positive(),
    poleHeight: z.number().positive(),
    /** Gap kept to other dressing (railings, walls, bollards) around the footprint. */
    dressingClearance: z.number().nonnegative(),
    /** Largest ground height difference under one prop. */
    maxSlope: z.number().positive(),
    roofColors: z.array(Rgb).min(1),
    frameColors: z.array(Rgb).min(1),
    panelColor: Rgb,
    benchColors: z.array(Rgb).min(1),
    plateColor: Rgb,
    pictogramBody: Rgb,
    pictogramDark: Rgb,
  }),
  /** Street kiosks (tea, snacks, newspapers): against the building side of wide sidewalks near junctions. */
  kiosk: z.object({
    classes: ClassSet,
    /** Chance that a real junction end of an eligible edge grows a kiosk on a given side. */
    chance: z.number().min(0).max(1),
    /** At most one kiosk per this much street (m), on the same side. */
    minSpacing: z.number().positive(),
    /** A kiosk stands between these distances from the junction node along the edge. */
    minFromJunction: z.number().nonnegative(),
    reach: z.number().nonnegative(),
    width: z.number().positive(),
    depth: z.number().positive(),
    height: z.number().positive(),
    /** How far the counter shelf projects in front of the box. */
    counterReach: z.number().nonnegative(),
    counterHeight: z.number().positive(),
    /** Air between the back wall and the sidewalk's outer edge. */
    backGap: z.number().nonnegative(),
    flapLength: z.number().positive(),
    minClear: z.number().positive(),
    dressingClearance: z.number().nonnegative(),
    /** Distance to a bus stop planned in the same chunk. */
    busStopGap: z.number().nonnegative(),
    maxSlope: z.number().positive(),
    goodsMin: z.number().int().nonnegative(),
    goodsMax: z.number().int().nonnegative(),
    kettleChance: z.number().min(0).max(1),
    bodyColors: z.array(Rgb).min(1),
    roofBandColors: z.array(Rgb).min(1),
    counterColor: Rgb,
    goodsColors: z.array(Rgb).min(1),
    kettleColor: Rgb,
  }),
  /** Length (m) of one repeat of the iron-bar pattern (`bars.perTile` bars). */
  /** Lived-in clutter (docs/street-dressing.md, "Clutter"): roof kit, shopfronts, power lines, light sidewalk props. */
  clutter: z.object({
    /** Extra distance kept from protected zones (mosques, shrines, memorials) on top of their radius. */
    zoneMargin: z.number().nonnegative(),
    /** Merged prisms + cylinders the clutter may add to one chunk (roof kit, awnings, shutters, poles, cables). */
    maxMergedPerChunk: z.number().int().positive(),
    /** Light props (bins, carts, chairs, pots) per chunk: separate instances so a later system can knock them over. */
    maxLightPerChunk: z.number().int().nonnegative(),
    /** Global instance capacity per light-prop kind (one draw call each). */
    instanceCapacity: z.number().int().positive(),
    roof: z.object({
      /** Flat roof triangles only (normal y above this), at least `minArea` m². */
      minNormalY: z.number().min(0).max(1),
      minArea: z.number().positive(),
      /** Items per 100 m² of roof, at most `maxPerRoof`. */
      per100m2: z.number().nonnegative(),
      maxPerRoof: z.number().int().nonnegative(),
      /** Relative weights: dish, AC condenser, water tank, solar heater, generator box. */
      weights: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
      tankColors: z.array(Rgb).min(1),
      metalColor: Rgb,
      dishColor: Rgb,
      panelColor: Rgb,
      generatorColors: z.array(Rgb).min(1),
    }),
    /** AC condensers hung on building walls facing a street. */
    wallAc: z.object({ chance: z.number().min(0).max(1), storey: z.number().positive(), color: Rgb }),
    shopfront: z.object({
      classes: ClassSet,
      /** How far in front of the wall the street centreline may be. */
      streetReach: z.number().positive(),
      bayWidth: z.number().positive(),
      minWall: z.number().positive(),
      /** Share of bays that are shops with an awning, and of those a closed shutter. */
      awningChance: z.number().min(0).max(1),
      shutterChance: z.number().min(0).max(1),
      awningDepth: z.number().positive(),
      /** Awning top edge at the wall and its drop at the front (stays above head height). */
      awningTop: z.number().positive(),
      awningDrop: z.number().nonnegative(),
      shutterHeight: z.number().positive(),
      awningColors: z.array(Rgb).min(1),
      shutterColors: z.array(Rgb).min(1),
    }),
    powerLine: z.object({
      classes: ClassSet,
      spacing: z.number().positive(),
      endGap: z.number().nonnegative(),
      /** From the carriageway edge onto the sidewalk (the kerb line, like the lamps). */
      kerbOffset: z.number().nonnegative(),
      height: z.number().positive(),
      radius: z.number().positive(),
      sag: z.number().nonnegative(),
      cables: z.number().int().min(1).max(4),
      poleColor: Rgb,
      cableColor: Rgb,
      /** Least gap (m) between a power pole and a lamp post or tree trunk; also the step it slides by to find one. */
      poleClearance: z.number().positive(),
    }),
    /**
     * Per quality tier: roof and wall clutter shows on chunks within `clutterRadius` m of the focus (distance to the
     * chunk square; 0 = never built), light props only where `lightProps` is on.
     */
    tiers: z.object({ high: TierClutter, medium: TierClutter, low: TierClutter }),
    /** Light props knocked over by a car (bins, carts, chairs, potted trees). */
    knock: z.object({
      /** Car speed above which a prop tumbles instead of standing as an obstacle. */
      minKmh: z.number().positive(),
      /** Tumbling props at once; the oldest goes first when another is knocked. */
      maxDebris: z.number().int().positive(),
      /** Seconds a tumbling prop lives before it disappears (it comes back when the chunk is rebuilt). */
      lifetime: z.number().positive(),
      /** kg/m³ of the prop's box: light enough that the car barely notices. */
      density: z.number().positive(),
      /** Share of the car's velocity the prop takes, and its upward kick (m/s) and spin (rad/s). */
      carry: z.number().nonnegative(),
      lift: z.number().nonnegative(),
      spin: z.number().nonnegative(),
      /** Metres looked ahead of the bumper per (m/s) of speed, so the prop goes before the car hits its box. */
      lookAhead: z.number().nonnegative(),
      /** Traffic cars within this distance (m) of the player knock props too; farther ones are not checked. */
      trafficRadius: z.number().nonnegative(),
    }),
    sidewalkProps: z.object({
      classes: ClassSet,
      /** One candidate spot per this many metres of each side of a street. */
      spacing: z.number().positive(),
      chance: z.number().min(0).max(1),
      /** Sidewalk width that must stay free between the kerb and a prop (nav path). */
      minClear: z.number().positive(),
      backGap: z.number().nonnegative(),
      dressingClearance: z.number().nonnegative(),
      maxSlope: z.number().positive(),
      /** Relative weights: bin, fruit cart, tea cart (with chairs), corn cart, potted tree. */
      weights: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
      binTints: z.array(Rgb).min(1),
      chairTints: z.array(Rgb).min(1),
      cartTints: z.array(Rgb).min(1),
    }),
  }),
  barTileMetres: z.number().positive(),
  bars: z.object({
    perTile: z.number().int().positive(),
    /** Share of each bar period that is iron (the far-distance coverage). */
    share: z.number().gt(0).lt(1),
    /** Bar periods per pixel where the bars start to blend toward the average coverage, and where the blend is complete. */
    blendStart: z.number().positive(),
    blendEnd: z.number().positive(),
    /** Opacity under which a fragment is discarded (empty gaps); keeps the depth buffer clean without a hard cut. */
    cutoff: z.number().min(0).max(0.5),
    roughness: z.number().min(0).max(1),
  }),
  /** Hard cap on box primitives per chunk so a dense chunk can never blow the frame or triangle budget. */
  maxPrismsPerChunk: z.number().int().positive(),
  /** Footprint raster cell (m) used to keep walls out of buildings. */
  footprintCell: z.number().positive(),
  /** How far from the player the Rapier colliders for dressing are built / dropped (m). */
  /** Chunks farther than this from the focus wait unbuilt (fences are small; far ones are not worth the triangles). */
  buildRadius: z.number().positive(),
  /** ... and within this share of the quality tier's chunk radius (fewer fences on phones). */
  tierRadiusShare: z.number().positive().max(1),
  /** Milliseconds of dressing planning / meshing allowed per frame (work resumes next frame). */
  frameBudgetMs: z.number().positive(),
  /** Rapier boxes created per frame while a chunk's colliders stream in. */
  colliderBatch: z.number().int().positive(),
  colliderAddRadius: z.number().positive(),
  colliderRemoveRadius: z.number().positive(),
});
export type StreetDressingConfig = z.infer<typeof StreetDressingSchema>;

export const STREET_DRESSING: StreetDressingConfig = StreetDressingSchema.parse({
  sidewalkWidth: [3, 3, 3, 2.5, 1.8, 2, 1.5, 0],
  median: {
    classes: [0, 1, 2],
    minRoadWidth: 13.5,
    minRunLength: 14,
    kerbHeight: 0.22,
    maxHalfWidth: 0.6,
    minHalfWidth: 0.3,
    carClearance: 1.05,
    fenceHeight: 1.0,
    postSpacing: 2.5,
    junctionGapBase: 6,
    junctionGapPerWidth: 0.5,
    reliableNodeDistance: 70,
    fenceChance: 0.85,
    shrubSpacing: 1.1,
    shrubChance: 0.8,
    treeSpacing: 14,
    treeChance: 0.55,
    kerbColors: [
      [0.62, 0.61, 0.58],
      [0.55, 0.54, 0.52],
    ],
    paintedKerbChance: 0.5,
    paintedKerbStripe: 1.2,
    fenceColors: [
      [0.05, 0.05, 0.06],
      [0.07, 0.16, 0.1],
      [0.82, 0.82, 0.8],
      [0.1, 0.16, 0.3],
    ],
    shrubColors: [
      [0.13, 0.28, 0.1],
      [0.2, 0.34, 0.12],
      [0.1, 0.22, 0.12],
    ],
    blossomColors: [
      [0.85, 0.35, 0.5],
      [0.92, 0.9, 0.85],
      [0.9, 0.7, 0.2],
    ],
  },
  railing: {
    classes: [0, 1],
    minRoadWidth: 13.5,
    edgeOffset: 0.12,
    height: 1.0,
    postSpacing: 2.4,
    minRun: 10,
    maxRun: 26,
    minGap: 4,
    maxGap: 9,
    coverage: 0.5,
    colors: [
      [0.05, 0.05, 0.06],
      [0.62, 0.64, 0.66],
      [0.1, 0.16, 0.3],
    ],
  },
  bollard: {
    height: 0.8,
    radius: 0.1,
    perRow: 4,
    spacing: 1.8,
    colors: [
      [0.5, 0.5, 0.48],
      [0.12, 0.12, 0.13],
    ],
    bandColor: [0.9, 0.78, 0.15],
  },
  poster: {
    chunkChance: 1,
    perChunk: 12,
    spacing: 15,
    width: 2.8,
    height: 3.5,
    bottom: 3.6,
    minWall: 3.2,
    streetReach: 22,
    zoneMargin: 80,
  },
  wall: {
    classes: [3, 4, 5, 6],
    outerOffset: 0.12,
    thickness: 0.24,
    minHeight: 1.9,
    maxHeight: 2.5,
    mixedBaseHeight: 1.0,
    pillarSpacing: 3.6,
    pillarSize: 0.42,
    lotMin: 12,
    lotMax: 24,
    coverage: 0.7,
    oldCoreFactor: 0.4,
    oldCoreRadius: 600,
    mixedChance: 0.35,
    gateChance: 0.9,
    carGateWidth: 3.4,
    doorWidth: 1.1,
    yardDepth: 1.2,
    roadClearance: 0.6,
    sampleStep: 2,
    minRun: 5,
    wallColors: [
      [0.82, 0.76, 0.62],
      [0.86, 0.84, 0.78],
      [0.72, 0.66, 0.55],
      [0.78, 0.7, 0.5],
      [0.62, 0.64, 0.6],
      [0.74, 0.8, 0.72],
      [0.84, 0.62, 0.5],
    ],
    baseColor: [0.38, 0.36, 0.33],
    copingColor: [0.58, 0.57, 0.54],
    gateColors: [
      [0.08, 0.1, 0.09],
      [0.14, 0.3, 0.2],
      [0.35, 0.18, 0.1],
      [0.14, 0.2, 0.4],
      [0.45, 0.1, 0.08],
    ],
  },
  busStop: {
    classes: [1, 2, 3],
    candidateSpacing: 50,
    minSpacing: 300,
    junctionGap: 25,
    kerbOffset: 0.55,
    shelterLength: 3,
    shelterDepth: 0.9,
    minClear: 1.5,
    poleDepth: 0.25,
    poleHeight: 2.75,
    dressingClearance: 0.5,
    maxSlope: 0.35,
    roofColors: [
      [0.14, 0.3, 0.2],
      [0.12, 0.2, 0.4],
      [0.55, 0.12, 0.1],
      [0.62, 0.62, 0.6],
    ],
    frameColors: [
      [0.07, 0.07, 0.08],
      [0.4, 0.42, 0.44],
    ],
    panelColor: [0.5, 0.62, 0.68],
    benchColors: [
      [0.4, 0.26, 0.14],
      [0.3, 0.32, 0.34],
    ],
    plateColor: [0.1, 0.25, 0.6],
    pictogramBody: [0.95, 0.95, 0.92],
    pictogramDark: [0.06, 0.08, 0.14],
  },
  kiosk: {
    classes: [0, 1, 2],
    chance: 0.1,
    minSpacing: 150,
    minFromJunction: 14,
    reach: 40,
    width: 2,
    depth: 1.25,
    height: 2.4,
    counterReach: 0.15,
    counterHeight: 0.95,
    backGap: 0.03,
    flapLength: 0.65,
    minClear: 1.5,
    dressingClearance: 0.5,
    busStopGap: 12,
    maxSlope: 0.35,
    goodsMin: 4,
    goodsMax: 7,
    kettleChance: 0.5,
    bodyColors: [
      [0.82, 0.78, 0.68],
      [0.6, 0.66, 0.62],
      [0.7, 0.74, 0.8],
      [0.78, 0.7, 0.58],
    ],
    roofBandColors: [
      [0.75, 0.15, 0.12],
      [0.15, 0.42, 0.3],
      [0.1, 0.3, 0.65],
      [0.9, 0.62, 0.12],
      [0.45, 0.2, 0.55],
    ],
    counterColor: [0.45, 0.32, 0.2],
    goodsColors: [
      [0.85, 0.2, 0.15],
      [0.95, 0.8, 0.2],
      [0.2, 0.55, 0.3],
      [0.2, 0.4, 0.8],
      [0.95, 0.95, 0.9],
      [0.9, 0.5, 0.15],
    ],
    kettleColor: [0.72, 0.74, 0.76],
  },
  clutter: {
    zoneMargin: 12,
    maxMergedPerChunk: 2500,
    maxLightPerChunk: 90,
    instanceCapacity: 1200,
    roof: {
      minNormalY: 0.97,
      minArea: 25,
      per100m2: 1.6,
      maxPerRoof: 5,
      weights: [3, 2.5, 2, 1, 0.6],
      tankColors: [
        [0.85, 0.85, 0.82],
        [0.12, 0.14, 0.16],
        [0.2, 0.35, 0.6],
        [0.75, 0.7, 0.55],
      ],
      metalColor: [0.55, 0.56, 0.57],
      dishColor: [0.88, 0.88, 0.86],
      panelColor: [0.1, 0.14, 0.25],
      generatorColors: [
        [0.25, 0.4, 0.3],
        [0.7, 0.68, 0.6],
        [0.6, 0.3, 0.15],
      ],
    },
    wallAc: { chance: 0.3, storey: 3.2, color: [0.85, 0.85, 0.83] },
    shopfront: {
      classes: [0, 1, 2, 3],
      streetReach: 16,
      bayWidth: 4,
      minWall: 3,
      awningChance: 0.6,
      shutterChance: 0.3,
      awningDepth: 1.1,
      awningTop: 3.0,
      awningDrop: 0.4,
      shutterHeight: 2.7,
      awningColors: [
        [0.72, 0.12, 0.1],
        [0.1, 0.4, 0.25],
        [0.12, 0.28, 0.6],
        [0.92, 0.65, 0.12],
        [0.9, 0.9, 0.86],
        [0.45, 0.2, 0.5],
        [0.85, 0.4, 0.15],
      ],
      shutterColors: [
        [0.55, 0.57, 0.58],
        [0.42, 0.45, 0.48],
        [0.3, 0.38, 0.5],
      ],
    },
    powerLine: {
      classes: [4, 5, 6],
      spacing: 30,
      endGap: 5,
      kerbOffset: 0.35,
      height: 7.5,
      radius: 0.12,
      sag: 0.7,
      cables: 3,
      poleColor: [0.5, 0.48, 0.45],
      cableColor: [0.04, 0.04, 0.04],
      poleClearance: 1.5,
    },
    tiers: {
      high: { clutterRadius: 2000, lightProps: true },
      medium: { clutterRadius: 60, lightProps: true },
      low: { clutterRadius: 0, lightProps: false },
    },
    knock: {
      minKmh: 15,
      maxDebris: 12,
      lifetime: 8,
      density: 40,
      carry: 1.1,
      lift: 2.5,
      spin: 6,
      lookAhead: 0.05,
      trafficRadius: 60,
    },
    sidewalkProps: {
      classes: [1, 2, 3, 4, 5],
      spacing: 12,
      chance: 0.7,
      minClear: 1.2,
      backGap: 0.15,
      dressingClearance: 0.3,
      maxSlope: 0.35,
      weights: [3, 1, 1.2, 0.7, 1.5],
      binTints: [
        [0.15, 0.4, 0.2],
        [0.2, 0.3, 0.55],
        [0.45, 0.45, 0.45],
      ],
      chairTints: [
        [0.95, 0.95, 0.92],
        [0.75, 0.12, 0.1],
        [0.15, 0.3, 0.65],
        [0.2, 0.55, 0.3],
      ],
      cartTints: [
        [1, 1, 1],
        [0.85, 0.9, 1],
        [1, 0.9, 0.8],
      ],
    },
  },
  barTileMetres: 0.5,
  bars: { perTile: 4, share: 0.375, blendStart: 0.2, blendEnd: 0.5, cutoff: 0.02, roughness: 0.6 },
  maxPrismsPerChunk: 6000,
  footprintCell: 1,
  buildRadius: 480,
  tierRadiusShare: 0.6,
  frameBudgetMs: 3,
  colliderBatch: 40,
  colliderAddRadius: 220,
  colliderRemoveRadius: 330,
});
