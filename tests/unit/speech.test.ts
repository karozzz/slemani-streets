import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Speech } from '../../src/engine/audio/Speech';
import type {
  FetchLike,
  SpeechAudio,
  SpeechConfig,
  SpeechLine,
  SynthLike,
  UtteranceLike,
} from '../../src/engine/audio/Speech';
import { spokenText, voiceHash } from '../../src/engine/audio/voiceLines';

const SYNC_SUBTLE = {
  digest: (_algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> => {
    const bytes = ArrayBuffer.isView(data) ? data : new Uint8Array(data);
    const hash = createHash('sha256')
      .update(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
      .digest();
    return Promise.resolve(hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength) as ArrayBuffer);
  },
};

const TONE = readFileSync(new URL('../fixtures/voice/tone.ogg', import.meta.url));
const TONE_BYTES = TONE.buffer.slice(TONE.byteOffset, TONE.byteOffset + TONE.byteLength) as ArrayBuffer;

const MODEL = 'facebook/mms-tts-ckb';
const VOICE = { semitones: -3, tempo: 0.9, formant: 0.95, gainDb: 0 };
const CONFIG: SpeechConfig = {
  model: MODEL,
  voices: { mam_rahim: VOICE },
  playback: {
    duckAmbience: 0.35,
    duckSeconds: 0.25,
    maxCachedClips: 2,
    prefetch: 2,
    manifestRetrySeconds: 30,
    fetchTimeoutMs: 4000,
    manifestUrl: '/voice/ckb/manifest.json',
    clipBase: '/voice/ckb/',
  },
};
const TEMPLATE = '{{name}}، سڵاو';
const LINE: SpeechLine = {
  key: 'mission.m1.l1',
  template: TEMPLATE,
  text: 'Karwan، سڵاو',
  lang: 'ckb',
  voice: 'mam_rahim',
  pitch: 0.9,
};

interface FakeSource {
  buffer: unknown;
  connected: unknown;
  started: boolean;
  stopped: boolean;
  onended: (() => void) | null;
  connect(node: unknown): void;
  start(): void;
  stop(): void;
  disconnect(): void;
}

interface SetupOptions {
  manifest?: unknown;
  lang?: string;
  state?: string;
  hashOverride?: string;
  /** Called first for every fetch; returning a promise replaces the default response. */
  intercept?: (url: string) => ReturnType<FetchLike> | undefined;
  now?: () => number;
  /** Resolve digests in a microtask (needed under fake timers). */
  syncDigest?: boolean;
}

function setup(opts: SetupOptions = {}) {
  const sources: FakeSource[] = [];
  const decoded: ArrayBuffer[] = [];
  const voiceBus = { name: 'voice' };
  const ctx = {
    state: opts.state ?? 'running',
    createBufferSource: (): FakeSource => {
      const s: FakeSource = {
        buffer: null,
        connected: null,
        started: false,
        stopped: false,
        onended: null,
        connect(node) {
          s.connected = node;
        },
        start() {
          s.started = true;
        },
        stop() {
          s.stopped = true;
        },
        disconnect() {
          s.connected = null;
        },
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: (data: ArrayBuffer): Promise<{ id: number }> => {
      decoded.push(data);
      return Promise.resolve({ id: decoded.length });
    },
  };
  const duck = vi.fn();
  const audio = {
    context: ctx,
    bus: (n: string) => (n === 'voice' ? voiceBus : null),
    setDuck: duck,
  } as unknown as SpeechAudio;
  const fetched: string[] = [];
  const fetchFn: FetchLike = (url) => {
    fetched.push(url);
    const intercepted = opts.intercept?.(url);
    if (intercepted) return intercepted;
    if (url.endsWith('manifest.json')) {
      return opts.manifest === undefined
        ? Promise.resolve({
            ok: false,
            json: () => Promise.resolve(null),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
          })
        : Promise.resolve({
            ok: true,
            json: () => Promise.resolve(opts.manifest),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
          });
    }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(null),
      arrayBuffer: () => Promise.resolve(TONE_BYTES.slice(0)),
    });
  };
  const spoken: UtteranceLike[] = [];
  const synth: SynthLike = {
    getVoices: () => [{ lang: 'ckb-IQ', localService: true } as unknown as SpeechSynthesisVoice],
    cancel: vi.fn(),
    speak: (u) => spoken.push(u),
    addEventListener: () => undefined,
  };
  const speech = new Speech({
    synth,
    fetch: fetchFn,
    createUtterance: (text) => ({ text, voice: null, lang: '', pitch: 1, rate: 1, volume: 1 }) as UtteranceLike,
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.syncDigest ? { subtle: SYNC_SUBTLE } : {}),
  });
  speech.attach(audio, CONFIG);
  return { speech, sources, decoded, voiceBus, duck, fetched, spoken, synth, ctx };
}

