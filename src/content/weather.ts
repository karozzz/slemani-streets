import { z } from 'zod';

/**
 * Weather (rain spells over Slemani): mostly clear, now and then a spell of rain that greys the sky, dims the sun,
 * wets the streets and lingers as wet asphalt after it stops. Seconds are real time.
 */
const Rgb = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);

export const WeatherSchema = z.object({
  /** Chance that the next spell is rain (else clear). */
  rainChance: z.number().min(0).max(1),
  /** Length of one spell (clear or rain), drawn uniformly (s). */
  spellSeconds: z.tuple([z.number().positive(), z.number().positive()]),
  /** Time for the rain to build up / die down (s). */
  rainFade: z.number().positive(),
  /** Streets wet up this fast while it rains and dry this slowly after (s for 0 → 1 / 1 → 0). */
  wetUp: z.number().positive(),
  dryOut: z.number().positive(),
  overcast: z.object({
    /** Sky colour the zenith / horizon / haze move to (scaled by how bright the sky was). */
    sky: Rgb,
    /** Share of the sun taken away at full rain. */
    sunDim: z.number().min(0).max(1),
    /** Share of the hemisphere light kept. */
    hemiKeep: z.number().min(0).max(1.5),
    /** Saturation multiplier at full rain. */
    saturation: z.number().min(0).max(1),
    /** Extra fog density (×) at full rain. */
    fog: z.number().min(0).max(4),
  }),
  wet: z.object({
    /** Albedo multiplier of fully wet asphalt / paving / walls. */
    darkenGround: z.number().min(0).max(1),
    darkenWalls: z.number().min(0).max(1),
    /** Roughness of wet ground and of standing water. */
    roughness: z.number().min(0).max(1),
    puddleRoughness: z.number().min(0).max(1),
    /** Puddles: noise threshold (higher = fewer) and size of the noise cells (m). */
    puddleThreshold: z.number().min(0).max(1),
    puddleScale: z.number().positive(),
    /** Strength of the sky reflected in puddles. */
    reflection: z.number().min(0).max(1),
  }),
  drops: z.object({
    count: z.number().int().positive(),
    /** Half-size of the box of rain around the camera (m) and its height. */
    radius: z.number().positive(),
    height: z.number().positive(),
    speed: z.number().positive(),
    length: z.number().positive(),
    opacity: z.number().min(0).max(1),
  }),
});
export type WeatherConfig = z.infer<typeof WeatherSchema>;

export const WEATHER: WeatherConfig = WeatherSchema.parse({
  rainChance: 0.3,
  spellSeconds: [240, 600],
  rainFade: 40,
  wetUp: 60,
  dryOut: 300,
  overcast: { sky: [0.42, 0.45, 0.5], sunDim: 0.75, hemiKeep: 0.85, saturation: 0.75, fog: 1.6 },
  wet: {
    darkenGround: 0.55,
    darkenWalls: 0.8,
    roughness: 0.3,
    puddleRoughness: 0.04,
    puddleThreshold: 0.62,
    puddleScale: 4,
    reflection: 0.75,
  },
  drops: { count: 3500, radius: 22, height: 16, speed: 11, length: 0.55, opacity: 0.35 },
});
