import { z } from 'zod';

/**
 * City map look and fast-travel places (minimap + full-screen map). Colours are CSS colours; the raster classes
 * follow `MapClass` in engine/streaming/MapFormat.ts and road classes follow `RoadClassCode`.
 */
const Rgb = z.tuple([
  z.number().int().min(0).max(255),
  z.number().int().min(0).max(255),
  z.number().int().min(0).max(255),
]);

export const MapStyleSchema = z.object({
  /** Raster colour per MapClass (index 0–15). */
  classColors: z.array(Rgb).length(16),
  /** Brightness at hillshade 0 and 15 (flat ground is 10). */
  shadeMin: z.number().positive(),
  shadeMax: z.number().positive(),
  /** Road colour and minimum on-screen width (px) per road class 0–7. */
  roads: z.array(z.object({ color: z.string(), minPx: z.number().positive() })).length(8),
  roadCasing: z.string(),
  /** GPS route line: width in px (minimap, full map) and opacity. */
  route: z.object({
    minimapPx: z.number().positive(),
    mapPx: z.number().positive(),
    alpha: z.number().min(0).max(1),
    /** Line colour to a mission objective: cool, so it stands out from the warm main roads. */
    objective: z.string(),
  }),
  waypoint: z.string(),
  /** Current job objective marker and job givers. */
  objective: z.string(),
  job: z.string(),
  /** Hostile crew members (story fights). */
  enemy: z.string(),
  player: z.string(),
  /** Minimap radius shown at rest and at top speed (m). */
  minimapRadiusM: z.tuple([z.number().positive(), z.number().positive()]),
  /** Speed (m/s) at which the minimap is fully zoomed out. */
  minimapZoomSpeed: z.number().positive(),
  /**
   * The minimap draws its map (base image and roads) into a north-up layer and turns that bitmap each frame. The layer
   * is made again when the zoom leaves its step or the view comes within the margin of its edge.
   */
  minimapLayer: z
    .object({
      /** Ratio between neighbouring layer zoom steps; a frame's zoom stretches the layer by at most its square root. */
      zoomStep: z.number().gt(1).max(2),
      /** Layer half-width as a multiple of the view radius at its zoom step. */
      margin: z.number().gt(1.2).max(4),
      /** A layer keeps serving until the zoom is this many steps away (above 0.5, so a zoom on a boundary doesn't flip). */
      hold: z.number().gt(0.5).max(2),
    })
    .refine((l) => l.margin > l.zoomStep ** l.hold, {
      message: 'margin must cover the stretch a held layer can reach (zoomStep ** hold)',
    }),
  /** Full map zoom limits (screen px per metre). */
  maxZoom: z.number().positive(),
  /** Above this zoom the full map draws vector roads over the raster. */
  vectorZoom: z.number().positive(),
});
export type MapStyle = z.infer<typeof MapStyleSchema>;

export const MAP_STYLE: MapStyle = MapStyleSchema.parse({
  classColors: [
    [58, 66, 70], // bare / urban ground
    [52, 82, 58], // grass
    [42, 92, 128], // water
    [66, 73, 78], // paved
    [44, 74, 50], // trees
    [92, 86, 66], // sand
    [70, 80, 56], // farmland
    [96, 104, 110], // buildings
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [24, 31, 36], // outside the city
  ],
  shadeMin: 0.55,
  shadeMax: 1.25,
  roads: [
    { color: '#f0b544', minPx: 2.6 }, // trunk
    { color: '#f3c766', minPx: 2.4 }, // primary
    { color: '#f2dc9b', minPx: 2 }, // secondary
    { color: '#ece7dc', minPx: 1.7 }, // tertiary
    { color: '#d9dde1', minPx: 1.3 }, // residential
    { color: '#d0d5d9', minPx: 1.2 }, // unclassified
    { color: '#c7ccd1', minPx: 1 }, // living street
    { color: '#a9b1b8', minPx: 0.8 }, // service
  ],
  roadCasing: 'rgb(16 22 26 / 70%)',
  route: { minimapPx: 4, mapPx: 5, alpha: 0.95, objective: '#3fd0ff' },
  waypoint: '#b35cf2',
  objective: '#ffc04a',
  job: '#e2a53a',
  enemy: '#e8453c',
  player: '#ffffff',
  minimapRadiusM: [130, 300],
  minimapZoomSpeed: 30,
  minimapLayer: { zoomStep: 1.2, margin: 1.7, hold: 0.75 },
  maxZoom: 3,
  vectorZoom: 0.32,
});

