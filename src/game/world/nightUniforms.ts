import { Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { LIGHTING, SUN_DIRECTION } from '../../content/lighting';

/**
 * Shared time-of-day uniforms (ADR-034). Every material that reacts to the clock reads these nodes, so one write per
 * frame (TimeOfDayRig) updates the whole city with no shader recompiles. The CPU values are readable by gameplay
 * code too: `NIGHT.factor.value` is the night factor (0 day, 1 full night) and `nightLightsOn()` says whether lamps,
 * headlights and lit windows are on.
 */
export const NIGHT = {
  /** 0 by day, 1 at full night. */
  factor: uniform(0),
  /** 1 once lamps and headlights are on (dusk), else 0. */
  lightsOn: uniform(0),
  /** Share of windows with the light on. */
  windowShare: uniform(0.035),
  /** Extra emissive on lit windows (0 by day). */
  windowGlow: uniform(0),
  /** Far-away lit window glow for the coarse facade layer (0 by day). */
  farWindowGlow: uniform(0),
  /** Share of shops open (multiplies each style's open share). */
  shopShare: uniform(1),
  /** Extra emissive on open shopfronts and backlit signs (0 by day). */
  shopGlow: uniform(0),
  signGlow: uniform(0),
  /** Clock hour (0–24): world signs light only while their shop is open. */
  hour: uniform(12),
  /** Lamp head emissive strength (0 by day). */
  lampGlow: uniform(0),
  /** Street lamps switched on, eased 0..1 (pools, halos and point lights scale with it). */
  lamps: uniform(0),
  /** Brightness of reflected sky in glass relative to the daytime sky, per channel. */
  skyTint: uniform(new Vector3(1, 1, 1)),
};

/** Sky uniforms: the gradient, sun and moon, stars and the cloud colours. */
export const SKY = {
  zenith: uniform(new Vector3(...LIGHTING.sky.zenith)),
  horizon: uniform(new Vector3(...LIGHTING.sky.horizon)),
  haze: uniform(new Vector3(...LIGHTING.sky.horizon)),
  glow: uniform(new Vector3(...LIGHTING.sky.glowColor)),
  sunDir: uniform(new Vector3(...SUN_DIRECTION)),
  moonDir: uniform(new Vector3(0, -1, 0)),
  /** Moon disc visibility, 0..1. */
  moon: uniform(0),
  /** Star visibility, 0..1. */
  stars: uniform(0),
  /** Sun disc visibility: 0 once the sun is below the horizon. */
  sunDisc: uniform(1),
  cloudLit: uniform(new Vector3(...LIGHTING.clouds.sunlitColor)),
  cloudShadow: uniform(new Vector3(...LIGHTING.clouds.shadowColor)),
};

/** True while street lamps, headlights and lit windows should be on. */
export function nightLightsOn(): boolean {
  return NIGHT.lightsOn.value > 0.5;
}

/** The current night factor (0 day, 1 full night). */
export function nightFactor(): number {
  return NIGHT.factor.value;
}