async function goodManifest(extra: Record<string, unknown> = {}, hash?: string): Promise<unknown> {
  const h = hash ?? (await voiceHash(MODEL, spokenText(TEMPLATE), VOICE));
  return {
    version: 1,
    model: MODEL,
    lang: 'ckb',
    clips: { 'mission.m1.l1': { mam_rahim: { file: `${h}.ogg`, hash: h, duration: 0.4 } }, ...extra },
  };
}

/**
 * Lets promise chains and the (thread-pool) digest finish. The digest runs off the main thread, so a loaded machine
 * needs more than a few ticks: 25 × 10 ms (it was 5, and flaked while other suites ran in parallel).
 */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 25; i++) await new Promise((r) => setTimeout(r, 10));
};

describe('Speech clips', () => {
  it('plays a matching clip on the voice bus and ducks the ambience', async () => {
    const t = setup({ manifest: await goodManifest() });
    t.speech.speak(LINE);
    await settle();
    expect(t.sources).toHaveLength(1);
    const src = t.sources[0] as FakeSource;
    expect(src.started).toBe(true);
    expect(src.connected).toBe(t.voiceBus);
    expect(t.decoded).toHaveLength(1);
    expect(t.decoded[0]?.byteLength).toBe(TONE_BYTES.byteLength);
    expect(t.spoken).toHaveLength(0);
    expect(t.duck).toHaveBeenLastCalledWith(0.35, 0.25);
    src.onended?.();
    expect(t.duck).toHaveBeenLastCalledWith(1, 0.25);
  });

  it('falls back to browser speech when the hash does not match', async () => {
    const t = setup({ manifest: await goodManifest({}, '0000000000000000') });
    t.speech.speak(LINE);
    await settle();
    expect(t.sources).toHaveLength(0);
    expect(t.spoken).toHaveLength(1);
    expect(t.spoken[0]?.pitch).toBe(0.9);
    expect(t.spoken[0]?.lang).toBe('ckb-IQ');
  });

  it('falls back when the manifest is missing, and does not refetch it', async () => {
    const t = setup();
    t.speech.speak(LINE);
    await settle();
    t.speech.speak(LINE);
    await settle();
    expect(t.spoken).toHaveLength(2);
    expect(t.fetched.filter((u) => u.endsWith('manifest.json'))).toHaveLength(1);
  });

  it('falls back when the manifest is malformed or has no clip for the line', async () => {
    const bad = setup({ manifest: { nope: true } });
    bad.speech.speak(LINE);
    await settle();
    expect(bad.spoken).toHaveLength(1);
    const empty = setup({ manifest: { version: 1, model: MODEL, lang: 'ckb', clips: {} } });
    empty.speech.speak(LINE);
    await settle();
    expect(empty.spoken).toHaveLength(1);
  });

  it('uses browser speech for other languages, other voices and a suspended context', async () => {
    const manifest = await goodManifest();
    const en = setup({ manifest });
    en.speech.speak({ ...LINE, lang: 'en' });
    expect(en.spoken).toHaveLength(0);
    expect(en.fetched).toHaveLength(0);
    const none = setup({ manifest });
    none.speech.speak({ ...LINE, voice: null });
    const suspended = setup({ manifest, state: 'suspended' });
    suspended.speech.speak(LINE);
    expect(suspended.fetched).toHaveLength(0);
    expect(suspended.sources).toHaveLength(0);
    await settle();
    expect(none.sources).toHaveLength(0);
  });

  it('plays nothing when stopped while the clip is still loading', async () => {
    const t = setup({ manifest: await goodManifest() });
    t.speech.speak(LINE);
    t.speech.stop();
    await settle();
    expect(t.sources).toHaveLength(0);
    expect(t.spoken).toHaveLength(0);
  });

  it('ignores a stale load when a newer line was spoken', async () => {
    const t = setup({ manifest: await goodManifest() });
    t.speech.speak(LINE);
    t.speech.speak({ ...LINE, lang: 'en' });
    await settle();
    expect(t.sources).toHaveLength(0);
  });

  it('stops a playing clip and unducks', async () => {
    const t = setup({ manifest: await goodManifest() });
    t.speech.speak(LINE);
    await settle();
    t.speech.stop();
    expect((t.sources[0] as FakeSource).stopped).toBe(true);
    expect(t.duck).toHaveBeenLastCalledWith(1, 0.25);
    expect(t.synth.cancel).toHaveBeenCalled();
  });

  it('prefetches other clips of the same mission and keeps the cache bounded', async () => {
    const file = (n: string) => ({ mam_rahim: { file: `${n.repeat(16)}.ogg`, hash: n.repeat(16), duration: 1 } });
    const t = setup({
      manifest: await goodManifest({
        'mission.m1.l2': file('a'),
        'mission.m1.l3': file('b'),
        'mission.m1.l4': file('c'),
        'mission.other.l1': file('d'),
      }),
    });
    t.speech.speak(LINE);
    await settle();
    const clips = t.fetched.filter((u) => u.endsWith('.ogg'));
    expect(clips).toContain(`/voice/ckb/${'a'.repeat(16)}.ogg`);
    expect(clips).toContain(`/voice/ckb/${'b'.repeat(16)}.ogg`);
    expect(clips).not.toContain(`/voice/ckb/${'c'.repeat(16)}.ogg`);
    expect(clips).not.toContain(`/voice/ckb/${'d'.repeat(16)}.ogg`);
  });
});

