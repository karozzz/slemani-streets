import type { AudioManager } from './AudioManager';
import { NodeBag, smooth, softClipCurve } from './graph';
import { clamp, clamp01, firingFrequency, putterDepth, roughnessGain, throttleCutoff } from './mapping';

export interface EngineSynthOptions {
  cylinders?: number;
  idleRpm?: number;
  maxRpm?: number;
}

export interface EngineState {
  rpm: number;
  throttle: number;
  load: number;
}

interface EngineVoice {
  readonly bag: NodeBag;
  readonly out: GainNode;
  readonly saw1: OscillatorNode;
  readonly saw2: OscillatorNode;
  readonly sub: OscillatorNode;
  readonly lfo: OscillatorNode;
  readonly lowpass: BiquadFilterNode;
  readonly amBase: GainNode;
  readonly lfoDepth: GainNode;
  readonly noiseBand: BiquadFilterNode;
  readonly noiseGain: GainNode;
  readonly drive: GainNode;
  readonly popGain: GainNode;
}

interface EngineTargets {
  firing: number;
  cutoff: number;
  q: number;
  putter: number;
  noiseCenter: number;
  noiseGain: number;
  drive: number;
  level: number;
}

const PUTTER_AMOUNT = 0.35;
const RAMP_SECONDS = 0.05;
const FADE_OUT_SECONDS = 0.12;
/** Soft-clip curve steepness; the pre-gain into it (`drive`) decides how hard the engine growls. */
const GROWL_CURVE = 2.2;
/** Loudest overrun pop (gain) and its decay time (s). */
const POP_GAIN = 0.32;
const POP_SECONDS = 0.045;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Share 0..1 of the rev range above idle. */
export function revShare(rpm: number, idleRpm: number, maxRpm: number): number {
  return clamp01((rpm - idleRpm) / Math.max(1, maxRpm - idleRpm));
}

/**
 * Overrun pops per second: off-throttle at high revs the exhaust burbles and crackles a little (engine braking down
 * a gear, lifting at speed). None while on the throttle or near idle.
 */
export function overrunPopRate(rpm: number, idleRpm: number, maxRpm: number, throttle: number): number {
  if (throttle > 0.08) return 0;
  return 7 * smoothstep(0.4, 0.85, revShare(rpm, idleRpm, maxRpm));
}

/** Output level: louder with revs and with throttle, so lifting off is audible even at constant rpm. */
export function engineLevel(rpm: number, idleRpm: number, maxRpm: number, throttle: number): number {
  return 0.36 + 0.24 * revShare(rpm, idleRpm, maxRpm) + 0.3 * clamp01(throttle);
}

/** Pre-gain into the soft clipper: the tone hardens under load (full throttle, high gear pulling). */
export function growlDrive(throttle: number, load: number): number {
  return 0.55 + 1.5 * clamp01(throttle) * (0.35 + 0.65 * clamp01(load));
}

/**
 * Procedural car engine. Layers: two detuned sawtooths at the firing frequency f and 2f through a
 * throttle-driven lowpass and a load-driven soft clipper (growl), a sub sine at f/2, band-passed intake noise,
 * a low-rpm amplitude putter at f/2, and short exhaust pops on the overrun.
 */
export class EngineSynth {
  private readonly cylinders: number;
  private readonly idleRpm: number;
  private readonly maxRpm: number;
  private readonly state: EngineState;
  private distance = 1;
  private voice: EngineVoice | null = null;
  private disposed = false;
  /** Reused by every `targets()` call (it runs every frame). */
  private readonly t: EngineTargets = {
    firing: 1,
    cutoff: 0,
    q: 0,
    putter: 0,
    noiseCenter: 0,
    noiseGain: 0,
    drive: 0,
    level: 0,
  };
  private lastSetTime = -1;
  /** Fraction of a pop owed (pops are spread over time by rate, with a little randomness). */
  private popDebt = 0;

  constructor(
    private readonly manager: AudioManager,
    opts: EngineSynthOptions = {},
  ) {
    this.cylinders = opts.cylinders ?? 4;
    this.idleRpm = opts.idleRpm ?? 800;
    this.maxRpm = opts.maxRpm ?? 6500;
    this.state = { rpm: this.idleRpm, throttle: 0, load: 0 };
  }

