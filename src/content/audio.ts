import { z } from 'zod';

const unit = z.number().min(0).max(1);
const positive = z.number().positive();

/** One ambience bed: level 0..1 per procedural layer. */
const BedSchema = z.object({ traffic: unit, crowd: unit, birds: unit, wind: unit, insects: unit });

/**
 * Ambience and mix tunables (all procedural Web Audio, no samples). The bed is picked by the area around the
 * listener and scaled by the hour. No recitation and no call to prayer anywhere (docs/CULTURE.md): mosque and
 * shrine zones get the `sacred` bed, near silence with a little wind and birds.
 */
export const AudioTuningSchema = z.object({
  beds: z.object({
    road: BedSchema,
    alley: BedSchema,
    park: BedSchema,
    bazaar: BedSchema,
    sacred: BedSchema,
  }),
  area: z.object({
    /** A lane edge within this many metres with at least `busyLanes` lanes makes the spot a busy road. */
    roadReach: positive,
    busyLanes: z.number().int().min(1),
    /** Seconds between area probes (the nearest-road lookup walks every loaded lane edge). */
    probeSeconds: positive,
  }),
  /** Layer multipliers deep at night (01:00–04:00); day is 1, dawn and dusk blend. */
  night: BedSchema,
  /** Hours (0–24) the day fades out at dusk and back in at dawn, each over `twilightHours`. */
  dusk: z.number().min(12).max(24),
  dawn: z.number().min(0).max(12),
  twilightHours: positive,
  /** Bed horns only sound above this traffic level, so quiet beds (sacred, park) never honk. */
  hornMinTraffic: unit,
  /** Under a menu or the phone the ambience stays at this share of its volume; other game buses go silent. */
  pausedAmbience: unit,
  occlusion: z.object({
    /** Gain kept when a building stands between source and listener. */
    gain: unit,
    /** Extra path (m) the muffled sound is treated as travelling around the building (darker lowpass, later). */
    extraDistance: z.number().nonnegative(),
    /** Sources farther than this are not ray-tested (already dark and quiet). */
    maxDistance: positive,
  }),
  /** Soft water bed near fountain jets: full `level` at the jet, fading out (squared) by `reach` metres. */
  fountain: z.object({ level: unit, reach: positive }),
  /** Final limiter: threshold (dBFS) just under full scale so stacked sounds never clip. */
  limiterThreshold: z.number().max(0),
});

export type AudioTuning = z.infer<typeof AudioTuningSchema>;
export type AmbienceBed = z.infer<typeof BedSchema>;
export type AudioArea = keyof AudioTuning['beds'];

export const AUDIO_TUNING: AudioTuning = AudioTuningSchema.parse({
  beds: {
    road: { traffic: 0.85, crowd: 0.25, birds: 0.05, wind: 0.1, insects: 0 },
    alley: { traffic: 0.3, crowd: 0.2, birds: 0.2, wind: 0.15, insects: 0.4 },
    park: { traffic: 0.2, crowd: 0.15, birds: 0.6, wind: 0.2, insects: 1 },
    bazaar: { traffic: 0.35, crowd: 0.85, birds: 0.05, wind: 0.05, insects: 0 },
    sacred: { traffic: 0.12, crowd: 0, birds: 0.3, wind: 0.2, insects: 0.5 },
  },
  area: { roadReach: 25, busyLanes: 2, probeSeconds: 0.5 },
  night: { traffic: 0.45, crowd: 0.25, birds: 0, wind: 1, insects: 1 },
  dusk: 19,
  dawn: 5.5,
  twilightHours: 1.5,
  hornMinTraffic: 0.25,
  pausedAmbience: 0.3,
  occlusion: { gain: 0.5, extraDistance: 60, maxDistance: 150 },
  fountain: { level: 0.7, reach: 45 },
  limiterThreshold: -1,
});