describe('Speech robustness', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const okManifest = (manifest: unknown): ReturnType<FetchLike> =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(manifest),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    });

  it('speaks the browser fallback at the effective voice volume', async () => {
    const t = setup();
    t.speech.setVolume(0.4);
    t.speech.speak({ ...LINE, voice: null });
    expect(t.spoken[0]?.volume).toBe(0.4);
    t.speech.setVolume(0);
    t.speech.speak({ ...LINE, voice: null });
    expect(t.spoken[1]?.volume).toBe(0);
    t.speech.setVolume(7);
    t.speech.speak({ ...LINE, voice: null });
    expect(t.spoken[2]?.volume).toBe(1);
  });

  it('retries a failed manifest load only after the retry delay, sharing one in-flight load', async () => {
    let clock = 1_000;
    let calls = 0;
    const manifest = await goodManifest();
    let release: (() => void) | undefined;
    const t = setup({
      now: () => clock,
      intercept: (url) => {
        if (!url.endsWith('manifest.json')) return undefined;
        calls++;
        if (calls === 1) return Promise.reject(new Error('offline'));
        return new Promise((resolve) => {
          release = () => resolve(okManifest(manifest));
        }).then((r) => r as Awaited<ReturnType<FetchLike>>);
      },
    });
    t.speech.speak(LINE);
    await settle();
    expect(calls).toBe(1);
    expect(t.spoken).toHaveLength(1);

    clock += 29_000;
    t.speech.speak(LINE);
    await settle();
    expect(calls).toBe(1);

    clock += 2_000;
    t.speech.speak(LINE);
    t.speech.speak(LINE);
    await settle();
    expect(calls).toBe(2);
    release?.();
    await settle();
    expect(t.sources).toHaveLength(1);
    t.speech.speak(LINE);
    await settle();
    expect(calls).toBe(2);
  });

  it('falls back to the browser voice when the manifest fetch never answers', async () => {
    vi.useFakeTimers();
    const t = setup({
      syncDigest: true,
      intercept: (url) => (url.endsWith('manifest.json') ? new Promise(() => undefined) : undefined),
    });
    t.speech.speak(LINE);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(t.spoken).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    expect(t.spoken).toHaveLength(1);
    expect(t.sources).toHaveLength(0);
  });

  it('falls back when the clip fetch never answers, but not for a line that was replaced', async () => {
    vi.useFakeTimers();
    const manifest = await goodManifest();
    const t = setup({
      manifest,
      syncDigest: true,
      intercept: (url) => (url.endsWith('.ogg') ? new Promise(() => undefined) : undefined),
    });
    t.speech.speak(LINE);
    await vi.advanceTimersByTimeAsync(4_100);
    expect(t.spoken).toHaveLength(1);

    t.speech.speak(LINE);
    await vi.advanceTimersByTimeAsync(100);
    t.speech.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.spoken).toHaveLength(1);
  });

  it('prefetches only the current player voice, and none before a player line was seen', async () => {
    const f = (n: string) => ({
      mam_rahim: { file: `${n}1${'0'.repeat(14)}.ogg`, hash: `${n}1${'0'.repeat(14)}`, duration: 1 },
      player_m: { file: `${n}2${'0'.repeat(14)}.ogg`, hash: `${n}2${'0'.repeat(14)}`, duration: 1 },
      player_f: { file: `${n}3${'0'.repeat(14)}.ogg`, hash: `${n}3${'0'.repeat(14)}`, duration: 1 },
    });
    const manifest = await goodManifest({ 'mission.m1.l2': f('a') });
    const files = (t: ReturnType<typeof setup>): string[] => t.fetched.filter((u) => u.endsWith('.ogg'));

    const none = setup({ manifest });
    none.speech.speak(LINE);
    await settle();
    expect(files(none).some((u) => u.includes('a20') || u.includes('a30'))).toBe(false);
    expect(files(none).some((u) => u.includes('a10'))).toBe(true);

    const female = setup({ manifest });
    female.speech.speak({ ...LINE, key: 'mission.m1.l0', voice: 'player_f' });
    female.speech.speak(LINE);
    await settle();
    expect(files(female).some((u) => u.includes('a30'))).toBe(true);
    expect(files(female).some((u) => u.includes('a20'))).toBe(false);
  });

  it('does not voice a template with a glued name', async () => {
    const t = setup({ manifest: await goodManifest() });
    t.speech.speak({ ...LINE, template: '{{name}}ی ئێمە' });
    await settle();
    expect(t.sources).toHaveLength(0);
    expect(t.spoken).toHaveLength(1);
  });
});
