/**
 * Characters reading their lines aloud. Sorani lines play pre-generated clips (see docs/sweep/voice.md) through the
 * audio manager's voice bus while the ambience ducks; any line without a matching clip, or any failure, falls back to
 * the browser's text-to-speech. Few devices ship a Kurdish voice, so the fallback picks the closest available language
 * voice; when none fits, lines stay subtitles only.
 */
import type { AudioManager } from './AudioManager';
import { hasGluedPlaceholder, lookupClip, ManifestSchema, missionPrefix, spokenText, voiceHash } from './voiceLines';
import type { Clip, Manifest, VoiceParams } from './voiceLines';

const PLAYER_VOICE_PREFIX = 'player_';

/**
 * Voice languages to try for a UI language. Sorani only ever speaks with a real Sorani (`ckb`) voice: a Kurmanji,
 * Persian or Arabic voice reading Sorani text is unintelligible (owner, 2026-10-11), so without one the line stays
 * a subtitle (and the pre-generated clips of ADR-035 speak once they exist).
 */
export function voiceFallbacks(lang: string): string[] {
  const base = lang.toLowerCase().split('-')[0] ?? lang;
  if (base === 'ckb') return ['ckb'];
  if (base === 'ar') return ['ar'];
  return [base];
}

/** Picks the first voice whose language matches the fallback list (prefers local voices). */
export function pickVoice<V extends { lang: string; localService: boolean }>(
  voices: readonly V[],
  lang: string,
): V | null {
  for (const want of voiceFallbacks(lang)) {
    const matches = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === want);
    if (matches.length) return matches.find((v) => v.localService) ?? matches[0] ?? null;
  }
  return null;
}

/** Content-side settings for clip playback, handed over by the game layer (the engine never imports content). */
export interface SpeechConfig {
  model: string;
  voices: Readonly<Record<string, VoiceParams>>;
  playback: {
    duckAmbience: number;
    duckSeconds: number;
    maxCachedClips: number;
    prefetch: number;
    manifestRetrySeconds: number;
    fetchTimeoutMs: number;
    manifestUrl: string;
    clipBase: string;
  };
}

/** What `Speech` needs from the audio manager. */
export type SpeechAudio = Pick<AudioManager, 'context' | 'bus' | 'setDuck'>;

export interface SpeechLine {
  /** Translation key of the line (also the clip key). */
  key: string;
  /** The raw translation of the line in the current language (placeholders intact), hashed for the clip lookup. */
  template: string;
  /** The interpolated text for the browser fallback. */
  text: string;
  lang: string;
  /** Voice id (content/voices.ts) or null for the browser voice only. */
  voice: string | null;
  /** Browser fallback pitch 0.5-2. */
  pitch: number;
}

export interface UtteranceLike {
  voice: SpeechSynthesisVoice | null;
  lang: string;
  pitch: number;
  rate: number;
  /** 0-1, the effective voice volume (voice slider x master, 0 when muted). */
  volume: number;
}

export interface SynthLike {
  getVoices(): SpeechSynthesisVoice[];
  cancel(): void;
  speak(utterance: UtteranceLike): void;
  addEventListener(type: 'voiceschanged', listener: () => void): void;
}

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface SpeechDeps {
  synth?: SynthLike | null;
  fetch?: FetchLike;
  subtle?: Pick<SubtleCrypto, 'digest'>;
  createUtterance?: (text: string) => UtteranceLike;
  /** Milliseconds clock (manifest retry timing). */
  now?: () => number;
}

function defaultSynth(): SynthLike | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

export class Speech {
  private voices: SpeechSynthesisVoice[] = [];
  private readonly synth: SynthLike | null;
  private readonly fetchFn: FetchLike;
  private readonly subtle: Pick<SubtleCrypto, 'digest'> | null;
  private readonly makeUtterance: (text: string) => UtteranceLike;
  private audio: SpeechAudio | null = null;
  private config: SpeechConfig | null = null;
  private readonly now: () => number;
  private manifest: Promise<Manifest | null> | null = null;
  /** When the cached manifest load failed (null while it is loading or succeeded). */
  private manifestFailedAt: number | null = null;
  /** Browser-voice volume 0-1. */
  private volume = 1;
  /** The most recent player voice seen in `speak`: only that one's clips are prefetched. */
  private playerVoice: string | null = null;
  /** Decoded clips, least recently used first. */
  private readonly cache = new Map<string, AudioBuffer>();
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  /** Bumped by every `speak` and `stop`, so an async result that finished late never plays. */
  private generation = 0;
  private source: AudioBufferSourceNode | null = null;