  get running(): boolean {
    return this.voice !== null;
  }

  start(): void {
    if (this.voice || this.disposed) return;
    const ctx = this.manager.ensureContext();
    const dest = this.manager.bus('engine');
    const noise = this.manager.noise('white');
    if (!ctx || !dest || !noise) return;
    this.manager.unlock();

    const t = this.targets();
    const bag = new NodeBag();
    const out = bag.add(ctx.createGain());
    out.gain.value = 0;
    out.connect(dest);

    const lowpass = bag.add(ctx.createBiquadFilter());
    lowpass.type = 'lowpass';
    lowpass.frequency.value = t.cutoff;
    lowpass.Q.value = t.q;

    const drive = bag.add(ctx.createGain());
    drive.gain.value = t.drive;
    const shaper = bag.add(ctx.createWaveShaper());
    shaper.curve = softClipCurve(GROWL_CURVE);
    shaper.oversample = '2x';
    const amBase = bag.add(ctx.createGain());
    amBase.gain.value = 1 - PUTTER_AMOUNT * t.putter;
    lowpass.connect(drive).connect(shaper).connect(amBase).connect(out);

    const saw1 = this.osc(ctx, bag, 'sawtooth', t.firing, -6);
    const saw2 = this.osc(ctx, bag, 'sawtooth', t.firing * 2, 7);
    const g1 = bag.add(ctx.createGain());
    g1.gain.value = 0.45;
    const g2 = bag.add(ctx.createGain());
    g2.gain.value = 0.3;
    saw1.connect(g1).connect(lowpass);
    saw2.connect(g2).connect(lowpass);

    const sub = this.osc(ctx, bag, 'sine', t.firing / 2, 0);
    const subGain = bag.add(ctx.createGain());
    subGain.gain.value = 0.4;
    sub.connect(subGain).connect(out);

    const lfo = this.osc(ctx, bag, 'sine', t.firing / 2, 0);
    const lfoDepth = bag.add(ctx.createGain());
    lfoDepth.gain.value = PUTTER_AMOUNT * t.putter;
    lfo.connect(lfoDepth).connect(amBase.gain);

    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    src.loop = true;
    const noiseBand = bag.add(ctx.createBiquadFilter());
    noiseBand.type = 'bandpass';
    noiseBand.frequency.value = t.noiseCenter;
    noiseBand.Q.value = 0.8;
    const noiseGain = bag.add(ctx.createGain());
    noiseGain.gain.value = t.noiseGain;
    src.connect(noiseBand).connect(noiseGain).connect(out);
    src.start(0, Math.random() * noise.duration);

    // Overrun pops: a second noise read through a narrow band, gated by short envelopes from `set`.
    const popSrc = bag.track(ctx.createBufferSource());
    popSrc.buffer = noise;
    popSrc.loop = true;
    const popBand = bag.add(ctx.createBiquadFilter());
    popBand.type = 'bandpass';
    popBand.frequency.value = 420;
    popBand.Q.value = 1.4;
    const popGain = bag.add(ctx.createGain());
    popGain.gain.value = 0;
    popSrc.connect(popBand).connect(popGain).connect(out);
    popSrc.start(0, Math.random() * noise.duration);

    this.voice = { bag, out, saw1, saw2, sub, lfo, lowpass, amBase, lfoDepth, noiseBand, noiseGain, drive, popGain };
    this.lastSetTime = ctx.currentTime;
    this.popDebt = 0;
    smooth(out.gain, ctx, t.level, 0.05);
  }

  /** Fades out and releases all nodes; `start()` may be called again. */
  stop(): void {
    const ctx = this.manager.context;
    const v = this.voice;
    if (!v) return;
    this.voice = null;
    if (!ctx) {
      v.bag.dispose();
      return;
    }
    smooth(v.out.gain, ctx, 0, FADE_OUT_SECONDS / 4);
    v.bag.stopAt(ctx.currentTime + FADE_OUT_SECONDS);
  }

