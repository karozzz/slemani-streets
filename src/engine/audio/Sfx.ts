import type { AudioManager } from './AudioManager';
import { NodeBag, rampTo, smooth, softClipCurve } from './graph';
import {
  clamp,
  clamp01,
  gunDistanceCutoff,
  gunDistanceGain,
  impactGain,
  lerp,
  rumbleGain,
  sirenGain,
  skidGain,
  soundDelay,
  STEP_PATCHES,
  STEP_SAMPLE_SETS,
  STEP_SAMPLES,
  STEP_SAMPLES_PER_SET,
  STEP_WEIGHT_GAIN,
  type StepSampleSet,
  type StepSurface,
  type StepWeight,
} from './mapping';

interface GainVoice {
  readonly bag: NodeBag;
  readonly gain: GainNode;
}

interface FilteredVoice extends GainVoice {
  readonly filter: BiquadFilterNode;
}

const HORN_LEVEL = 0.3;
const HORN_RAMP = 0.01;
const IDLE_RELEASE_MS = 600;
const MAX_ONE_SHOTS = 12;
const GUNSHOT_MAX_GAIN = 0.9;
/** Headroom for the three gunshot layers, which can peak together. */
const GUNSHOT_MIX = 0.6;
const IMPACT_LEVEL = 0.14;
/** Two-tone patrol siren: low and high note, each held this long (s). Generic hi-lo, no real force's pattern. */
const SIREN_LOW_HZ = 650;
const SIREN_HIGH_HZ = 870;
const SIREN_HALF_S = 0.55;
/** Footsteps are skipped while this many one-shots already sound (G22 budget: ≤ 6 short voices at once). */
const STEP_VOICE_LIMIT = 6;

/** Brightness, low-end and reverberant length of a gunshot, each 0..1. */
export interface GunSound {
  readonly crack: number;
  readonly body: number;
  readonly tail: number;
}
/** Inharmonic partial ratios for the metallic ring of a hard impact. */
const METAL_RATIOS: readonly number[] = [1, 1.59, 2.14, 2.65];

/** A footstep kind: `step-<surface>-<weight>`. */
export type StepSound = `step-${StepSurface}-${StepWeight}`;

/**
 * Short game sounds features ask for through `GameHost.sound` (G22): cash, a sip of tea, a chime (checkpoint, medal,
 * task done), a tea glass clink and a spill (tea-tray run), an engine sputter (a failing car) and footsteps.
 */
export type FeatureSound = 'coin' | 'sip' | 'chime' | 'clink' | 'spill' | 'sputter' | StepSound;

const STEP_KIND = /^step-(pavement|asphalt|grass|earth|stone|indoor)-(soft|walk|run)$/;

/** One-shot and continuous sound effects: horn, tyre squeal, crashes, gear click and road rumble. */
export class Sfx {
  private hornVoice: GainVoice | null = null;
  private skidVoice: FilteredVoice | null = null;
  private rumbleVoice: FilteredVoice | null = null;
  private sirenVoice: GainVoice | null = null;
  private sirenIdle: ReturnType<typeof setTimeout> | null = null;
  private skidIdle: ReturnType<typeof setTimeout> | null = null;
  private rumbleIdle: ReturnType<typeof setTimeout> | null = null;
  private readonly oneShots = new Set<NodeBag>();
  private disposed = false;
  /** Decoded footstep recordings by set, once loaded; `stepLoad` is the load under way (started by the first step). */
  private readonly stepBuffers = new Map<StepSampleSet, AudioBuffer[]>();
  private stepLoad: Promise<void> | null = null;
  private lastStep = -1;

  constructor(
    private readonly manager: AudioManager,
    private readonly rnd: () => number = Math.random,
    private readonly fetchFn: (url: string) => Promise<Response> = (url) => fetch(url),
  ) {}

