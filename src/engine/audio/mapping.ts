/** Pure parameter mappings for the procedural audio system. No Web Audio types, fully unit-testable. */

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return Number.isFinite(v) ? clamp(v, 0, 1) : 0;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Engine firing frequency in Hz: a four-stroke fires `cylinders / 2` times per crankshaft revolution. */
export function firingFrequency(rpm: number, cylinders: number): number {
  return (Math.max(0, rpm) / 60) * (cylinders / 2);
}

export const IDLE_CUTOFF_HZ = 300;
export const FULL_CUTOFF_HZ = 2500;

/** Engine lowpass cutoff in Hz; interpolated exponentially so equal throttle steps sound equally bright. */
export function throttleCutoff(throttle: number): number {
  return IDLE_CUTOFF_HZ * Math.pow(FULL_CUTOFF_HZ / IDLE_CUTOFF_HZ, clamp01(throttle));
}

export const PUTTER_FULL_RPM = 1500;
export const PUTTER_GONE_RPM = 3000;

/** Depth 0..1 of the low-rpm amplitude "putter": full at idle, fading to nothing by about 3000 rpm. */
export function putterDepth(rpm: number): number {
  return 1 - smoothstep(PUTTER_FULL_RPM, PUTTER_GONE_RPM, rpm);
}

/** Gain 0..1 of the intake/exhaust roughness noise layer. */
export function roughnessGain(throttle: number, load: number): number {
  return 0.02 + 0.22 * clamp01(throttle) * clamp01(load);
}

export const SKID_SLIP_THRESHOLD = 0.2;
export const SKID_MAX_GAIN = 0.55;

/** A patrol car's siren is silent beyond this distance (m). */
export const SIREN_RANGE = 250;
export const SIREN_MAX_GAIN = 0.22;

/** Siren gain for the nearest patrol car with its siren on, `distance` m away (Infinity when none). */
export function sirenGain(distance: number): number {
  if (!Number.isFinite(distance) || distance >= SIREN_RANGE) return 0;
  const near = 1 - Math.max(0, distance) / SIREN_RANGE;
  return SIREN_MAX_GAIN * near * near;
}

/** Tyre squeal gain for a slip ratio 0..1: silent below a threshold, smooth ramp to a ceiling. */
export function skidGain(slip: number): number {
  return SKID_MAX_GAIN * smoothstep(SKID_SLIP_THRESHOLD, 0.9, slip);
}

/** One-shot crash gain for a strength 0..1; zero strength is silent, light hits are still audible. */
export function impactGain(strength: number): number {
  const s = clamp01(strength);
  return s <= 0 ? 0 : 0.15 + 0.75 * Math.pow(s, 0.6);
}

/** Road/tyre roll noise gain for a normalised speed 0..1. */
export function rumbleGain(speed: number): number {
  return 0.35 * Math.pow(clamp01(speed), 1.2);
}

export const MIN_TRAFFIC_LEVEL = 0.02;

/**
 * Seconds until the next distant horn. `rnd` is a uniform sample in [0, 1).
 * At full traffic the interval spans 2-9 s; lighter traffic stretches it. Returns Infinity when traffic is off.
 */
export function hornInterval(trafficLevel: number, rnd: number): number {
  const level = clamp01(trafficLevel);
  if (level <= MIN_TRAFFIC_LEVEL) return Infinity;
  return (2 + 7 * clamp01(rnd)) * (1.6 - 0.6 * level);
}

/** Seconds until the next bird chirp sequence (1.5-7 s at full level). Infinity when birds are off. */
export function chirpInterval(birdLevel: number, rnd: number): number {
  const level = clamp01(birdLevel);
  if (level <= MIN_TRAFFIC_LEVEL) return Infinity;
  return (1.5 + 5.5 * clamp01(rnd)) * (2 - level);
}

export const SPEED_OF_SOUND = 343;
export const GUN_NEAR_CUTOFF_HZ = 12000;
export const GUN_FAR_CUTOFF_HZ = 1500;
export const GUN_FAR_CUTOFF_DISTANCE = 150;
export const GUN_AUDIBLE_RANGE = 400;
export const MAX_SOUND_DELAY = 0.3;

/** Lowpass cutoff in Hz for a gunshot heard from `distance` metres: 12 kHz at 0 m falling exponentially to 1.5 kHz at 150 m. */
export function gunDistanceCutoff(distance: number): number {
  const t = Number.isNaN(distance) ? 0 : clamp(distance / GUN_FAR_CUTOFF_DISTANCE, 0, 1);
  return GUN_NEAR_CUTOFF_HZ * Math.pow(GUN_FAR_CUTOFF_HZ / GUN_NEAR_CUTOFF_HZ, t);
}

