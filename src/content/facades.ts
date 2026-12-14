import { z } from 'zod';

const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
const Share = z.number().min(0).max(1);

/**
 * Wall finish shares of one style; the shader picks one per building from its seed, so new looks are reached by
 * remapping the baked style ids (which cannot change) instead of adding ids. See docs/slemani-streets-look.md.
 */
export const FacadeSurfacesSchema = z
  .object({
    /** Plaster / render (cream, sand, white, peach). */
    render: Share,
    /** Cut limestone cladding ("Malkandi"-style ashlar courses). */
    stone: Share,
    /** Brick courses (old core, some public buildings). */
    brick: Share,
    /** Aluminium composite panels with ribbon glass (newer commercial blocks). */
    panel: Share,
  })
  .refine((s) => Math.abs(s.render + s.stone + s.brick + s.panel - 1) < 1e-6, 'surface shares must sum to 1');
export type FacadeSurfaces = z.infer<typeof FacadeSurfacesSchema>;

/**
 * Frame language of one facade style: window / railing colours (the shader picks one entry per building from its
 * seed, so a style reads consistently), the stone or plaster surround of punched openings, the parapet cornice and
 * the shopfront piers and shutter rails. Colours are linear RGB, sizes metres.
 */
export const FacadeFrameSchema = z.object({
  /** Window frame colours (aluminium / wood), one to three; with fewer than three the earlier ones repeat. */
  windowFrames: z.array(Rgb).min(1).max(3),
  /** Balcony railing and window grille paint, one to three. */
  railings: z.array(Rgb).min(1).max(3),
  surround: z.object({
    /** Band beside the window (0 = no surround, curtain walls and panel styles). */
    width: z.number().min(0).max(0.3),
    /** Band height above the window (the deeper head). */
    head: z.number().min(0).max(0.4),
    /** Inner jamb between surround and window frame. */
    reveal: z.number().min(0.01).max(0.1),
    /** Reveal brightness against the surround (head darker still). */
    revealShade: z.number().min(0.2).max(0.9),
    /** How far the sill projects: its relief and the length of the shadow under it. */
    sillDepth: z.number().min(0).max(0.15),
    /** Raised relief of the band. */
    relief: z.number().min(0).max(0.08),
    /** Share of plastered buildings whose surrounds are dressed stone instead of plaster. */
    stoneShare: Share,
    /** Brightness of plaster surrounds against the wall colour. */
    plasterTint: z.number().min(0.8).max(1.3),
    /** Smooth dressed stone / concrete of stone surrounds on render and brick walls. */
    stoneColor: Rgb,
  }),
  /** Projecting band under the parapet coping with a shadow line below it. */
  cornice: z.object({
    height: z.number().min(0).max(0.6),
    shadow: Share,
    relief: z.number().min(0).max(0.15),
  }),
  shopFrame: z.object({
    /** Piers between shop bays: 'surround' = surround material, 'wall' = the plain wall. */
    pier: z.enum(['surround', 'wall']),
    /** Width of the pier between two shop openings. */
    pierWidth: z.number().min(0.3).max(0.8),
    /** Steel shutter guide rails at both jambs. */
    railColor: Rgb,
    /** Shutter housing box above the opening (grey steel) ... */
    housing: Rgb,
    /** ... and the share of buildings whose housing is painted to match the wall instead. */
    housingMatch: Share,
  }),
});
export type FacadeFrame = z.infer<typeof FacadeFrameSchema>;

/** Colour in slot 0..2 of a frame palette: fewer than three entries spread over the slots (A, A, B for two). */
export function frameSlot<T>(colors: readonly T[], slot: number): T {
  return colors[Math.min(colors.length - 1, Math.floor((slot * colors.length) / 3))] as T;
}

/** One link of a per-style select chain: `style < below ? value : (inner chain)`. */
export interface StyleRun<T> {
  readonly value: T;
  readonly below: number;
}

/**
 * Plan of a per-style select chain: the last style's value first (the innermost default), then one link for every
 * style index whose value differs from the link before it, outermost last. Styles that share a value with the next
 * style need no select, so a property that is the same everywhere becomes a constant.
 */
export function styleRuns<T>(values: readonly T[], same: (a: T, b: T) => boolean): StyleRun<T>[] {
  if (values.length === 0) throw new Error('styleRuns needs at least one style');
  let current = values[values.length - 1] as T;
  const runs: StyleRun<T>[] = [{ value: current, below: Number.POSITIVE_INFINITY }];
  for (let i = values.length - 2; i >= 0; i--) {
    const value = values[i] as T;
    if (same(value, current)) continue;
    runs.push({ value, below: i + 0.5 });
    current = value;
  }
  return runs;
}

