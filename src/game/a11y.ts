import { MAP_STYLE } from '../content/map';

/** Colour-blind presets for the gameplay colours (map blips, GPS line, race rings, heat bar, minimap roads). */
export const COLOUR_BLIND_MODES = ['off', 'deuteranopia', 'protanopia', 'tritanopia'] as const;
export type ColourBlindMode = (typeof COLOUR_BLIND_MODES)[number];

export interface GameplayPalette {
  readonly objective: string;
  readonly job: string;
  readonly waypoint: string;
  readonly enemy: string;
  /** GPS line to a mission objective (a waypoint route takes `waypoint`). */
  readonly route: string;
  /** Next race checkpoint ring (the one after it is the same colour, fainter) and the race start gate. */
  readonly checkpoint: string;
  readonly gate: string;
  /** Heat bar segments 1–5. */
  readonly heat: readonly string[];
  /** Minimap / map road colour per road class 0–7. */
  readonly roads: readonly string[];
}

const NORMAL: GameplayPalette = {
  objective: MAP_STYLE.objective,
  job: MAP_STYLE.job,
  waypoint: MAP_STYLE.waypoint,
  enemy: MAP_STYLE.enemy,
  route: MAP_STYLE.route.objective,
  checkpoint: '#ffc23d',
  gate: '#2fb8b0',
  heat: ['#f0b429', '#eb9a2a', '#e2742e', '#dc5239', '#d8343f'],
  roads: MAP_STYLE.roads.map((r) => r.color),
};

// Red–green presets lean on the Okabe–Ito set (blue / orange / yellow / vermillion); the heat bar becomes a pure
// lightness ramp. Tritanopia swaps blue–yellow for red–cyan. Road classes stay the warm-to-grey lightness ramp,
// except for tritanopia where the yellow trunk roads would fade into the grey ones.
const RED_GREEN: Partial<GameplayPalette> = {
  objective: '#f0e442',
  job: '#e69f00',
  waypoint: '#cc79a7',
  enemy: '#d55e00',
  route: '#56b4e9',
  checkpoint: '#f0e442',
  gate: '#56b4e9',
  heat: ['#f6ee8a', '#f0d040', '#e69f00', '#c46a00', '#8a3c00'],
};
const PRESETS: Record<ColourBlindMode, Partial<GameplayPalette>> = {
  off: {},
  deuteranopia: RED_GREEN,
  // Reds read darker to protanopes: a brighter vermillion for hostiles.
  protanopia: { ...RED_GREEN, enemy: '#ff6a2b' },
  tritanopia: {
    objective: '#ff7eb6',
    job: '#e05a8a',
    waypoint: '#00c2c2',
    enemy: '#e8222a',
    route: '#3fe0d0',
    checkpoint: '#ff7eb6',
    gate: '#3fe0d0',
    heat: ['#ffd0dc', '#ff9cb6', '#f0627f', '#d83a52', '#a8102a'],
    roads: ['#f07a7a', '#f29a9a', '#f2c4c4', ...NORMAL.roads.slice(3)],
  },
};

export function paletteFor(mode: ColourBlindMode): GameplayPalette {
  return { ...NORMAL, ...PRESETS[mode] };
}

/** The palette in use; `version` bumps on every change so cached layers (minimap roads, race rings) can redraw. */
export const livePalette: { mode: ColourBlindMode; current: GameplayPalette; version: number } = {
  mode: 'off',
  current: NORMAL,
  version: 0,
};

/**
 * Switches the gameplay colours. MAP_STYLE is updated in place because every map and minimap draw already reads
 * it; the heat bar reads CSS variables.
 */
export function applyPalette(mode: ColourBlindMode): void {
  if (mode === livePalette.mode) return;
  const p = paletteFor(mode);
  livePalette.mode = mode;
  livePalette.current = p;
  livePalette.version++;
  MAP_STYLE.objective = p.objective;
  MAP_STYLE.job = p.job;
  MAP_STYLE.waypoint = p.waypoint;
  MAP_STYLE.enemy = p.enemy;
  MAP_STYLE.route.objective = p.route;
  MAP_STYLE.roads.forEach((r, i) => (r.color = p.roads[i] ?? r.color));
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  p.heat.forEach((c, i) => root.setProperty(`--heat-${i + 1}`, c));
}

export const UI_SCALE_MIN = 0.9;
export const UI_SCALE_MAX = 1.5;

/** Text size (UI scale) held to 90–150 % in 5 % steps; anything unreadable gives 100 %. */
export function clampUiScale(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.round(Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, v)) * 20) / 20;
}

/** Effects that flash (sparks, muzzle flashes) read this; set from the "Reduce flashing" setting. */
export const fxPrefs = { reduceFlashing: false };

/** Share of their normal count / size flashing effects keep under "Reduce flashing". */
export const REDUCED_FLASH_SHARE = 0.35;

/** Seconds without look input, while walking, before the on-foot camera eases back behind the player. */
export const AUTO_CENTRE_DELAY_S = 1.5;
const AUTO_CENTRE_RATE = 2.5;

/** On-foot camera auto-centre: camera yaw eased toward `behind` once look input has been idle long enough. */
export function autoCentreYaw(yaw: number, behind: number, idleS: number, dt: number): number {
  if (idleS < AUTO_CENTRE_DELAY_S) return yaw;
  const d = Math.atan2(Math.sin(behind - yaw), Math.cos(behind - yaw));
  return yaw + d * Math.min(1, dt * AUTO_CENTRE_RATE);
}