  /** Starts or stops the dual-tone (420 + 520 Hz) horn with 10 ms ramps. Idempotent. */
  horn(on: boolean): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed) return;
    if (on) {
      if (this.hornVoice) return;
      const bag = new NodeBag();
      const gain = bag.add(ctx.createGain());
      gain.gain.value = 0;
      const shaper = bag.add(ctx.createWaveShaper());
      shaper.curve = softClipCurve(2.5);
      shaper.oversample = '2x';
      const band = bag.add(ctx.createBiquadFilter());
      band.type = 'bandpass';
      band.frequency.value = 1800;
      band.Q.value = 0.5;
      const mix = bag.add(ctx.createGain());
      mix.gain.value = 1.2;
      for (const f of [420, 520]) {
        const o = bag.track(ctx.createOscillator());
        o.type = 'square';
        o.frequency.value = f;
        o.connect(mix);
        o.start();
      }
      mix.connect(band).connect(shaper).connect(gain).connect(out);
      rampTo(gain.gain, ctx, HORN_LEVEL, HORN_RAMP);
      this.hornVoice = { bag, gain };
    } else {
      const v = this.hornVoice;
      if (!v) return;
      this.hornVoice = null;
      rampTo(v.gain.gain, ctx, 0, HORN_RAMP);
      v.bag.stopAt(ctx.currentTime + HORN_RAMP + 0.01);
    }
  }

  /** The nearest patrol siren, `distance` m away (Infinity when none): a looping two-tone that fades with distance. */
  siren(distance: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed) return;
    const gain = sirenGain(distance);
    if (gain <= 0) {
      if (this.sirenVoice) {
        smooth(this.sirenVoice.gain.gain, ctx, 0, 0.1);
        this.sirenIdle ??= setTimeout(() => this.releaseSiren(), IDLE_RELEASE_MS);
      }
      return;
    }
    if (this.sirenIdle) {
      clearTimeout(this.sirenIdle);
      this.sirenIdle = null;
    }
    let v = this.sirenVoice;
    if (!v) {
      const bag = new NodeBag();
      const tone = bag.track(ctx.createOscillator());
      tone.type = 'triangle';
      tone.frequency.value = (SIREN_LOW_HZ + SIREN_HIGH_HZ) / 2;
      // A square LFO swings the pitch between the two notes.
      const lfo = bag.track(ctx.createOscillator());
      lfo.type = 'square';
      lfo.frequency.value = 1 / (2 * SIREN_HALF_S);
      const depth = bag.add(ctx.createGain());
      depth.gain.value = (SIREN_HIGH_HZ - SIREN_LOW_HZ) / 2;
      lfo.connect(depth).connect(tone.frequency);
      const g = bag.add(ctx.createGain());
      g.gain.value = 0;
      tone.connect(g).connect(out);
      tone.start();
      lfo.start();
      v = { bag, gain: g };
      this.sirenVoice = v;
    }
    smooth(v.gain.gain, ctx, gain, 0.1);
  }

  /** Continuous tyre squeal for a slip intensity 0..1; silent at 0. */
  skid(intensity: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed) return;
    const i = clamp01(intensity);
    const gain = skidGain(i);
    if (gain <= 0) {
      if (this.skidVoice) {
        smooth(this.skidVoice.gain.gain, ctx, 0, 0.04);
        this.skidIdle ??= setTimeout(() => this.releaseSkid(), IDLE_RELEASE_MS);
      }
      return;
    }
    if (this.skidIdle) {
      clearTimeout(this.skidIdle);
      this.skidIdle = null;
    }
    let v = this.skidVoice;
    if (!v) {
      const bag = new NodeBag();
      const src = bag.track(ctx.createBufferSource());
      src.buffer = noise;
      src.loop = true;
      const filter = bag.add(ctx.createBiquadFilter());
      filter.type = 'bandpass';
      filter.frequency.value = 1000 + 2000 * i;
      filter.Q.value = 3;
      const g = bag.add(ctx.createGain());
      g.gain.value = 0;
      src.connect(filter).connect(g).connect(out);
      src.start(0, this.rnd() * noise.duration);
      for (const [rate, depth] of [
        [lerp(4.5, 7.5, this.rnd()), 120],
        [lerp(9, 14, this.rnd()), 70],
      ] as const) {
        const lfo = bag.track(ctx.createOscillator());
        lfo.frequency.value = rate;
        const d = bag.add(ctx.createGain());
        d.gain.value = depth;
        lfo.connect(d).connect(filter.frequency);
        lfo.start();
      }
      v = { bag, gain: g, filter };
      this.skidVoice = v;
    }
    smooth(v.gain.gain, ctx, gain, 0.04);
    smooth(v.filter.frequency, ctx, 1000 + 2000 * i, 0.08);
  }

  /** Low road/tyre roll noise for a speed intensity 0..1. */
  rumble(intensity: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('brown');
    if (!ctx || !out || !noise || this.disposed) return;
    const i = clamp01(intensity);
    const gain = rumbleGain(i);
    if (gain <= 0) {
      if (this.rumbleVoice) {
        smooth(this.rumbleVoice.gain.gain, ctx, 0, 0.1);
        this.rumbleIdle ??= setTimeout(() => this.releaseRumble(), IDLE_RELEASE_MS);
      }
      return;
    }
    if (this.rumbleIdle) {
      clearTimeout(this.rumbleIdle);
      this.rumbleIdle = null;
    }
    let v = this.rumbleVoice;
    if (!v) {
      const bag = new NodeBag();
      const src = bag.track(ctx.createBufferSource());
      src.buffer = noise;
      src.loop = true;
      const filter = bag.add(ctx.createBiquadFilter());
      filter.type = 'lowpass';
      filter.frequency.value = 120 + 180 * i;
      filter.Q.value = 0.7;
      const g = bag.add(ctx.createGain());
      g.gain.value = 0;
      src.connect(filter).connect(g).connect(out);
      src.start(0, this.rnd() * noise.duration);
      v = { bag, gain: g, filter };
      this.rumbleVoice = v;
    }
    smooth(v.gain.gain, ctx, gain, 0.1);
    smooth(v.filter.frequency, ctx, 120 + 180 * i, 0.15);
  }

  /** One-shot crash: noise burst, low thump and, for hard hits, metallic ringing. */
  impact(strength: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const s = clamp01(strength);
    const g = impactGain(s);
    if (g <= 0) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();

    const decay = 0.18 + 0.45 * s;
    const burst = bag.track(ctx.createBufferSource());
    burst.buffer = noise;
    const lp = bag.add(ctx.createBiquadFilter());
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600 + 3400 * s, t);
    lp.frequency.exponentialRampToValueAtTime(200, t + decay);
    const burstEnv = bag.add(ctx.createGain());
    this.envelope(burstEnv.gain, t, g * 0.9, 0.003, decay);
    burst.connect(lp).connect(burstEnv).connect(out);
    burst.start(t, this.rnd() * (noise.duration - 1), decay + 0.05);

    const thumpDecay = 0.3 + 0.35 * s;
    const thump = bag.track(ctx.createOscillator());
    thump.frequency.setValueAtTime(60 + 30 * s, t);
    thump.frequency.exponentialRampToValueAtTime(55, t + thumpDecay);
    const thumpEnv = bag.add(ctx.createGain());
    this.envelope(thumpEnv.gain, t, g, 0.004, thumpDecay);
    thump.connect(thumpEnv).connect(out);
    thump.start(t);
    thump.stop(t + thumpDecay + 0.05);

    if (s > 0.5) {
      const count = 2 + Math.floor(this.rnd() * 2);
      const base = 700 + this.rnd() * 1500;
      for (let k = 0; k < count; k++) {
        const ring = bag.track(ctx.createOscillator());
        ring.frequency.value = base * (METAL_RATIOS[k] ?? 1);
        const ringDecay = 0.08 + 0.2 * this.rnd();
        const env = bag.add(ctx.createGain());
        this.envelope(env.gain, t + this.rnd() * 0.02, g * (s - 0.5) * 0.5, 0.002, ringDecay);
        ring.connect(env).connect(out);
        ring.start(t);
        ring.stop(t + 0.03 + ringDecay + 0.05);
      }
    }
  }

  /** Short metallic scrape (a hit on a pole, fence or car): a falling high band of noise. */
  scrape(strength: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const s = clamp01(strength);
    const g = impactGain(s) * 0.5;
    if (g <= 0) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    const decay = 0.15 + 0.25 * s;
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const bp = bag.add(ctx.createBiquadFilter());
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(3200 + 2400 * this.rnd(), t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + decay);
    const env = bag.add(ctx.createGain());
    this.envelope(env.gain, t, g, 0.005, decay);
    src.connect(bp).connect(env).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), decay + 0.05);
  }

  /** Two short two-tone phone rings. */
  phoneRing(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    for (const start of [0, 0.42]) {
      for (const f of [440, 480]) {
        const o = bag.track(ctx.createOscillator());
        o.frequency.value = f;
        const env = bag.add(ctx.createGain());
        this.envelope(env.gain, t + start, 0.06, 0.01, 0.3);
        o.connect(env).connect(out);
        o.start(t + start);
        o.stop(t + start + 0.34);
      }
    }
  }

  /** A feature sound (`FeatureSound`): each kind is one short patch. */
  feature(kind: FeatureSound): void {
    switch (kind) {
      case 'coin':
        this.coin();
        return;
      case 'sip':
        this.sip();
        return;
      case 'chime':
        this.chime();
        return;
      case 'clink':
        this.clink(1);
        return;
      case 'spill':
        this.spill();
        return;
      case 'sputter':
        this.sputter();
        return;
      default: {
        const m = STEP_KIND.exec(kind);
        if (m) this.footstep(m[1] as StepSurface, m[2] as StepWeight);
      }
    }
  }

  /** Fetches and decodes the footstep recordings once; a set that fails keeps the synthesised step (logged). */
  private loadSteps(ctx: BaseAudioContext): Promise<void> {
    this.stepLoad ??= Promise.all(
      STEP_SAMPLE_SETS.map(async (set) => {
        try {
          const buffers = await Promise.all(
            Array.from({ length: STEP_SAMPLES_PER_SET }, async (_, i) => {
              const res = await this.fetchFn(`/audio/steps/${set}_${i}.mp3`);
              if (!res.ok) throw new Error(`/audio/steps/${set}_${i}.mp3: HTTP ${res.status}`);
              return ctx.decodeAudioData(await res.arrayBuffer());
            }),
          );
          this.stepBuffers.set(set, buffers);
        } catch (err) {
          console.warn(`footsteps: the ${set} recordings did not load, using the synthesised step`, err);
        }
      }),
    ).then(() => undefined);
    return this.stepLoad;
  }

  /** One footfall: a recorded step for the surface, pitched and levelled by it (the synthesised one until loaded). */
  footstep(surface: StepSurface, weight: StepWeight): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed || this.oneShots.size >= STEP_VOICE_LIMIT) return;
    void this.loadSteps(ctx);
    const sample = STEP_SAMPLES[surface];
    const set = this.stepBuffers.get(sample.set);
    if (set && set.length > 0) {
      // never the same take twice in a row
      let i = Math.floor(this.rnd() * set.length);
      if (i === this.lastStep) i = (i + 1) % set.length;
      this.lastStep = i;
      const t = ctx.currentTime;
      const bag = this.oneShot();
      const src = bag.track(ctx.createBufferSource());
      src.buffer = set[i] ?? null;
      src.playbackRate.value = sample.rate * (0.94 + 0.12 * this.rnd());
      const env = bag.add(ctx.createGain());
      env.gain.value = sample.level * STEP_WEIGHT_GAIN[weight] * (0.85 + 0.3 * this.rnd());
      src.connect(env).connect(out);
      src.start(t);
      return;
    }
    this.synthStep(surface, weight);
  }

  /** The synthesised footfall: a filtered noise scuff in the surface's band, and a soft heel thump on hard ground. */
  private synthStep(surface: StepSurface, weight: StepWeight): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise) return;
    const p = STEP_PATCHES[surface];
    const t = ctx.currentTime;
    const level = p.level * STEP_WEIGHT_GAIN[weight] * (0.85 + 0.3 * this.rnd());
    const pitch = 1 + (this.rnd() - 0.5) * 0.25;
    const bag = this.oneShot();
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const filter = bag.add(ctx.createBiquadFilter());
    filter.type = p.filter;
    filter.frequency.value = p.freq * pitch;
    filter.Q.value = p.q;
    const env = bag.add(ctx.createGain());
    this.envelope(env.gain, t, level, 0.004, p.decay);
    src.connect(filter).connect(env).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), p.decay + 0.03);
    if (p.thumpHz > 0) {
      const thump = bag.track(ctx.createOscillator());
      thump.frequency.setValueAtTime(p.thumpHz * pitch, t);
      thump.frequency.exponentialRampToValueAtTime(p.thumpHz * 0.6, t + 0.05);
      const thumpEnv = bag.add(ctx.createGain());
      this.envelope(thumpEnv.gain, t, level * 0.8, 0.003, 0.05);
      thump.connect(thumpEnv).connect(out);
      thump.start(t);
      thump.stop(t + 0.08);
    }
  }

  /** A car door shutting: a bright latch click over a low panel thump. */
  door(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime + 0.02;
    const bag = this.oneShot();
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const band = bag.add(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.frequency.value = 3200;
    band.Q.value = 3;
    const click = bag.add(ctx.createGain());
    this.envelope(click.gain, t, 0.25, 0.002, 0.03);
    src.connect(band).connect(click).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), 0.06);
    const thump = bag.track(ctx.createOscillator());
    thump.frequency.setValueAtTime(110, t);
    thump.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    const body = bag.add(ctx.createGain());
    this.envelope(body.gain, t, 0.35, 0.004, 0.14);
    thump.connect(body).connect(out);
    thump.start(t);
    thump.stop(t + 0.2);
  }

  /** A sip of hot tea: a short rising slurp of bandpassed noise. */
  private sip(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('pink');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const band = bag.add(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.Q.value = 6;
    band.frequency.setValueAtTime(700, t);
    band.frequency.exponentialRampToValueAtTime(1900, t + 0.22);
    const env = bag.add(ctx.createGain());
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.16, t + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0005, t + 0.28);
    src.connect(band).connect(env).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), 0.32);
  }

  /** A soft two-note bell: a checkpoint passed, a medal, a task done. */
  private chime(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    for (const [start, f] of [
      [0, 880],
      [0.12, 1318.5],
    ] as const) {
      for (const [ratio, share] of [
        [1, 1],
        [2.76, 0.25],
      ] as const) {
        const o = bag.track(ctx.createOscillator());
        o.frequency.value = f * ratio;
        const env = bag.add(ctx.createGain());
        this.envelope(env.gain, t + start, 0.08 * share, 0.004, 0.6);
        o.connect(env).connect(out);
        o.start(t + start);
        o.stop(t + start + 0.65);
      }
    }
  }

  /** A thin tea glass touching a saucer: bright inharmonic partials, very short. `level` 0..1. */
  private clink(level: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    const pitch = 1 + (this.rnd() - 0.5) * 0.08;
    for (const [f, share] of [
      [2650, 1],
      [4120, 0.6],
      [5390, 0.35],
    ] as const) {
      const o = bag.track(ctx.createOscillator());
      o.frequency.value = f * pitch;
      const env = bag.add(ctx.createGain());
      this.envelope(env.gain, t, 0.07 * share * level, 0.001, 0.14);
      o.connect(env).connect(out);
      o.start(t);
      o.stop(t + 0.18);
    }
  }

  /** A glass tipping over: a clink, then a lowpassed splash. */
  private spill(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    this.clink(0.7);
    const t = ctx.currentTime + 0.05;
    const bag = this.oneShot();
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const lp = bag.add(ctx.createBiquadFilter());
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.35);
    const env = bag.add(ctx.createGain());
    this.envelope(env.gain, t, 0.12, 0.02, 0.35);
    src.connect(lp).connect(env).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), 0.42);
  }

  /** A failing engine coughing: five uneven low pops over about 0.6 s. */
  private sputter(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('brown');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const bag = this.oneShot();
    let at = ctx.currentTime;
    for (let k = 0; k < 5; k++) {
      const src = bag.track(ctx.createBufferSource());
      src.buffer = noise;
      const lp = bag.add(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = 260 + 140 * this.rnd();
      const env = bag.add(ctx.createGain());
      this.envelope(env.gain, at, 0.35 * (0.6 + 0.4 * this.rnd()), 0.004, 0.06);
      src.connect(lp).connect(env).connect(out);
      src.start(at, this.rnd() * (noise.duration - 1), 0.1);
      at += 0.08 + 0.09 * this.rnd();
    }
  }

  /** Cash in hand: two bright, quick metallic pings a fifth apart. */
  private coin(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    if (!ctx || !out || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    const pitch = 1 + (this.rnd() - 0.5) * 0.06;
    for (const [start, f] of [
      [0, 1975 * pitch],
      [0.07, 2960 * pitch],
    ] as const) {
      const o = bag.track(ctx.createOscillator());
      o.type = 'triangle';
      o.frequency.value = f;
      const env = bag.add(ctx.createGain());
      this.envelope(env.gain, t + start, 0.09, 0.003, 0.18);
      o.connect(env).connect(out);
      o.start(t + start);
      o.stop(t + start + 0.22);
    }
  }

  /** Short mechanical click for a gear change. */
  gearShift(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();

    const click = bag.track(ctx.createBufferSource());
    click.buffer = noise;
    const band = bag.add(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.frequency.value = 2200;
    band.Q.value = 2;
    const clickEnv = bag.add(ctx.createGain());
    this.envelope(clickEnv.gain, t, 0.25, 0.001, 0.02);
    click.connect(band).connect(clickEnv).connect(out);
    click.start(t, this.rnd() * (noise.duration - 1), 0.03);

    const tick = bag.track(ctx.createOscillator());
    tick.frequency.value = 160;
    const tickEnv = bag.add(ctx.createGain());
    this.envelope(tickEnv.gain, t, 0.15, 0.002, 0.03);
    tick.connect(tickEnv).connect(out);
    tick.start(t);
    tick.stop(t + 0.06);
  }

  /**
   * One-shot gunshot: a bright high-passed noise crack, a pitch-dropping low thump and a lowpassed street-reflection tail.
   * `gain` is the final loudness (clamped to 0.9); `distance` in metres darkens the sound and delays it by the travel time.
   * Every shot varies slightly in pitch and level so automatic fire does not repeat exactly.
   */
  gunshot(p: GunSound, gain: number, pan: number, distance: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const level = clamp01(gain / GUNSHOT_MAX_GAIN) * GUNSHOT_MAX_GAIN;
    if (level < 0.001) return;
    const crack = clamp01(p.crack);
    const body = clamp01(p.body);
    const tail = clamp01(p.tail);
    const t = ctx.currentTime + soundDelay(distance);
    const pitch = 1 + (this.rnd() - 0.5) * 0.14;
    const bag = this.oneShot();
    const bus = this.spatialBus(bag, ctx, out, level * GUNSHOT_MIX * (0.9 + 0.2 * this.rnd()), pan, distance);

    const crackDecay = lerp(0.08, 0.04, crack);
    const crackSrc = bag.track(ctx.createBufferSource());
    crackSrc.buffer = noise;
    const hp = bag.add(ctx.createBiquadFilter());
    hp.type = 'highpass';
    hp.frequency.value = (1200 + 3800 * crack) * pitch;
    const crackEnv = bag.add(ctx.createGain());
    this.envelope(crackEnv.gain, t, 0.55 + 0.45 * crack, lerp(0.006, 0.002, crack), crackDecay);
    crackSrc.connect(hp).connect(crackEnv).connect(bus);
    crackSrc.start(t, this.rnd() * (noise.duration - 1), crackDecay + 0.02);

    const bodyDecay = 0.07 + 0.12 * body;
    const thump = bag.track(ctx.createOscillator());
    thump.type = body > 0.6 ? 'triangle' : 'sine';
    thump.frequency.setValueAtTime(lerp(95, 130, body) * pitch, t);
    thump.frequency.exponentialRampToValueAtTime(70 * pitch, t + bodyDecay);
    const thumpEnv = bag.add(ctx.createGain());
    this.envelope(thumpEnv.gain, t, 0.9 * (0.2 + 0.8 * body), 0.003, bodyDecay);
    thump.connect(thumpEnv).connect(bus);
    thump.start(t);
    thump.stop(t + 0.003 + bodyDecay + 0.05);

    const tailDecay = lerp(0.2, 0.9, tail);
    const tailSrc = bag.track(ctx.createBufferSource());
    tailSrc.buffer = noise;
    const tailLp = bag.add(ctx.createBiquadFilter());
    tailLp.type = 'lowpass';
    tailLp.frequency.setValueAtTime(2200 * pitch, t);
    tailLp.frequency.exponentialRampToValueAtTime(450, t + tailDecay);
    const tailEnv = bag.add(ctx.createGain());
    this.envelope(tailEnv.gain, t, 0.3 * (0.3 + 0.7 * tail), 0.012, tailDecay);
    tailSrc.connect(tailLp).connect(tailEnv).connect(bus);
    tailSrc.start(t, this.rnd() * (noise.duration - 1), tailDecay + 0.05);
  }

  /** Tiny metallic click of a hammer falling on an empty chamber. */
  dryFire(): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const bag = this.oneShot();
    const pitch = 1 + (this.rnd() - 0.5) * 0.1;
    this.click(bag, ctx, out, noise, ctx.currentTime, 3400 * pitch, 5, 0.2, 0.012);
    for (const f of [2400, 3700]) {
      const ring = bag.track(ctx.createOscillator());
      ring.frequency.value = f * pitch;
      const env = bag.add(ctx.createGain());
      this.envelope(env.gain, ctx.currentTime, 0.05, 0.001, 0.025);
      ring.connect(env).connect(out);
      ring.start(ctx.currentTime);
      ring.stop(ctx.currentTime + 0.05);
    }
  }

  /** Magazine sounds: `out` is a release click and a slide; `in` is a slide then a solid seat. */
  reload(stage: 'out' | 'in'): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const t = ctx.currentTime;
    const bag = this.oneShot();
    const pitch = 1 + (this.rnd() - 0.5) * 0.08;
    if (stage === 'out') {
      this.click(bag, ctx, out, noise, t, 2600 * pitch, 3, 0.22, 0.02, 210);
      this.click(bag, ctx, out, noise, t + 0.07, 1300 * pitch, 1.2, 0.12, 0.09);
    } else {
      this.click(bag, ctx, out, noise, t, 1500 * pitch, 1.2, 0.1, 0.08);
      this.click(bag, ctx, out, noise, t + 0.09, 1900 * pitch, 2.5, 0.3, 0.025, 150);
    }
  }

  /** Quiet strike of a bullet on a surface: a bright ricochet tick (`hard`) or a dull thud (`soft`). */
  bulletImpact(kind: 'hard' | 'soft', pan: number, distance: number): void {
    const ctx = this.manager.context;
    const out = this.manager.bus('sfx');
    const noise = this.manager.noise('white');
    if (!ctx || !out || !noise || this.disposed || this.oneShots.size >= MAX_ONE_SHOTS) return;
    const level = IMPACT_LEVEL * gunDistanceGain(distance) * (0.85 + 0.3 * this.rnd());
    if (level < 0.002) return;
    const t = ctx.currentTime + soundDelay(distance);
    const pitch = 1 + (this.rnd() - 0.5) * 0.2;
    const bag = this.oneShot();
    const bus = this.spatialBus(bag, ctx, out, level, pan, distance);
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const filter = bag.add(ctx.createBiquadFilter());
    const env = bag.add(ctx.createGain());
    const tone = bag.track(ctx.createOscillator());
    const toneEnv = bag.add(ctx.createGain());
    if (kind === 'hard') {
      filter.type = 'highpass';
      filter.frequency.value = 2800 * pitch;
      this.envelope(env.gain, t, 1, 0.001, 0.035);
      tone.frequency.setValueAtTime(3400 * pitch, t);
      tone.frequency.exponentialRampToValueAtTime(1800 * pitch, t + 0.07);
      this.envelope(toneEnv.gain, t, 0.5, 0.001, 0.07);
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 600 * pitch;
      this.envelope(env.gain, t, 1, 0.002, 0.08);
      tone.frequency.setValueAtTime(110 * pitch, t);
      tone.frequency.exponentialRampToValueAtTime(60, t + 0.09);
      this.envelope(toneEnv.gain, t, 0.9, 0.002, 0.09);
    }
    src.connect(filter).connect(env).connect(bus);
    src.start(t, this.rnd() * (noise.duration - 1), 0.12);
    tone.connect(toneEnv).connect(bus);
    tone.start(t);
    tone.stop(t + 0.12);
  }

  /** Silences and releases everything; the instance becomes inert. */
  dispose(): void {
    this.disposed = true;
    if (this.skidIdle) clearTimeout(this.skidIdle);
    if (this.rumbleIdle) clearTimeout(this.rumbleIdle);
    if (this.sirenIdle) clearTimeout(this.sirenIdle);
    this.sirenIdle = null;
    this.sirenVoice?.bag.dispose();
    this.sirenVoice = null;
    this.skidIdle = null;
    this.rumbleIdle = null;
    this.hornVoice?.bag.dispose();
    this.skidVoice?.bag.dispose();
    this.rumbleVoice?.bag.dispose();
    this.hornVoice = null;
    this.skidVoice = null;
    this.rumbleVoice = null;
    for (const bag of [...this.oneShots]) bag.dispose();
    this.oneShots.clear();
  }

  /** Builds gain → distance lowpass → stereo pan → bus inside `bag` and returns the gain node to connect voices to. */
  private spatialBus(
    bag: NodeBag,
    ctx: AudioContext,
    out: AudioNode,
    level: number,
    pan: number,
    distance: number,
  ): GainNode {
    const gain = bag.add(ctx.createGain());
    gain.gain.value = level;
    const lp = bag.add(ctx.createBiquadFilter());
    lp.type = 'lowpass';
    lp.frequency.value = gunDistanceCutoff(distance);
    lp.Q.value = 0.5;
    const panner = bag.add(ctx.createStereoPanner());
    panner.pan.value = clamp(Number.isFinite(pan) ? pan : 0, -1, 1);
    gain.connect(lp).connect(panner).connect(out);
    return gain;
  }

  /** A short bandpassed noise click at `t`, optionally with a low sine tick underneath. */
  private click(
    bag: NodeBag,
    ctx: AudioContext,
    out: AudioNode,
    noise: AudioBuffer,
    t: number,
    freq: number,
    q: number,
    level: number,
    decay: number,
    tickHz = 0,
  ): void {
    const src = bag.track(ctx.createBufferSource());
    src.buffer = noise;
    const band = bag.add(ctx.createBiquadFilter());
    band.type = 'bandpass';
    band.frequency.value = freq;
    band.Q.value = q;
    const env = bag.add(ctx.createGain());
    this.envelope(env.gain, t, level, 0.001, decay);
    src.connect(band).connect(env).connect(out);
    src.start(t, this.rnd() * (noise.duration - 1), decay + 0.02);
    if (tickHz > 0) {
      const tick = bag.track(ctx.createOscillator());
      tick.frequency.value = tickHz;
      const tickEnv = bag.add(ctx.createGain());
      this.envelope(tickEnv.gain, t, level * 0.6, 0.002, 0.03);
      tick.connect(tickEnv).connect(out);
      tick.start(t);
      tick.stop(t + 0.06);
    }
  }

  private oneShot(): NodeBag {
    const bag: NodeBag = new NodeBag(() => this.oneShots.delete(bag));
    this.oneShots.add(bag);
    return bag;
  }

  /** Instant attack to `peak` then exponential decay to silence over `decay` seconds. */
  private envelope(param: AudioParam, start: number, peak: number, attack: number, decay: number): void {
    param.setValueAtTime(0, start);
    param.linearRampToValueAtTime(peak, start + attack);
    param.exponentialRampToValueAtTime(0.0005, start + attack + decay);
  }

  private releaseSiren(): void {
    this.sirenIdle = null;
    this.sirenVoice?.bag.dispose();
    this.sirenVoice = null;
  }

  private releaseSkid(): void {
    this.skidIdle = null;
    const v = this.skidVoice;
    const ctx = this.manager.context;
    if (!v) return;
    this.skidVoice = null;
    if (ctx) v.bag.stopAt(ctx.currentTime + 0.05);
    else v.bag.dispose();
  }

  private releaseRumble(): void {
    this.rumbleIdle = null;
    const v = this.rumbleVoice;
    const ctx = this.manager.context;
    if (!v) return;
    this.rumbleVoice = null;
    if (ctx) v.bag.stopAt(ctx.currentTime + 0.05);
    else v.bag.dispose();
  }
}