/**
 * Facade styles drawn procedurally by the building shader (floors, window bays, shopfronts).
 * Index in this array = style id baked into every building vertex by tools/city/07-buildings.ts.
 */
export const FacadeStyleSchema = z
  .object({
    id: z.string(),
    floorHeight: z.number().positive(),
    bayWidth: z.number().positive(),
    /** Window opening as fraction of bay width / floor height. */
    windowW: z.number().min(0).max(1),
    windowH: z.number().min(0).max(1),
    /** Fraction of bays without a window (blank wall). */
    blankBays: Share,
    /** Ground floor shopfronts with rolling shutters. */
    shops: z.boolean(),
    /** Concrete slab line between floors. */
    slabLines: z.boolean(),
    /** Window glass colour (linear RGB). */
    glass: Rgb,
    /** Fraction of windows with an AC unit below (very common in Slemani). */
    acUnits: Share,
    /** Wall finish shares (per building). */
    surfaces: FacadeSurfacesSchema,
    /** Round-topped (arched) window and door openings. */
    arched: z.boolean().default(false),
    /** Fraction of upper-floor bay columns with stacked balconies (slab, railing, door). */
    balconies: Share.default(0),
    /** Fraction of buildings with steel grilles over ground/first-floor windows. */
    grilles: Share.default(0),
    /** Fraction of shopfronts open (lit interior with goods) rather than shuttered. */
    shopOpen: Share.default(0.5),
    /** Fraction of windows with curtains drawn. */
    curtains: Share.default(0.25),
    /** Full-height glazing with light mullions (curtain wall): no sills, grilles or AC units. */
    curtainWall: z.boolean().default(false),
    /** Window / railing colours, surrounds, cornice and shopfront frames. */
    frame: FacadeFrameSchema,
  })
  .refine(
    (s) =>
      s.frame.surround.width === 0 ||
      0.5 * s.windowW + (s.frame.surround.reveal + s.frame.surround.width + 0.04) / (0.9 * s.bayWidth) < 0.5,
    'window surround and sill must fit inside the narrowest bay (bayWidth × 0.9)',
  )
  .refine(
    (s) =>
      s.frame.surround.width === 0 ||
      (0.55 + 0.5 * s.windowH) * s.floorHeight +
        s.frame.surround.reveal +
        (s.arched ? s.frame.surround.width : s.frame.surround.head) <
        s.floorHeight,
    'window surround head must stay inside the storey',
  )
  .refine(
    (s) =>
      s.frame.surround.width === 0 ||
      (0.55 - 0.5 * s.windowH) * s.floorHeight - 0.09 - (2 * s.frame.surround.sillDepth + 0.08) > 0,
    'sill and its shadow must stay inside the storey',
  );
export type FacadeStyle = z.infer<typeof FacadeStyleSchema>;

