import { z } from 'zod';

/**
 * Spoken Sorani dialogue: the offline text-to-speech model and the per-character voice treatment applied to its single
 * neutral voice (pitch, speed, vocal-tract length, loudness). The browser never runs a model; it plays clips that
 * `npm run voice` generated from these settings (ADR-033, docs/sweep/voice.md).
 */

export const VoiceModelSchema = z.object({
  /** Hugging Face model id; the generator refuses any model whose language is not `lang`. */
  id: z.string().min(1),
  lang: z.literal('ckb'),
  license: z.string().min(1),
});

export const VOICE_MODEL = VoiceModelSchema.parse({
  id: 'facebook/mms-tts-ckb',
  lang: 'ckb',
  license: 'CC-BY-NC-4.0',
});

export const VoiceSchema = z.object({
  /** Pitch shift in semitones (negative = lower). */
  semitones: z.number().min(-12).max(12),
  /** Speaking speed multiplier (below 1 = slower). */
  tempo: z.number().min(0.7).max(1.4),
  /** Spectral-envelope warp (below 1 = bigger body / deeper timbre, above 1 = smaller). */
  formant: z.number().min(0.8).max(1.25),
  /** Final loudness trim in dB. */
  gainDb: z.number().min(-6).max(6),
});
export type VoiceSettings = z.infer<typeof VoiceSchema>;

export const VOICES: Readonly<Record<string, VoiceSettings>> = z.record(z.string(), VoiceSchema).parse({
  // Mam Rahim, the old tea-house owner: lower, slower, a heavier timbre.
  mam_rahim: { semitones: -3, tempo: 0.9, formant: 0.95, gainDb: 0 },
  // Kak Azad: the model's own neutral male voice.
  kak_azad: { semitones: 0, tempo: 1, formant: 1, gainDb: 0 },
  // Hama the taxi driver: a touch higher and quicker, always in a hurry.
  hama_taxi: { semitones: 1, tempo: 1.08, formant: 1, gainDb: 0 },
  // Nasreen: a clear, young woman's voice.
  nasreen: { semitones: 7, tempo: 1.02, formant: 1.15, gainDb: 0 },
  // Shilan: a woman's voice, a little brisker and lower than Nasreen's.
  shilan: { semitones: 6, tempo: 1.05, formant: 1.12, gainDb: 0 },
  // Pura Gulzar: a warm older woman, slower and softer.
  pura_gulzar: { semitones: 5, tempo: 0.95, formant: 1.1, gainDb: 0 },
  // Tofan, the crew boss: deep and hard, with a slightly narrower timbre and a little more presence.
  tofan: { semitones: -4, tempo: 0.97, formant: 0.92, gainDb: 1 },
  // The player: the neutral male voice, or a woman's voice, picked by the outfit prefix (m_ / f_).
  player_m: { semitones: 0, tempo: 1, formant: 1, gainDb: 0 },
  player_f: { semitones: 6, tempo: 1, formant: 1.12, gainDb: 0 },
});

/** Voice id of a dialogue speaker, or null when the speaker has no voice. `playerOutfit` is the player's outfit id. */
export function voiceIdFor(speaker: string, playerOutfit: string | null): string | null {
  if (speaker === 'player') return playerOutfit?.startsWith('f_') ? 'player_f' : 'player_m';
  return Object.hasOwn(VOICES, speaker) && speaker !== 'player_m' && speaker !== 'player_f' ? speaker : null;
}

export const VoicePlaybackSchema = z.object({
  /** Ambience level (0..1) while a clip plays. */
  duckAmbience: z.number().min(0).max(1),
  /** Seconds to fade the ambience down and back up. */
  duckSeconds: z.number().positive(),
  /** Decoded clips kept in memory. */
  maxCachedClips: z.number().int().min(1),
  /** Other clips of the same mission fetched ahead of time. */
  prefetch: z.number().int().min(0),
  /** Seconds before a failed manifest load may be retried. */
  manifestRetrySeconds: z.number().positive(),
  /** Milliseconds before a manifest or clip fetch gives up and the line falls back to the browser voice. */
  fetchTimeoutMs: z.number().int().positive(),
  manifestUrl: z.string(),
  clipBase: z.string(),
});
export type VoicePlayback = z.infer<typeof VoicePlaybackSchema>;

export const VOICE_PLAYBACK = VoicePlaybackSchema.parse({
  duckAmbience: 0.35,
  duckSeconds: 0.25,
  // Decoded float32 audio at 48 kHz is about 0.2 MB per second, so 12 clips of a few seconds stay near 10 MB.
  maxCachedClips: 12,
  prefetch: 6,
  manifestRetrySeconds: 30,
  fetchTimeoutMs: 4000,
  manifestUrl: '/voice/ckb/manifest.json',
  clipBase: '/voice/ckb/',
});
