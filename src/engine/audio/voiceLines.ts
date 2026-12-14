import { z } from 'zod';

/** Bumped when the audio processing chain changes, so every clip is regenerated. */
export const PIPELINE_VERSION = 1;

/** Per-character treatment of the model's voice (mirrors `VoiceSettings` in content/voices.ts). */
export interface VoiceParams {
  semitones: number;
  tempo: number;
  formant: number;
  gainDb: number;
}

/** A placeholder plus any suffix letters glued to it ("{{name}}ی" is a possessive that makes no sense without it). */
const PLACEHOLDER = /\{\{[^}]*\}\}[\p{L}\p{M}]*/gu;

/** A placeholder with letters glued to it ("{{name}}ی"): removing the name would change the meaning. */
const GLUED_PLACEHOLDER = /\{\{[^}]*\}\}[\p{L}\p{M}]/u;

/** True when the template cannot be voiced by removing its placeholders. */
export function hasGluedPlaceholder(template: string): boolean {
  return GLUED_PLACEHOLDER.test(template);
}

/** Prefix of the voice-only override translation of a line ("voice.<lineKey>"), written by the language owner. */
export const VOICE_OVERRIDE_PREFIX = 'voice.';

/**
 * The template that is voiced for a line: its voice-only override when the locale has one, else the line's own
 * template (undefined when the line has no text at all).
 */
export function voiceTemplate(key: string, getText: (key: string) => string | undefined): string | undefined {
  return getText(VOICE_OVERRIDE_PREFIX + key) ?? getText(key);
}

/**
 * The text that is actually voiced: the translation with `{{...}}` placeholders (the player's name) removed (with any suffix attached to them) and the
 * punctuation and whitespace they leave behind cleaned up.
 */
export function spokenText(template: string): string {
  const removed = template.replace(PLACEHOLDER, '');
  const tidied = removed === template ? template : removed.replace(/[،,]\s+[—–-]/g, '');
  return tidied
    .replace(/\s+/g, ' ')
    .replace(/\s+([،,؛;:.!?؟…])/g, '$1')
    .replace(/([،,؛;:])(?:\s*[،,؛;:])+/g, '$1')
    .replace(/([،,؛;:])\s*([.!?؟…])/g, '$2')
    .replace(/^[\s،,؛;:!?؟.\-–—]+/, '')
    .replace(/[\s،,؛;:\-–—]+$/, '')
    .trim();
}

function fixed(value: number, digits: number): string {
  const s = value.toFixed(digits);
  return Number(s) === 0 ? (0).toFixed(digits) : s;
}

/** The exact string that is hashed (also built by tools/voice/generate.py). */
export function hashInput(model: string, text: string, voice: VoiceParams): string {
  const settings = [
    fixed(voice.semitones, 2),
    fixed(voice.tempo, 3),
    fixed(voice.formant, 3),
    fixed(voice.gainDb, 1),
  ].join('|');
  return `v${PIPELINE_VERSION}\n${model}\n${text}\n${settings}`;
}

/** First 16 hex characters of the SHA-256 of `hashInput`; any change to line, voice, model or pipeline changes it. */
export async function voiceHash(
  model: string,
  text: string,
  voice: VoiceParams,
  subtle: Pick<SubtleCrypto, 'digest'> = globalThis.crypto.subtle,
): Promise<string> {
  const bytes = new TextEncoder().encode(hashInput(model, text, voice));
  const digest = await subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 16);
}

export const ClipSchema = z.object({
  file: z.string().min(1),
  hash: z.string().regex(/^[0-9a-f]{16}$/),
  duration: z.number().nonnegative(),
});
export type Clip = z.infer<typeof ClipSchema>;

export const ManifestSchema = z.object({
  version: z.literal(PIPELINE_VERSION),
  model: z.string(),
  lang: z.string(),
  clips: z.record(z.string(), z.record(z.string(), ClipSchema)),
});
export type Manifest = z.infer<typeof ManifestSchema>;

/** The clip generated for a line and a voice, or null. */
export function lookupClip(manifest: Manifest, key: string, voiceId: string): Clip | null {
  const byVoice = manifest.clips[key];
  if (!byVoice || !Object.hasOwn(byVoice, voiceId)) return null;
  return byVoice[voiceId] ?? null;
}

/** Namespace shared by all lines of one mission ("mission.<id>."), used to prefetch a mission's clips together. */
export function missionPrefix(key: string): string | null {
  const m = /^(mission\.[^.]+\.)/.exec(key);
  return m ? (m[1] ?? null) : null;
}

export interface PlanEntry {
  key: string;
  voice: string;
  text: string;
  settings: VoiceParams;
  hash: string;
  file: string;
}

/** The slice of a mission the planner reads. */
export interface PlannedMission {
  steps: readonly { kind: string; speaker?: string; lines?: readonly string[] }[];
}

export interface PlanOptions {
  model: string;
  voices: Readonly<Record<string, VoiceParams>>;
  /** Voice ids the player speaks with (one entry per id for each 'player' line). */
  playerVoices: readonly string[];
  /** Translated template of a line key, or undefined when it is missing. */
  getText: (key: string) => string | undefined;
}

export interface Plan {
  entries: PlanEntry[];
  /** Line keys whose text is missing. */
  missing: string[];
  /** Speakers without a voice. */
  unvoiced: string[];
  /** Line keys with a name glued to letters and no `voice.<key>` override: left unvoiced (browser fallback). */
  needsOverride: string[];
}

/** Every line of every `talk` step, once per voice that speaks it. */
export async function planEntries(missions: readonly PlannedMission[], opts: PlanOptions): Promise<Plan> {
  const entries: PlanEntry[] = [];
  const missing: string[] = [];
  const unvoiced: string[] = [];
  const needsOverride: string[] = [];
  const seen = new Set<string>();
  for (const mission of missions) {
    for (const step of mission.steps) {
      if (step.kind !== 'talk' || !step.speaker || !step.lines) continue;
      const voiceIds = step.speaker === 'player' ? opts.playerVoices : [step.speaker];
      for (const key of step.lines) {
        const own = opts.getText(key);
        if (own === undefined) {
          if (!missing.includes(key)) missing.push(key);
          continue;
        }
        const template = voiceTemplate(key, opts.getText) ?? own;
        if (hasGluedPlaceholder(template)) {
          if (!needsOverride.includes(key)) needsOverride.push(key);
          continue;
        }
        const text = spokenText(template);
        for (const voice of voiceIds) {
          const settings = opts.voices[voice];
          if (!settings) {
            if (!unvoiced.includes(voice)) unvoiced.push(voice);
            continue;
          }
          const id = `${key}|${voice}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const hash = await voiceHash(opts.model, text, settings);
          entries.push({ key, voice, text, settings: { ...settings }, hash, file: `${hash}.ogg` });
        }
      }
    }
  }
  return { entries, missing, unvoiced, needsOverride };
}