export const FACADE_STYLES: readonly FacadeStyle[] = z.array(FacadeStyleSchema).parse([
  {
    id: 'residential_render',
    frame: {
      windowFrames: [
        [0.86, 0.86, 0.84],
        [0.86, 0.86, 0.84],
        [0.2, 0.14, 0.1],
      ],
      railings: [
        [0.06, 0.06, 0.06],
        [0.82, 0.82, 0.8],
        [0.1, 0.22, 0.16],
      ],
      surround: {
        width: 0.16,
        head: 0.22,
        reveal: 0.06,
        revealShade: 0.55,
        sillDepth: 0.05,
        relief: 0.03,
        stoneShare: 0.35,
        plasterTint: 1.1,
        stoneColor: [0.86, 0.8, 0.68],
      },
      cornice: { height: 0.16, shadow: 0.4, relief: 0.04 },
      shopFrame: {
        pier: 'surround',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.55, 0.56, 0.56],
        housingMatch: 0.3,
      },
    },
    floorHeight: 3.2,
    bayWidth: 3.6,
    windowW: 0.42,
    windowH: 0.5,
    blankBays: 0.3,
    shops: false,
    slabLines: true,
    glass: [0.16, 0.2, 0.24],
    acUnits: 0.4,
    surfaces: { render: 0.55, stone: 0.42, brick: 0.03, panel: 0 },
    balconies: 0.35,
    grilles: 0.55,
    curtains: 0.35,
  },
  {
    id: 'stone_commercial',
    frame: {
      windowFrames: [
        [0.6, 0.61, 0.62],
        [0.3, 0.2, 0.12],
        [0.14, 0.15, 0.16],
      ],
      railings: [
        [0.06, 0.06, 0.06],
        [0.2, 0.2, 0.21],
      ],
      surround: {
        width: 0.18,
        head: 0.26,
        reveal: 0.07,
        revealShade: 0.5,
        sillDepth: 0.06,
        relief: 0.035,
        stoneShare: 0.8,
        plasterTint: 1.08,
        stoneColor: [0.88, 0.83, 0.7],
      },
      cornice: { height: 0.24, shadow: 0.5, relief: 0.06 },
      shopFrame: {
        pier: 'surround',
        pierWidth: 0.5,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0.5,
      },
    },
    floorHeight: 3.5,
    bayWidth: 3.4,
    windowW: 0.6,
    windowH: 0.58,
    blankBays: 0.1,
    shops: true,
    slabLines: false,
    glass: [0.14, 0.19, 0.23],
    acUnits: 0.25,
    surfaces: { render: 0.2, stone: 0.8, brick: 0, panel: 0 },
    balconies: 0.15,
    grilles: 0.1,
    shopOpen: 0.55,
  },
  {
    id: 'old_core_shops',
    frame: {
      windowFrames: [
        [0.2, 0.14, 0.1],
        [0.86, 0.86, 0.84],
        [0.6, 0.61, 0.62],
      ],
      railings: [
        [0.06, 0.06, 0.06],
        [0.1, 0.22, 0.16],
        [0.36, 0.34, 0.32],
      ],
      surround: {
        width: 0.14,
        head: 0.2,
        reveal: 0.06,
        revealShade: 0.55,
        sillDepth: 0.05,
        relief: 0.03,
        stoneShare: 0.5,
        plasterTint: 1.05,
        stoneColor: [0.8, 0.74, 0.62],
      },
      cornice: { height: 0.14, shadow: 0.35, relief: 0.035 },
      shopFrame: {
        pier: 'surround',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.45, 0.47, 0.46],
        housingMatch: 0.2,
      },
    },
    floorHeight: 3.3,
    bayWidth: 3.0,
    windowW: 0.38,
    windowH: 0.5,
    blankBays: 0.25,
    shops: true,
    slabLines: true,
    glass: [0.18, 0.2, 0.22],
    acUnits: 0.45,
    surfaces: { render: 0.45, stone: 0.25, brick: 0.25, panel: 0.05 },
    balconies: 0.25,
    grilles: 0.3,
    shopOpen: 0.65,
    curtains: 0.3,
  },
  {
    id: 'glass_tower',
    frame: {
      windowFrames: [[0.7, 0.72, 0.74]],
      railings: [[0.5, 0.52, 0.54]],
      surround: {
        width: 0,
        head: 0,
        reveal: 0.02,
        revealShade: 0.5,
        sillDepth: 0.03,
        relief: 0,
        stoneShare: 0,
        plasterTint: 1,
        stoneColor: [0.8, 0.8, 0.78],
      },
      cornice: { height: 0.1, shadow: 0.2, relief: 0.02 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 3.6,
    bayWidth: 1.8,
    windowW: 0.92,
    windowH: 0.82,
    blankBays: 0,
    shops: false,
    slabLines: true,
    glass: [0.2, 0.33, 0.4],
    acUnits: 0,
    surfaces: { render: 1, stone: 0, brick: 0, panel: 0 },
    curtains: 0.05,
    curtainWall: true,
  },
  {
    id: 'white_panel',
    frame: {
      windowFrames: [
        [0.6, 0.61, 0.62],
        [0.86, 0.86, 0.84],
        [0.14, 0.15, 0.16],
      ],
      railings: [
        [0.5, 0.52, 0.54],
        [0.06, 0.06, 0.06],
      ],
      surround: {
        width: 0.1,
        head: 0.14,
        reveal: 0.05,
        revealShade: 0.55,
        sillDepth: 0.04,
        relief: 0.02,
        stoneShare: 0,
        plasterTint: 1.06,
        stoneColor: [0.8, 0.8, 0.78],
      },
      cornice: { height: 0.1, shadow: 0.25, relief: 0.025 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.52, 0.53, 0.54],
        housingMatch: 0.6,
      },
    },
    floorHeight: 3.4,
    bayWidth: 4.2,
    windowW: 0.78,
    windowH: 0.42,
    blankBays: 0.05,
    shops: true,
    slabLines: true,
    glass: [0.15, 0.22, 0.28],
    acUnits: 0.1,
    surfaces: { render: 0.4, stone: 0.05, brick: 0, panel: 0.55 },
    shopOpen: 0.6,
    curtains: 0.1,
  },
  {
    id: 'plain_religious',
    frame: {
      windowFrames: [
        [0.3, 0.2, 0.12],
        [0.86, 0.86, 0.84],
      ],
      railings: [[0.1, 0.22, 0.16]],
      surround: {
        width: 0.2,
        head: 0.2,
        reveal: 0.07,
        revealShade: 0.5,
        sillDepth: 0.05,
        relief: 0.035,
        stoneShare: 0.6,
        plasterTint: 1.08,
        stoneColor: [0.86, 0.82, 0.7],
      },
      cornice: { height: 0.3, shadow: 0.5, relief: 0.06 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 5,
    bayWidth: 4.5,
    windowW: 0.3,
    windowH: 0.55,
    blankBays: 0.4,
    shops: false,
    slabLines: false,
    glass: [0.2, 0.26, 0.24],
    acUnits: 0,
    surfaces: { render: 0.6, stone: 0.4, brick: 0, panel: 0 },
    arched: true,
    curtains: 0,
  },
  {
    id: 'plain_prop',
    frame: {
      windowFrames: [[0.86, 0.86, 0.84]],
      railings: [[0.06, 0.06, 0.06]],
      surround: {
        width: 0,
        head: 0,
        reveal: 0.02,
        revealShade: 0.5,
        sillDepth: 0.03,
        relief: 0,
        stoneShare: 0,
        plasterTint: 1,
        stoneColor: [0.8, 0.8, 0.78],
      },
      cornice: { height: 0, shadow: 0.2, relief: 0 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 100,
    bayWidth: 100,
    windowW: 0,
    windowH: 0,
    blankBays: 1,
    shops: false,
    slabLines: false,
    glass: [0.2, 0.2, 0.2],
    acUnits: 0,
    surfaces: { render: 1, stone: 0, brick: 0, panel: 0 },
    curtains: 0,
  },
  {
    id: 'saray_arcade',
    frame: {
      windowFrames: [
        [0.42, 0.3, 0.18],
        [0.3, 0.2, 0.12],
      ],
      railings: [
        [0.06, 0.06, 0.06],
        [0.2, 0.14, 0.1],
      ],
      surround: {
        width: 0.22,
        head: 0.22,
        reveal: 0.07,
        revealShade: 0.5,
        sillDepth: 0.05,
        relief: 0.04,
        stoneShare: 1,
        plasterTint: 1.08,
        stoneColor: [0.86, 0.78, 0.62],
      },
      cornice: { height: 0.3, shadow: 0.5, relief: 0.06 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 4.2,
    bayWidth: 4,
    windowW: 0.36,
    windowH: 0.62,
    blankBays: 0,
    shops: false,
    slabLines: true,
    glass: [0.22, 0.14, 0.08],
    acUnits: 0,
    surfaces: { render: 1, stone: 0, brick: 0, panel: 0 },
    arched: true,
    curtains: 0,
  },
  {
    id: 'mosque_brick',
    frame: {
      windowFrames: [
        [0.2, 0.14, 0.1],
        [0.86, 0.86, 0.84],
      ],
      railings: [[0.1, 0.22, 0.16]],
      surround: {
        width: 0.22,
        head: 0.22,
        reveal: 0.07,
        revealShade: 0.5,
        sillDepth: 0.05,
        relief: 0.04,
        stoneShare: 1,
        plasterTint: 1,
        stoneColor: [0.86, 0.82, 0.7],
      },
      cornice: { height: 0.3, shadow: 0.5, relief: 0.06 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 9,
    bayWidth: 4,
    windowW: 0.32,
    windowH: 0.55,
    blankBays: 0,
    shops: false,
    slabLines: false,
    glass: [0.12, 0.2, 0.26],
    acUnits: 0,
    surfaces: { render: 0, stone: 0, brick: 1, panel: 0 },
    arched: true,
    curtains: 0,
  },
  {
    id: 'brick_compound',
    frame: {
      windowFrames: [
        [0.2, 0.14, 0.1],
        [0.6, 0.61, 0.62],
      ],
      railings: [
        [0.06, 0.06, 0.06],
        [0.36, 0.34, 0.32],
      ],
      surround: {
        width: 0.1,
        head: 0.14,
        reveal: 0.05,
        revealShade: 0.55,
        sillDepth: 0.04,
        relief: 0.025,
        stoneShare: 1,
        plasterTint: 1,
        stoneColor: [0.7, 0.69, 0.66],
      },
      cornice: { height: 0.1, shadow: 0.3, relief: 0.03 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 3.4,
    bayWidth: 3.2,
    windowW: 0.34,
    windowH: 0.42,
    blankBays: 0.15,
    shops: false,
    slabLines: true,
    glass: [0.08, 0.08, 0.08],
    acUnits: 0,
    surfaces: { render: 0, stone: 0, brick: 1, panel: 0 },
    curtains: 0,
  },
  {
    id: 'mall_fins',
    frame: {
      windowFrames: [[0.7, 0.72, 0.74]],
      railings: [[0.5, 0.52, 0.54]],
      surround: {
        width: 0,
        head: 0,
        reveal: 0.02,
        revealShade: 0.5,
        sillDepth: 0.03,
        relief: 0,
        stoneShare: 0,
        plasterTint: 1,
        stoneColor: [0.8, 0.8, 0.78],
      },
      cornice: { height: 0.1, shadow: 0.2, relief: 0.02 },
      shopFrame: {
        pier: 'wall',
        pierWidth: 0.44,
        railColor: [0.1, 0.1, 0.11],
        housing: [0.5, 0.51, 0.52],
        housingMatch: 0,
      },
    },
    floorHeight: 5.5,
    bayWidth: 1.4,
    windowW: 0.3,
    windowH: 0.96,
    blankBays: 0,
    shops: false,
    slabLines: false,
    glass: [0.3, 0.38, 0.44],
    acUnits: 0,
    surfaces: { render: 1, stone: 0, brick: 0, panel: 0 },
    curtains: 0,
  },
]);

/** Cumulative surface thresholds (render, +stone, +brick) that the shader compares a per-building hash with. */
export function surfaceThresholds(s: FacadeSurfaces): [number, number, number] {
  const a = s.render;
  const b = a + s.stone;
  return [a, b, b + s.brick];
}

/** Picks the wall finish for a building hash in [0, 1) — the CPU mirror of the shader's select chain. */
export function surfaceFor(s: FacadeSurfaces, h: number): keyof FacadeSurfaces {
  const [a, b, c] = surfaceThresholds(s);
  if (h < a) return 'render';
  if (h < b) return 'stone';
  if (h < c) return 'brick';
  return 'panel';
}

/** Shared palettes and distances of the facade shader (linear RGB, metres). */
export const FacadeLookSchema = z.object({
  /** Limestone cladding tones the wall colour is pulled towards. */
  stone: z.array(Rgb).min(1),
  /** How strongly stone and brick fronts take their palette over the baked wall colour. */
  stoneTint: Share,
  /** Iraqi brick tones (buff to red). */
  brick: z.array(Rgb).min(1),
  /** Aluminium composite panel colours (silver/white dominate). */
  panel: z.array(Rgb).min(1),
  /** Reflective glass of panel-clad blocks. */
  panelGlass: z.array(Rgb).min(1),
  /** Curtain colours. */
  curtains: z.array(Rgb).min(1),
  /** Shop sign boards (calmed: about 27% less saturated than the first palette, hue variety kept). */
  signs: z.array(Rgb).min(1),
  /** Share of shop bays that carry a sign board; the rest get a plain housing strip (exclusive 0..1). */
  signShare: z.number().gt(0).lt(1),
  /** How much of the sign colour survives at far distance (the rest blends towards the wall finish). */
  signFarTint: Share,
  /** How far the plain housing strip of a sign-less bay is desaturated from the wall finish towards grey. */
  signlessHousing: Share,
  /** Brightness of that plain housing strip relative to the (desaturated) wall finish. */
  signlessShade: Share,
  /** Faded fabric shop awnings (reds, greens, blues, creams, ochres). */
  awnings: z.array(Rgb).min(1),
  /** The pale stripe colour paired with a coloured awning. */
  awningCream: Rgb,
  /** Galvanised and painted roll-up metal canopies. */
  awningMetals: z.array(Rgb).min(1),
  /** Share of closed shop bays that carry an awning (exclusive 0..1). */
  awningShare: z.number().gt(0).lt(1),
  /** Extra share added for open shops (the shopkeeper has pulled the awning out). */
  awningOpenBoost: Share,
  /** Share of awnings that are striped fabric. */
  awningStripeShare: Share,
  /** Share of awnings that are metal rolls instead of fabric. */
  awningMetalShare: Share,
  /** Width of one awning stripe in metres. */
  awningStripeWidth: z.number().min(0.08).max(0.5),
  /** Height of the slanted canopy band in metres. */
  awningHeight: z.number().min(0.3).max(1),
  /** Outward relief of the canopy's lower edge in metres. */
  awningOut: z.number().min(0.05).max(0.3),
  /** Depth and width of the scalloped valance in metres. */
  awningScallopDepth: z.number().min(0).max(0.2),
  awningScallopWidth: z.number().min(0.1).max(0.5),
  /** Darkening cast onto the shopfront below (0..1) and how far down it reaches in metres. */
  awningShadowStrength: Share,
  awningShadowLength: z.number().min(0.2).max(1),
  /** Rolling shutter paint (galvanised grey dominates). */
  shutters: z.array(Rgb).min(1),
  /** Goods inside open shops. */
  goods: z.array(Rgb).min(1),
  /** Edge of one goods cell on the shelves in metres (coarse so shelves never read as confetti). */
  goodsCell: z.number().positive(),
  /** How strongly the goods colours show against the shop's back wall (0 = none). */
  goodsContrast: Share,
  /** Fake glass reflection: sky at the horizon, sky overhead, reflected street. */
  skyHorizon: Rgb,
  skyZenith: Rgb,
  reflectedGround: Rgb,
  /** Height of the street dirt band above the building base. */
  dirtHeight: z.number().positive(),
  /** Length of rain streaks under sills and parapets. */
  streakLength: z.number().positive(),
  /** Fine detail (masonry joints, bars, bump) fades out between these distances. */
  fineFade: z.tuple([z.number().positive(), z.number().positive()]),
  /** Mid detail (sills, AC units, sign lettering, streaks) fades out between these distances. */
  midFade: z.tuple([z.number().positive(), z.number().positive()]),
  /** Windows and shopfronts blend to an average tone between these distances. */
  farFade: z.tuple([z.number().positive(), z.number().positive()]),
  /** Emissive strength of lit interiors (open shops, a few windows). */
  interiorGlow: z.number().min(0),
  /** Steepest procedural bump tilt (tan of the angle off the wall normal); see bumpNormal. */
  bumpMaxSlope: z.number().positive().max(4),
  /**
   * Tree canopies (props whose vertex colour is leaf green): leaf clumps of `clump` metres and finer `grain`, a
   * light/dark range, sun-bleached tips tinted by `sunTint`, darker undersides and a clump bump (metres).
   * `greenOverRed` / `greenOverBlue` are the colour ratios that mark a vertex as foliage (domes stay excluded).
   */
  foliage: z.object({
    greenOverRed: z.number().min(1),
    greenOverBlue: z.number().min(1),
    clump: z.number().positive(),
    grain: z.number().positive(),
    range: z.tuple([z.number().min(0), z.number().min(0)]),
    sunTint: Rgb,
    tintShare: Share,
    underShade: Share,
    bump: z.number().min(0).max(0.5),
    /** Crown silhouette: vertex displacement amplitude (m) and noise cell size (m). */
    lumps: z.number().min(0).max(2),
    lumpSize: z.number().positive(),
    /** Wind: crown sway amplitude at the leaf tips (m), sway rate (rad/s) and leaf-card flutter (m). */
    sway: z.number().min(0).max(0.5),
    swaySpeed: z.number().positive(),
    flutter: z.number().min(0).max(0.2),
  }),
  /**
   * Flat-roof finishes, picked per building by these shares (normalised): concrete tiles on a grid, plain
   * concrete screed with stains and patches, dark bitumen membrane and silver-painted (reflective) bitumen, both
   * laid in overlapping strips `seam` metres wide.
   */
  roofs: z.object({
    shares: z.tuple([Share, Share, Share, Share]).refine((s) => s.some((x) => x > 0), 'all roof shares are 0'),
    bitumen: Rgb,
    silver: Rgb,
    seam: z.number().positive(),
    patchShare: Share,
  }),
  /** Minimum reflectance of punched window glass at normal incidence (Fresnel base, below 1). */
  windowFresnelBase: z.number().min(0).lt(1),
  /** Extra grazing-angle reflectance added on top of the base by the (1 - cos)^3 term. */
  windowFresnelGrazing: z.number().min(0),
  /** Reflection weight of punched windows. */
  windowReflectivity: Share,
  /** Reflection weight of panel-clad and curtain-wall glass (kept below 1 so office blocks read as glass, not mirrors). */
  panelReflectivity: Share,
  /** Per-pane tilt of the reflection vector's height: (paneHash - paneTiltPivot) * paneTilt, paneHash in [0, 1). */
  paneTilt: z.number().min(0).max(1),
  /** Pane hash value that leaves the reflection untilted (below 0.5 biases panes towards the sky). */
  paneTiltPivot: Share,
  /** Reflection height gained per floor (capped at five floors): upper panes see more open sky. */
  paneFloorLift: z.number().min(0).max(0.1),
  /** Floor index above which the per-floor reflection lift stops growing. */
  paneLiftFloors: z.number().int().min(0),
  /** How fast a pane's reflection turns to street colour as the reflected ray points downwards. */
  paneGroundRamp: z.number().positive(),
  /** Largest share of street colour in a pane's reflection (a window viewed from above still shows sky). */
  paneGroundMax: Share,
  /** Mix weight of the sky gradient across a pane's height (upper rows show more zenith). */
  paneSkyBand: Share,
  /** Interior mapping: the fake room behind each punched window (metres, shares, linear RGB). */
  room: z
    .object({
      /** Mean room depth behind the glass; each window varies it by +-depthVariation. */
      depth: z.number().min(2).max(6),
      depthVariation: z.number().min(0).max(0.5),
      /** Wall paint colours (warm whites, creams, pale greens and blues). */
      walls: z.array(Rgb).min(2),
      floors: z.array(Rgb).min(1),
      doors: z.array(Rgb).min(1),
      furniture: z.array(Rgb).min(1),
      /** Surface shading factors applied to the wall colour. */
      ceilingShade: z.number().min(0).max(1.5),
      floorShade: z.number().min(0).max(1.5),
      backShade: z.number().min(0).max(1.5),
      sideShade: z.number().min(0).max(1.5),
      /** Darkening towards the back of the room (0 = none). */
      depthFalloff: Share,
      /** Overall indoor exposure against the sunlit facade. */
      exposure: z.number().min(0).max(2),
      /** Emissive share of the room colour so rooms still read on walls in shade. */
      glow: z.number().min(0).max(1),
      /** Brightness multiplier and warm tint weight of lit rooms. */
      litBoost: z.number().min(1).max(4),
      litTint: Share,
      /** Share of windows with a door / a furniture band on the back wall. */
      doorShare: Share,
      furnitureShare: Share,
      /** Share of curtain-wall and panel windows that show a room at all. */
      panelShare: Share,
      /** Curtain cover: share fully drawn, share drawn from both sides; the rest hang at one side. */
      curtainFullShare: Share,
      curtainBothShare: Share,
      /** Fraction of the glass width each drawn side curtain covers. */
      curtainSideCover: z.tuple([Share, Share]),
      /** Rooms blend to the flat dark glass between these camera distances (metres). */
      fade: z.tuple([z.number().positive(), z.number().positive()]),
    })
    .refine((r) => r.curtainFullShare + r.curtainBothShare <= 1, 'curtain shares must not exceed 1')
    .refine((r) => r.fade[0] < r.fade[1], 'room fade must increase')
    .refine((r) => r.curtainSideCover[0] <= r.curtainSideCover[1], 'curtain cover range must increase'),
});
export type FacadeLook = z.infer<typeof FacadeLookSchema>;

export const FACADE_LOOK: FacadeLook = FacadeLookSchema.parse({
  stone: [
    [0.84, 0.77, 0.62],
    [0.8, 0.73, 0.6],
    [0.86, 0.82, 0.72],
    [0.74, 0.68, 0.57],
  ],
  stoneTint: 0.55,
  brick: [
    [0.62, 0.42, 0.3],
    [0.7, 0.52, 0.36],
    [0.56, 0.34, 0.25],
  ],
  panel: [
    [0.78, 0.79, 0.8],
    [0.88, 0.88, 0.87],
    [0.62, 0.64, 0.66],
    [0.8, 0.79, 0.77],
    [0.16, 0.24, 0.42],
    [0.42, 0.12, 0.1],
    [0.72, 0.62, 0.42],
    [0.3, 0.31, 0.33],
  ],
  panelGlass: [
    [0.12, 0.26, 0.36],
    [0.12, 0.3, 0.26],
    [0.2, 0.24, 0.28],
  ],
  curtains: [
    [0.85, 0.82, 0.74],
    [0.78, 0.66, 0.6],
    [0.55, 0.6, 0.66],
    [0.82, 0.78, 0.6],
  ],
  signs: [
    [0.6, 0.1, 0.09],
    [0.09, 0.22, 0.51],
    [0.14, 0.45, 0.23],
    [0.88, 0.68, 0.22],
    [0.95, 0.95, 0.94],
    [0.41, 0.09, 0.34],
    [0.82, 0.41, 0.16],
    [0.12, 0.43, 0.46],
    [0.08, 0.08, 0.09],
  ],
  awnings: [
    [0.46, 0.12, 0.1],
    [0.12, 0.3, 0.18],
    [0.1, 0.2, 0.4],
    [0.78, 0.7, 0.5],
    [0.62, 0.38, 0.14],
    [0.36, 0.14, 0.26],
    [0.14, 0.34, 0.36],
  ],
  awningCream: [0.82, 0.78, 0.66],
  awningMetals: [
    [0.52, 0.53, 0.52],
    [0.36, 0.42, 0.38],
    [0.4, 0.28, 0.24],
  ],
  awningShare: 0.34,
  awningOpenBoost: 0.14,
  awningStripeShare: 0.5,
  awningMetalShare: 0.18,
  awningStripeWidth: 0.2,
  awningHeight: 0.6,
  awningOut: 0.2,
  awningScallopDepth: 0.09,
  awningScallopWidth: 0.2,
  awningShadowStrength: 0.38,
  awningShadowLength: 0.65,
  shutters: [
    [0.6, 0.61, 0.61],
    [0.6, 0.61, 0.61],
    [0.72, 0.73, 0.73],
    [0.2, 0.32, 0.52],
    [0.22, 0.4, 0.3],
    [0.46, 0.47, 0.44],
  ],
  goods: [
    [0.8, 0.12, 0.1],
    [0.95, 0.75, 0.2],
    [0.2, 0.45, 0.75],
    [0.9, 0.9, 0.85],
    [0.25, 0.55, 0.25],
    [0.85, 0.45, 0.6],
  ],
  skyHorizon: [0.66, 0.76, 0.86],
  skyZenith: [0.3, 0.48, 0.74],
  reflectedGround: [0.32, 0.3, 0.27],
  dirtHeight: 1.6,
  streakLength: 1.3,
  fineFade: [25, 70],
  midFade: [90, 220],
  farFade: [260, 750],
  interiorGlow: 0.2,
  bumpMaxSlope: 0.45,
  foliage: {
    greenOverRed: 1.15,
    greenOverBlue: 1.4,
    clump: 0.6,
    grain: 0.18,
    range: [0.68, 1.18],
    sunTint: [1, 0.95, 0.62],
    tintShare: 0.35,
    underShade: 0.7,
    bump: 0.12,
    lumps: 0.7,
    lumpSize: 1.6,
    sway: 0.12,
    swaySpeed: 1.1,
    flutter: 0.04,
  },
  roofs: {
    shares: [0.35, 0.35, 0.2, 0.1],
    bitumen: [0.25, 0.24, 0.23],
    silver: [0.66, 0.67, 0.68],
    seam: 1,
    patchShare: 0.25,
  },
  signShare: 0.55,
  signFarTint: 0.35,
  signlessHousing: 0.5,
  signlessShade: 0.82,
  goodsCell: 0.3,
  goodsContrast: 0.4,
  windowFresnelBase: 0.35,
  windowFresnelGrazing: 0.55,
  windowReflectivity: 0.8,
  panelReflectivity: 0.7,
  paneTilt: 0.3,
  paneTiltPivot: 0.35,
  paneFloorLift: 0.04,
  paneLiftFloors: 5,
  paneGroundRamp: 3,
  paneGroundMax: 0.45,
  paneSkyBand: 0.3,
  room: {
    depth: 3.5,
    depthVariation: 0.2,
    walls: [
      [0.62, 0.58, 0.5],
      [0.66, 0.6, 0.46],
      [0.7, 0.68, 0.62],
      [0.5, 0.58, 0.44],
      [0.46, 0.55, 0.62],
      [0.62, 0.5, 0.44],
      [0.58, 0.62, 0.52],
      [0.66, 0.64, 0.58],
    ],
    floors: [
      [0.3, 0.2, 0.13],
      [0.36, 0.3, 0.24],
      [0.26, 0.24, 0.22],
    ],
    doors: [
      [0.28, 0.17, 0.1],
      [0.5, 0.46, 0.4],
      [0.22, 0.2, 0.18],
    ],
    furniture: [
      [0.2, 0.14, 0.1],
      [0.3, 0.2, 0.16],
      [0.18, 0.22, 0.28],
      [0.34, 0.12, 0.1],
    ],
    ceilingShade: 1.3,
    floorShade: 0.45,
    backShade: 0.78,
    sideShade: 1.02,
    depthFalloff: 0.35,
    exposure: 0.3,
    glow: 0.28,
    litBoost: 2,
    litTint: 0.55,
    doorShare: 0.3,
    furnitureShare: 0.4,
    panelShare: 0.5,
    curtainFullShare: 0.35,
    curtainBothShare: 0.35,
    curtainSideCover: [0.2, 0.45],
    fade: [30, 95],
  },
});

export const FacadeStyleId = {
  residentialRender: 0,
  stoneCommercial: 1,
  oldCoreShops: 2,
  glassTower: 3,
  whitePanel: 4,
  plainReligious: 5,
  plainProp: 6,
  sarayArcade: 7,
  mosqueBrick: 8,
  brickCompound: 9,
  mallFins: 10,
} as const;

/**
 * `_FACADE` vertex attribute encoding, kept inside [-1, 1] so the baker can store it as normalized int16:
 * (floor line height / 1024, style id / 16, seed ∈ [0, 1), roof height / 1024). Buildings on a slope reach down
 * past the floor line to the lowest ground; the shader draws a plinth there.
 */
export const FACADE_BASE_SCALE = 1024;
/**
 * Baked building vertices carry how far the ground there lies under the building's floor line in their colour alpha:
 * alpha = 1 − drop / FACADE_DROP_RANGE (8-bit: 0.1 m steps). The shader adds whole storeys below the floor line
 * where the ground falls away and draws a plinth under the lowest one, so every wall meets its own ground.
 */
export const FACADE_DROP_RANGE = 25.5;
export const FACADE_STYLE_SCALE = 16;

export function encodeFacade(base: number, style: number, seed: number, top = 1000): [number, number, number, number] {
  return [base / FACADE_BASE_SCALE, style / FACADE_STYLE_SCALE, seed, top / FACADE_BASE_SCALE];
}