/** Gunshot loudness factor 0..1 for a distance in metres: 1 / (1 + d / 12), silent beyond 400 m. */
export function gunDistanceGain(distance: number): number {
  const d = Math.max(0, distance);
  if (!Number.isFinite(d) || d > GUN_AUDIBLE_RANGE) return 0;
  return 1 / (1 + d / 12);
}

/** Seconds a sound takes to travel `distance` metres, capped at 0.3 s so far shots stay in sync with the action. */
export function soundDelay(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return Math.min(MAX_SOUND_DELAY, distance / SPEED_OF_SOUND);
}

/** Ground a footstep lands on (G22); each has its own patch in `Sfx`. */
export type StepSurface = 'pavement' | 'asphalt' | 'grass' | 'earth' | 'stone' | 'indoor';
/** How hard the foot lands: creeping / crouched, walking, running. */
export type StepWeight = 'soft' | 'walk' | 'run';

export const STEP_MIN_SPEED = 0.4;
export const STEP_SHORTEST = 0.27;
export const STEP_LONGEST = 0.6;

/**
 * Seconds between footsteps at a horizontal speed (m/s): about 0.53 s walking (1.8), 0.41 running (4.2), 0.28
 * sprinting (6.8), close to the gait the animation shows. Never shorter or longer than the bounds; Infinity standing.
 */
export function footstepInterval(speed: number): number {
  if (!Number.isFinite(speed) || speed < STEP_MIN_SPEED) return Infinity;
  return clamp(0.62 - 0.05 * speed, STEP_SHORTEST, STEP_LONGEST);
}

/** Landing weight for a speed: slow (crouched, creeping) is soft, sprint and run are heavy. */
export function footstepWeight(speed: number): StepWeight {
  return speed < 1.4 ? 'soft' : speed < 3.5 ? 'walk' : 'run';
}

/** Per-surface step patch: noise band (Hz, Q), decay (s), level, and the low heel thump (Hz, 0 = none). */
export interface StepPatch {
  readonly filter: 'bandpass' | 'highpass' | 'lowpass';
  readonly freq: number;
  readonly q: number;
  readonly decay: number;
  readonly level: number;
  readonly thumpHz: number;
}

export const STEP_PATCHES: Readonly<Record<StepSurface, StepPatch>> = {
  pavement: { filter: 'bandpass', freq: 1800, q: 1.4, decay: 0.05, level: 0.12, thumpHz: 95 },
  asphalt: { filter: 'highpass', freq: 2600, q: 0.7, decay: 0.07, level: 0.08, thumpHz: 80 },
  grass: { filter: 'lowpass', freq: 900, q: 0.6, decay: 0.12, level: 0.1, thumpHz: 0 },
  earth: { filter: 'bandpass', freq: 700, q: 0.8, decay: 0.09, level: 0.11, thumpHz: 70 },
  stone: { filter: 'bandpass', freq: 2400, q: 2.5, decay: 0.035, level: 0.14, thumpHz: 130 },
  indoor: { filter: 'bandpass', freq: 1100, q: 2.2, decay: 0.04, level: 0.14, thumpHz: 120 },
};

export const STEP_WEIGHT_GAIN: Readonly<Record<StepWeight, number>> = { soft: 0.35, walk: 0.7, run: 1 };

/** Recorded footstep sets (Kenney Impact Sounds, CC0): `/audio/steps/<set>_<0..count-1>.mp3`. */
export const STEP_SAMPLE_SETS = ['concrete', 'grass', 'wood', 'snow'] as const;
export type StepSampleSet = (typeof STEP_SAMPLE_SETS)[number];
export const STEP_SAMPLES_PER_SET = 5;

/** Which recording each surface plays, its playback rate (pitch) and level: earth is the crunchy snow set, lower. */
export const STEP_SAMPLES: Readonly<Record<StepSurface, { set: StepSampleSet; rate: number; level: number }>> = {
  pavement: { set: 'concrete', rate: 1, level: 0.55 },
  asphalt: { set: 'concrete', rate: 0.9, level: 0.5 },
  stone: { set: 'concrete', rate: 1.1, level: 0.6 },
  grass: { set: 'grass', rate: 1, level: 0.5 },
  earth: { set: 'snow', rate: 0.82, level: 0.45 },
  indoor: { set: 'wood', rate: 1, level: 0.5 },
};
