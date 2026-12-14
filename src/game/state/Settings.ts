import { z } from 'zod';
import { sanitizeOverrides } from '../../engine/input/bindings';
import { COLOUR_BLIND_MODES, clampUiScale } from '../a11y';

/** Player settings (per browser; GDD "settings persist"). Language is stored by i18n itself. */
export const SettingsSchema = z.object({
  /** 'auto' lets dynamic resolution and the tier governor decide. */
  quality: z.enum(['auto', 'high', 'medium', 'low']),
  /** On-foot camera: over the shoulder or through the eyes. */
  view: z.enum(['third', 'first']),
  volume: z.number().min(0).max(1),
  muted: z.boolean(),
  /** Characters read their lines aloud (generated Sorani clips, else the browser's text-to-speech). */
  voices: z.boolean(),
  /** Loudness of the character voices, on top of the master volume. */
  voiceVolume: z.number().min(0).max(1),
  /** Render resolution: 'auto' = dynamic resolution; a percentage holds that fraction of the tier's pixel ratio. */
  resolution: z.enum(['auto', '100', '85', '70']),
  /** 'auto' = the tier decides (High/Medium cast shadows); 'off' saves GPU time on any tier. */
  shadows: z.enum(['auto', 'off']),
  /** Share of the tier's crowd and traffic. */
  crowd: z.enum(['low', 'medium', 'full']),
  /** Scales the tier's streaming radii and view distance. */
  drawDistance: z.enum(['near', 'normal', 'far']),
  /** Shows the debug section of the settings (the performance overlay toggle). */
  debug: z.boolean(),
  /** FPS / frame time / renderer / draw-call panel (debug). */
  showStats: z.boolean(),
  /** Mouse look sensitivity multiplier. */
  sensitivity: z.number().min(0.3).max(3),
  /** Day/night cycle speed (ADR-034): real minutes per in-game day come from `TIME_OF_DAY.dayMinutes`. */
  daySpeed: z.enum(['slow', 'normal', 'fast']),
  /** Holds the clock at `frozenHour` (0–24). */
  timeFrozen: z.boolean(),
  frozenHour: z.number().min(0).max(24),
  /** Off = free roam: no chapter auto-starts, givers offer nothing, no story markers; just the city. */
  storyMissions: z.boolean(),
  /** Phones only: 'sharp' = full graphics (sharper, steady 30 FPS, more battery); 'ask' until the player chooses. */
  phoneGraphics: z.enum(['ask', 'sharp', 'saver']),
  /** Frame-rate cap: 'auto' = 30 FPS on phones (heat, battery), uncapped elsewhere. */
  fpsLimit: z.enum(['auto', '30', '60']),
  /** Comfort (G19). Look up when the mouse / stick / drag goes down (flight-stick style). */
  invertLook: z.boolean(),
  /** Keyboard sprint (Shift): held, or one press on / one press off (off again when the player stops). */
  sprintMode: z.enum(['hold', 'toggle']),
  /** Mouse / pad aim (lane C reads it; the touch Aim button is always a toggle). */
  aimMode: z.enum(['hold', 'toggle']),
  /** Crouch (C, the touch button): a toggle today; 'hold' keeps the player down only while it is held. */
  crouchMode: z.enum(['hold', 'toggle']),
  /** Effects (guns, car, impacts, footsteps) and city ambience, each on top of the master volume. */
  sfxVolume: z.number().min(0).max(1),
  ambienceVolume: z.number().min(0).max(1),
  /** Short buzzes on phones that can (Android): a hit taken, a crash, a pickup. */
  haptics: z.boolean(),
  /** Touch: the move stick on the right, the buttons on the left (CULTURE §10.5: RTL never swaps them by itself). */
  leftHanded: z.boolean(),
  /** Camera shake on crashes (the OS reduced-motion preference softens it further). */
  cameraShake: z.boolean(),
  /** First-play tips (walk, greet, map …); off hides every remaining tip at once. */
  showTips: z.boolean(),
  /** Bigger dialogue and objective text. */
  largeText: z.boolean(),
  /** People who are hit go down and get up again instead of staying down (G's decision on the default). */
  reducedViolence: z.boolean(),
  /** Aim help on touch and pad (G16, lane C). */
  aimAssist: z.enum(['off', 'low', 'normal']),
  /** Touch: the gun fires by itself while a hostile rests under the reticle (G16, lane C). */
  autoFire: z.boolean(),
  /** Accessibility. Text size: the whole UI and HUD scale (0.9–1.5), held in range rather than reset. */
  uiScale: z.number().transform(clampUiScale),
  /** Stronger text shadows and darker backplates behind the HUD. */
  highContrast: z.boolean(),
  /** Colour-blind safe preset for the gameplay colours (`a11y.ts` palette table). */
  colourBlind: z.enum(COLOUR_BLIND_MODES),
  /** Speech-bubble captions for barks (story dialogue always shows its text) and their size with the dialogue. */
  subtitles: z.boolean(),
  subtitleSize: z.enum(['small', 'medium', 'large']),
  /** On foot: the camera eases back behind the player after a moment without looking around. */
  cameraAutoCentre: z.boolean(),
  /** Sparks, muzzle flashes and HUD pulses dimmed or stilled. */
  reduceFlashing: z.boolean(),
  /** Rebound keyboard keys: action → its new primary key code (`bindings.ts`); unknown actions are dropped. */
  keys: z.record(z.string(), z.string()).transform(sanitizeOverrides),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** Bumped when a saved key changes meaning; `migrateSettings` brings older saves forward. */
export const SETTINGS_VERSION = 4;

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto',
  view: 'third',
  volume: 0.9,
  muted: false,
  voices: true,
  voiceVolume: 1,
  resolution: 'auto',
  shadows: 'auto',
  crowd: 'full',
  drawDistance: 'normal',
  debug: false,
  showStats: false,
  sensitivity: 1,
  daySpeed: 'normal',
  timeFrozen: false,
  frozenHour: 12,
  storyMissions: true,
  phoneGraphics: 'ask',
  fpsLimit: 'auto',
  invertLook: false,
  sprintMode: 'hold',
  aimMode: 'hold',
  crouchMode: 'toggle',
  sfxVolume: 1,
  ambienceVolume: 1,
  haptics: true,
  leftHanded: false,
  cameraShake: true,
  showTips: true,
  largeText: false,
  // Today's behaviour (people stay down when shot); G decides whether reduced violence becomes the default.
  reducedViolence: false,
  aimAssist: 'normal',
  autoFire: true,
  uiScale: 1,
  highContrast: false,
  colourBlind: 'off',
  subtitles: true,
  subtitleSize: 'medium',
  cameraAutoCentre: false,
  reduceFlashing: false,
  keys: {},
};

const KEY = 'shar.settings';

/**
 * v3 → v4: subtitle size arrived; a player who had large text on keeps large dialogue via the new size.
 * v2 → v3: key rebinding arrived; older saves start from the default layout.
 * v1 → v2: the performance overlay moved behind the debug setting, so a player who had it on keeps seeing it (and
 * the toggle) instead of losing it silently.
 */
export function migrateSettings(saved: Record<string, unknown>): Record<string, unknown> {
  const v = typeof saved.v === 'number' ? saved.v : 1;
  if (v >= SETTINGS_VERSION) return saved;
  const out = { ...saved };
  if (v < 2 && out.showStats === true) out.debug = true;
  if (v < 3) out.keys = {};
  if (v < 4 && out.largeText === true) out.subtitleSize = 'large';
  out.v = SETTINGS_VERSION;
  return out;
}

/**
 * Settings read back from storage (untrusted): each key is checked on its own, so an old save gains the new keys at
 * their defaults and one bad value falls back alone; anything that is not an object gives the defaults.
 */
export function parseSettings(data: unknown): Settings {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return DEFAULT_SETTINGS;
  const saved = migrateSettings(data as Record<string, unknown>);
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [key, schema] of Object.entries(SettingsSchema.shape)) {
    const r = schema.safeParse(saved[key]);
    if (r.success) out[key] = r.data;
  }
  return SettingsSchema.parse(out);
}

/** Saved settings merged over the defaults; anything invalid falls back to its default. */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch (err) {
    console.warn('settings unreadable, using defaults', err);
    return DEFAULT_SETTINGS;
  }
}

/** Returns the storage error when the browser refused the write (full / private mode): settings then last this session only. */
export function saveSettings(s: Settings): unknown {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, v: SETTINGS_VERSION }));
    return null;
  } catch (err) {
    return err;
  }
}