  constructor(deps: SpeechDeps = {}) {
    this.synth = deps.synth === undefined ? defaultSynth() : deps.synth;
    this.fetchFn = deps.fetch ?? ((url, init) => fetch(url, init));
    this.now = deps.now ?? Date.now;
    this.subtle = deps.subtle ?? globalThis.crypto?.subtle ?? null;
    this.makeUtterance =
      deps.createUtterance ?? ((text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike);
    if (!this.synth) return;
    const load = (): void => {
      this.voices = this.synth?.getVoices() ?? [];
    };
    load();
    this.synth.addEventListener('voiceschanged', load);
  }

  get available(): boolean {
    return this.synth !== null;
  }

  /** Connects the voice-clip player to the audio graph. Without it every line uses the browser voice. */
  attach(manager: SpeechAudio, config: SpeechConfig): void {
    this.audio = manager;
    this.config = config;
  }

  /** Volume (0-1) of the browser fallback voice; clips are scaled by the audio manager's voice bus instead. */
  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  /** Speaks a line (cancelling any line in progress): a generated clip when one matches, else browser speech. */
  speak(line: SpeechLine): void {
    const gen = ++this.generation;
    if (line.voice?.startsWith(PLAYER_VOICE_PREFIX)) this.playerVoice = line.voice;
    this.halt();
    if (!line.text) return;
    if (!this.canPlayClips(line)) {
      this.synthSpeak(line);
      return;
    }
    this.playClip(line, gen).then(
      (played) => {
        if (!played && gen === this.generation) this.synthSpeak(line);
      },
      () => {
        if (gen === this.generation) this.synthSpeak(line);
      },
    );
  }

  stop(): void {
    this.generation++;
    this.halt();
  }

  private halt(): void {
    this.stopClip();
    this.synth?.cancel();
  }

  private stopClip(): void {
    const source = this.source;
    if (!source) return;
    this.source = null;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    source.disconnect();
    this.unduck();
  }

  private unduck(): void {
    if (this.audio && this.config) this.audio.setDuck(1, this.config.playback.duckSeconds);
  }

  private canPlayClips(line: SpeechLine): boolean {
    const base = line.lang.toLowerCase().split('-')[0];
    const ctx = this.audio?.context;
    return (
      base === 'ckb' &&
      line.voice !== null &&
      this.config !== null &&
      this.subtle !== null &&
      Object.hasOwn(this.config.voices, line.voice) &&
      !!ctx &&
      ctx.state === 'running' &&
      this.audio?.bus('voice') != null
    );
  }

  private synthSpeak(line: SpeechLine): void {
    const synth = this.synth;
    if (!synth) return;
    const voice = pickVoice(this.voices, line.lang);
    if (!voice) return;
    const u = this.makeUtterance(line.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.pitch = Math.max(0.5, Math.min(2, line.pitch));
    u.rate = 0.95;
    u.volume = this.volume;
    synth.speak(u);
  }

  /** Runs a fetch that is abandoned (and aborted) after the configured timeout. */
  private withTimeout<T>(config: SpeechConfig, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('voice fetch timed out'));
      }, config.playback.fetchTimeoutMs);
    });
    return Promise.race([run(controller.signal), timeout]).finally(() => clearTimeout(timer));
  }

  /** The manifest, loaded once and shared by concurrent callers; a failed load may be retried after a pause. */
  private loadManifest(config: SpeechConfig): Promise<Manifest | null> {
    const failedAt = this.manifestFailedAt;
    const retry = failedAt !== null && this.now() - failedAt >= config.playback.manifestRetrySeconds * 1000;
    if (this.manifest && !retry) return this.manifest;
    this.manifestFailedAt = null;
    const task = this.withTimeout(config, async (signal) => {
      const res = await this.fetchFn(config.playback.manifestUrl, { signal });
      if (!res.ok) return null;
      const parsed = ManifestSchema.safeParse(await res.json());
      return parsed.success ? parsed.data : null;
    })
      .catch(() => null)
      .then((manifest) => {
        if (manifest === null && this.manifest === task) this.manifestFailedAt = this.now();
        return manifest;
      });
    this.manifest = task;
    return task;
  }

  /** True when a clip started playing; false means "use the browser voice". */
  private async playClip(line: SpeechLine, gen: number): Promise<boolean> {
    const config = this.config;
    const audio = this.audio;
    const subtle = this.subtle;
    const voiceId = line.voice;
    if (!config || !audio || !subtle || voiceId === null) return false;
    const params = config.voices[voiceId];
    if (!params || hasGluedPlaceholder(line.template)) return false;
    const manifest = await this.loadManifest(config);
    if (!manifest || gen !== this.generation) return false;
    const clip = lookupClip(manifest, line.key, voiceId);
    if (!clip) return false;
    const hash = await voiceHash(config.model, spokenText(line.template), params, subtle);
    if (gen !== this.generation || hash !== clip.hash) return false;
    const buffer = await this.loadClip(clip, config);
    if (!buffer || gen !== this.generation) return false;
    const ctx = audio.context;
    const bus = audio.bus('voice');
    if (!ctx || ctx.state !== 'running' || !bus) return false;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(bus);
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      source.disconnect();
      this.unduck();
    };
    this.source = source;
    audio.setDuck(config.playback.duckAmbience, config.playback.duckSeconds);
    source.start();
    this.prefetch(manifest, line.key, clip.file, config);
    return true;
  }

  private loadClip(clip: Clip, config: SpeechConfig): Promise<AudioBuffer | null> {
    const cached = this.cache.get(clip.file);
    if (cached) {
      this.cache.delete(clip.file);
      this.cache.set(clip.file, cached);
      return Promise.resolve(cached);
    }
    const pending = this.loading.get(clip.file);
    if (pending) return pending;
    const task = (async (): Promise<AudioBuffer | null> => {
      try {
        const ctx = this.audio?.context;
        if (!ctx) return null;
        const bytes = await this.withTimeout(config, async (signal) => {
          const res = await this.fetchFn(config.playback.clipBase + clip.file, { signal });
          return res.ok ? res.arrayBuffer() : null;
        });
        if (!bytes) return null;
        const buffer = await ctx.decodeAudioData(bytes);
        this.cache.set(clip.file, buffer);
        while (this.cache.size > config.playback.maxCachedClips) {
          const oldest = this.cache.keys().next().value;
          if (oldest === undefined) break;
          this.cache.delete(oldest);
        }
        return buffer;
      } catch {
        return null;
      } finally {
        this.loading.delete(clip.file);
      }
    })();
    this.loading.set(clip.file, task);
    return task;
  }

  /** Fetches up to `prefetch` other clips of the same mission, the lines after the current one first. */
  private prefetch(manifest: Manifest, key: string, playing: string, config: SpeechConfig): void {
    const prefix = missionPrefix(key);
    if (!prefix || config.playback.prefetch <= 0) return;
    const keys = Object.keys(manifest.clips)
      .filter((k) => k.startsWith(prefix) && k !== key)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const after = keys.filter((k) => k.localeCompare(key, 'en', { numeric: true }) > 0);
    const before = keys.filter((k) => k.localeCompare(key, 'en', { numeric: true }) < 0);
    let budget = config.playback.prefetch;
    for (const k of [...after, ...before]) {
      for (const [voiceId, clip] of Object.entries(manifest.clips[k] ?? {})) {
        if (budget <= 0) return;
        if (voiceId.startsWith(PLAYER_VOICE_PREFIX) && voiceId !== this.playerVoice) continue;
        if (clip.file === playing || this.cache.has(clip.file) || this.loading.has(clip.file)) continue;
        budget--;
        void this.loadClip(clip, config);
      }
    }
  }
}

/** One shared instance (the browser has a single speech queue). */
export const speech = new Speech();
