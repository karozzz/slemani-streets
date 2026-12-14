import { noiseBuffer, noiseSamples, smooth } from './graph';
import type { NoiseKind } from './graph';
import { clamp01 } from './mapping';

export type SubBusName = 'sfx' | 'engine' | 'ambience' | 'ui' | 'voice';
export type BusName = 'master' | SubBusName;

const SUB_BUSES: readonly SubBusName[] = ['sfx', 'engine', 'ambience', 'ui', 'voice'];
const UNLOCK_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;
const NOISE_SECONDS = 4;
/** Noise is generated at this rate before any context exists; buffers at another rate are resampled on playback. */
const NOISE_RATE = 48_000;
const NOISE_KINDS: readonly NoiseKind[] = ['white', 'pink', 'brown'];

/** What decides a bus's gain besides its own volume. */
export interface MixState {
  readonly muted: boolean;
  readonly paused: boolean;
  /** Ambience duck under a voice line (1 = none). */
  readonly duck: number;
  /** Share of the ambience kept under a menu or the phone. */
  readonly pausedAmbience: number;
}

/**
 * Target gain of a bus (pure): master carries mute; under a menu every game bus is silent except the ambience,
 * which keeps a quiet share so the city still breathes behind the phone; voice lines duck the ambience.
 */
export function busGain(name: BusName, volume: number, s: MixState): number {
  if (name === 'master') return s.muted ? 0 : volume;
  if (name === 'ui') return volume;
  if (name === 'ambience') return volume * s.duck * (s.paused ? s.pausedAmbience : 1);
  return s.paused ? 0 : volume;
}