  /** Updates rpm (revolutions/min), throttle 0..1 and load 0..1; all changes are smoothed. */
  set(state: EngineState): void {
    this.state.rpm = clamp(Number.isFinite(state.rpm) ? state.rpm : this.idleRpm, 0, this.maxRpm * 1.1);
    this.state.throttle = clamp01(state.throttle);
    this.state.load = clamp01(state.load);
    const ctx = this.manager.context;
    const v = this.voice;
    if (!ctx || !v) return;
    const t = this.targets();
    smooth(v.saw1.frequency, ctx, t.firing, RAMP_SECONDS);
    smooth(v.saw2.frequency, ctx, t.firing * 2, RAMP_SECONDS);
    smooth(v.sub.frequency, ctx, t.firing / 2, RAMP_SECONDS);
    smooth(v.lfo.frequency, ctx, t.firing / 2, RAMP_SECONDS);
    smooth(v.lowpass.frequency, ctx, t.cutoff, 0.06);
    smooth(v.lowpass.Q, ctx, t.q, 0.08);
    smooth(v.amBase.gain, ctx, 1 - PUTTER_AMOUNT * t.putter, 0.08);
    smooth(v.lfoDepth.gain, ctx, PUTTER_AMOUNT * t.putter, 0.08);
    smooth(v.noiseBand.frequency, ctx, t.noiseCenter, 0.06);
    smooth(v.noiseGain.gain, ctx, t.noiseGain, 0.05);
    smooth(v.drive.gain, ctx, t.drive, 0.06);
    smooth(v.out.gain, ctx, t.level, 0.05);
    this.overrun(ctx, v);
  }

  /** Fires overrun pops at a rate set by revs and throttle; each pop is a few-ms noise burst. */
  private overrun(ctx: AudioContext, v: EngineVoice): void {
    const now = ctx.currentTime;
    const dt = Math.min(0.1, Math.max(0, now - this.lastSetTime));
    this.lastSetTime = now;
    const rate = overrunPopRate(this.state.rpm, this.idleRpm, this.maxRpm, this.state.throttle) * this.distance;
    if (rate <= 0) {
      this.popDebt = 0;
      return;
    }
    this.popDebt += rate * dt * (0.4 + 1.2 * Math.random());
    if (this.popDebt < 1) return;
    this.popDebt -= 1;
    const g = v.popGain.gain;
    const peak = POP_GAIN * (0.5 + 0.5 * Math.random()) * this.distance;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(peak, now + 0.004);
    g.exponentialRampToValueAtTime(0.0005, now + 0.004 + POP_SECONDS);
    g.setValueAtTime(0, now + 0.006 + POP_SECONDS);
  }

  /** Overall attenuation 0..1 (for distance falloff of other cars' engines). */
  setDistanceGain(gain: number): void {
    this.distance = clamp01(gain);
    const ctx = this.manager.context;
    const v = this.voice;
    if (!ctx || !v) return;
    smooth(v.out.gain, ctx, this.targets().level, 0.08);
  }

  dispose(): void {
    this.disposed = true;
    this.voice?.bag.dispose();
    this.voice = null;
  }

  private osc(
    ctx: AudioContext,
    bag: NodeBag,
    type: OscillatorType,
    frequency: number,
    detuneCents: number,
  ): OscillatorNode {
    const o = bag.track(ctx.createOscillator());
    o.type = type;
    o.frequency.value = Math.max(1, frequency);
    o.detune.value = detuneCents;
    o.start();
    return o;
  }

  private targets(): EngineTargets {
    const { rpm, throttle, load } = this.state;
    const t = this.t;
    t.firing = Math.max(1, firingFrequency(rpm, this.cylinders));
    t.cutoff = throttleCutoff(throttle);
    t.q = 0.8 + 2 * throttle * load;
    t.putter = putterDepth(rpm);
    t.noiseCenter = 500 + 1500 * throttle;
    t.noiseGain = roughnessGain(throttle, load);
    t.drive = growlDrive(throttle, load);
    t.level = engineLevel(rpm, this.idleRpm, this.maxRpm, throttle) * this.distance;
    return t;
  }
}