/** Route finding over the road polylines (GPS line on the minimap and full map). */
export const RouteSchema = z.object({
  /** Cost multiplier per road class 0–7 (lower = preferred); edge cost = length × factor. */
  classCost: z.array(z.number().positive()).length(8),
  /** Vertices closer than this (m) are one junction. */
  snapM: z.number().positive(),
  /** No route when the player or the goal is farther than this (m) from any road. */
  maxSnapM: z.number().positive(),
  /**
   * When the start and goal snap to roads that aren't connected (an isolated service road), one of them may move to
   * a connected road at most this much (m) farther away.
   */
  rejoinM: z.number().nonnegative(),
  /** The route is recomputed when the player is farther than this (m) from it. */
  driftM: z.number().positive(),
  /** Minimum time between recomputes while the goal is unchanged (ms). */
  minIntervalMs: z.number().positive(),
  /**
   * Weighted A*: heuristic × this. 1 = always the cheapest route; 1.3 halves the search on the real city (p95
   * ~6 → ~3 ms) for routes on average as long (worst seen +6 %).
   */
  heuristicWeight: z.number().min(1).max(3),
});
export type RouteTunables = z.infer<typeof RouteSchema>;

export const ROUTE: RouteTunables = RouteSchema.parse({
  classCost: [0.8, 0.85, 0.92, 1, 1.05, 1.1, 1.3, 1.5],
  snapM: 1.5,
  maxSnapM: 150,
  rejoinM: 40,
  driftM: 25,
  minIntervalMs: 500,
  heuristicWeight: 1.3,
});

export const MapPlaceSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  /** Translation key (common namespace). */
  nameKey: z.string().startsWith('place.'),
  kind: z.enum(['square', 'mosque', 'church', 'market', 'park', 'street', 'memorial', 'stadium', 'district', 'fun']),
  lat: z.number(),
  lon: z.number(),
  /**
   * A hand-modelled landmark (LANDMARK_OVERRIDES ids in `models`: one place per real site, so a group sheet's models
   * share it): drawn as a landmark marker with its name, listed under Landmarks, and fast travel lands on foot at
   * `view` (a crowd walk point, off the carriageway) facing compass `heading`.
   */
  landmark: z
    .object({
      models: z.array(z.string().regex(/^[a-z0-9_]+$/)).min(1),
      view: z.object({
        lat: z.number(),
        lon: z.number(),
        heading: z.number().min(0).max(360),
        /** Look pitch on arrival (deg, up +): frames the landmark top to base (tests/unit/landmarkViews.test.ts). */
        pitch: z.number().min(-30).max(40).optional(),
      }),
    })
    .optional(),
});
export type MapPlace = z.infer<typeof MapPlaceSchema>;

/**
 * Named places on the map and fast-travel destinations. Names are neutral where a real business owns the name
 * (culture rules: no real business names); G reviews the wording.
 */
export const MAP_PLACES: readonly MapPlace[] = z.array(MapPlaceSchema).parse([
  { id: 'sara_square', nameKey: 'place.sara_square', kind: 'square', lat: 35.5569, lon: 45.4431 },
  { id: 'great_mosque', nameKey: 'place.great_mosque', kind: 'mosque', lat: 35.5581, lon: 45.4406 },
  { id: 'grand_bazaar', nameKey: 'place.grand_bazaar', kind: 'market', lat: 35.5562, lon: 45.4418 },
  { id: 'azadi_park', nameKey: 'place.azadi_park', kind: 'park', lat: 35.5605, lon: 45.4325 },
  { id: 'salim_street', nameKey: 'place.salim_street', kind: 'street', lat: 35.55537, lon: 45.43186 },
  { id: 'amna_suraka', nameKey: 'place.amna_suraka', kind: 'memorial', lat: 35.5622, lon: 45.4258 },
  { id: 'stadium', nameKey: 'place.stadium', kind: 'stadium', lat: 35.547, lon: 45.4289 },
  { id: 'tower_district', nameKey: 'place.tower_district', kind: 'district', lat: 35.5655, lon: 45.413 },
  { id: 'amusement_park', nameKey: 'place.amusement_park', kind: 'fun', lat: 35.576, lon: 45.465 },
  { id: 'sarchnar', nameKey: 'place.sarchnar', kind: 'district', lat: 35.58, lon: 45.395 },
]);

/** The places that are hand-modelled landmarks, in map order. */
export const LANDMARK_PLACES: readonly MapPlace[] = MAP_PLACES.filter((p) => p.landmark);

/** Blip colour per place kind (plain dots: no religious or brand symbols on the map). */
export const PLACE_COLORS: Readonly<Record<MapPlace['kind'], string>> = {
  square: '#e2a53a',
  mosque: '#4caf7a',
  church: '#4caf7a',
  market: '#e07a3a',
  park: '#7cc46a',
  street: '#d8cfbf',
  memorial: '#c9c9c9',
  stadium: '#4a9be0',
  district: '#9aa7b2',
  fun: '#e25c8a',
};