/**
 * Owns the single AudioContext (created lazily), the bus graph
 * master → compressor → limiter → destination with sfx / engine / ambience / ui / voice feeding master,
 * and the shared loopable noise buffers. Every method is a no-op until the context exists.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private readonly buses = new Map<BusName, GainNode>();
  private readonly noises = new Map<NoiseKind, AudioBuffer>();
  /** Noise samples generated in idle time at boot, so the first gesture and first sounds don't pay for them. */
  private readonly samples = new Map<NoiseKind, Float32Array<ArrayBuffer>>();
  private prepareTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by `dispose` so an idle callback already queued does nothing. */
  private prepareGen = 0;
  private readonly volumes: Record<BusName, number> = {
    master: 0.9,
    sfx: 1,
    engine: 1,
    ambience: 1,
    ui: 1,
    voice: 1,
  };
  /** Multiplies the ambience bus (1 = no ducking); lowered while a voice clip plays. */
  private duck = 1;
  private muted = false;
  /** Share of the ambience kept under a menu (0 = silent); the game sets it from its tunables. */
  pausedAmbience = 0;
  /** Final limiter threshold (dBFS). */
  limiterThreshold = -1;
  /** A menu is over the game: every bus but `ui` is silent (menu clicks still sound). */
  private gamePaused = false;
  private heldSuspended = false;
  private unlockInstalled = false;

  /**
   * Generates the shared noise samples one kind per idle slot (or short timeout), long before the first gesture.
   * Safe to call repeatedly; `noise()` still generates on demand if a kind isn't ready yet.
   */
  prepare(): void {
    if (this.prepareTimer !== null) return;
    const gen = this.prepareGen;
    const next = (): void => {
      if (gen !== this.prepareGen) return;
      this.prepareTimer = null;
      const kind = NOISE_KINDS.find((k) => !this.samples.has(k));
      if (!kind) return;
      this.samples.set(kind, noiseSamples(kind, NOISE_RATE, NOISE_SECONDS));
      schedule();
    };
    const schedule = (): void => {
      if (NOISE_KINDS.every((k) => this.samples.has(k))) return;
      this.prepareTimer = setTimeout(() => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(next, { timeout: 2000 });
        else next();
      }, 200);
    };
    schedule();
  }

  /** The AudioContext, or null until the first gesture (or `ensureContext`) created it. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /** Creates the context and bus graph on first call. Returns null where Web Audio is unavailable. */
  ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof AudioContext === 'undefined') return null;
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return null;
    }
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    // A fast, hard stage right under full scale: the bus compressor shapes, this one only stops stacked sounds clipping.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = this.limiterThreshold;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    const master = ctx.createGain();
    master.connect(compressor).connect(limiter).connect(ctx.destination);
    this.buses.set('master', master);
    for (const name of SUB_BUSES) {
      const g = ctx.createGain();
      g.connect(master);
      this.buses.set(name, g);
    }
    this.ctx = ctx;
    for (const name of this.allBuses()) this.applyVolume(name, true);
    return ctx;
  }

  /** Returns the gain node of a bus, or null before the context exists. */
  bus(name: BusName): GainNode | null {
    return this.buses.get(name) ?? null;
  }

  /** Returns the shared loopable noise buffer of `kind`, generating it once. */
  noise(kind: NoiseKind): AudioBuffer | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    let buffer = this.noises.get(kind);
    if (!buffer) {
      let samples = this.samples.get(kind);
      if (!samples) {
        samples = noiseSamples(kind, NOISE_RATE, NOISE_SECONDS);
        this.samples.set(kind, samples);
      }
      buffer = noiseBuffer(ctx, samples, NOISE_RATE);
      this.noises.set(kind, buffer);
    }
    return buffer;
  }

  setVolume(name: BusName, volume: number): void {
    this.volumes[name] = clamp01(volume);
    this.applyVolume(name, false);
  }

  /** Lowers the ambience bus to `level` (0..1 of its volume) over about `seconds`; 1 restores it. */
  setDuck(level: number, seconds: number): void {
    this.duck = clamp01(level);
    const ctx = this.ctx;
    const node = this.buses.get('ambience');
    if (!ctx || !node) return;
    smooth(node.gain, ctx, busGain('ambience', this.volumes.ambience, this.mixState()), Math.max(0.01, seconds / 3));
  }

  getDuck(): number {
    return this.duck;
  }

  getVolume(name: BusName): number {
    return this.volumes[name];
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolume('master', false);
  }

  /**
   * Installs one-shot gesture listeners that create and resume the context (browser autoplay policy).
   * Listeners remove themselves once the context is running. Safe to call repeatedly. Also starts preparing the
   * noise samples in idle time, so the first gesture doesn't pay for them.
   */
  unlock(): void {
    if (this.unlockInstalled || typeof window === 'undefined') return;
    this.prepare();
    if (this.ctx?.state === 'running') return;
    this.unlockInstalled = true;
    for (const type of UNLOCK_EVENTS) window.addEventListener(type, this.onGesture, { capture: true, passive: true });
  }

  /**
   * Silences the game (sfx, engine, voice; the ambience drops to `pausedAmbience`) while a menu or the phone is over
   * it, keeping the context and the `ui` bus running so menu sounds still play. Independent of `suspend` (page hidden): showing the page again does not bring
   * the game back while it is still paused.
   */
  setGamePaused(paused: boolean): void {
    if (paused === this.gamePaused) return;
    this.gamePaused = paused;
    for (const name of SUB_BUSES) this.applyVolume(name, false);
  }

  get isGamePaused(): boolean {
    return this.gamePaused;
  }

  /** Suspends processing (page hidden). */
  suspend(): void {
    this.heldSuspended = true;
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'suspended') ctx.suspend().catch(() => undefined);
  }

  /** Resumes processing after `suspend`. */
  resume(): void {
    this.heldSuspended = false;
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => undefined);
  }

  /** Closes the context and releases all listeners and buffers. */
  dispose(): void {
    this.removeUnlockListeners();
    if (this.prepareTimer !== null) clearTimeout(this.prepareTimer);
    this.prepareTimer = null;
    this.prepareGen++;
    this.noises.clear();
    this.samples.clear();
    for (const g of this.buses.values()) g.disconnect();
    this.buses.clear();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => undefined);
  }

  private readonly onGesture = (): void => {
    const ctx = this.ensureContext();
    if (!ctx || this.heldSuspended) return;
    ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') this.removeUnlockListeners();
      })
      .catch(() => undefined);
  };

  private removeUnlockListeners(): void {
    if (!this.unlockInstalled || typeof window === 'undefined') return;
    this.unlockInstalled = false;
    for (const type of UNLOCK_EVENTS) window.removeEventListener(type, this.onGesture, { capture: true });
  }

  private mixState(): MixState {
    return { muted: this.muted, paused: this.gamePaused, duck: this.duck, pausedAmbience: this.pausedAmbience };
  }

  private allBuses(): BusName[] {
    return ['master', ...SUB_BUSES];
  }

  private applyVolume(name: BusName, immediate: boolean): void {
    const ctx = this.ctx;
    const node = this.buses.get(name);
    if (!ctx || !node) return;
    const target = busGain(name, this.volumes[name], this.mixState());
    if (immediate) node.gain.value = target;
    else smooth(node.gain, ctx, target, 0.03);
  }
}
