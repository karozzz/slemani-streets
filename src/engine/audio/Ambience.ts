import type { AudioManager } from './AudioManager';
import { NodeBag, smooth } from './graph';
import { chirpInterval, clamp, clamp01, hornInterval, lerp, MIN_TRAFFIC_LEVEL } from './mapping';

export interface AmbienceLevels {
  traffic: number;
  crowd: number;
  birds: number;
  wind: number;
  /** Night crickets. */
  insects: number;
  /** Fountain splash bed (near jets). */
  water: number;
}

interface AmbienceGraph {
  readonly bag: NodeBag;
  readonly traffic: GainNode;
  readonly crowd: GainNode;
  readonly birds: GainNode;
  readonly wind: GainNode;
  readonly insects: GainNode;
  readonly water: GainNode;
  readonly formants: readonly BiquadFilterNode[];
  readonly timer: ReturnType<typeof setInterval>;
  nextHorn: number;
  nextChirp: number;
  nextTrill: number;
  nextFormant: number;
}

const TICK_MS = 120;
const LEVEL_TIME_CONSTANT = 0.6;
/** Output scale per layer so that a level of 1 is a sensible mix against the others. */
const LAYER_SCALE = { traffic: 0.9, crowd: 0.5, birds: 0.6, wind: 0.35, insects: 0.5, water: 0.4 } as const;
/** Formant centre ranges (Hz) of the crowd murmur. */
const FORMANT_RANGES: readonly (readonly [number, number])[] = [
  [350, 700],
  [800, 1600],
  [1800, 3000],
];

/**
 * City ambience bed. The engine stays generic: the game passes layer levels (0..1) and the
 * class renders a traffic rumble with distant horns, a crowd murmur, bird chirps and wind.
 */
export class Ambience {
  private levels: AmbienceLevels = { traffic: 0, crowd: 0, birds: 0, wind: 0, insects: 0, water: 0 };
  /** Bed horns only sound above this traffic level (quiet beds never honk). */
  hornMinTraffic = MIN_TRAFFIC_LEVEL;
  private graph: AmbienceGraph | null = null;
  private readonly oneShots = new Set<NodeBag>();
  private disposed = false;

  constructor(
    private readonly manager: AudioManager,
    private readonly rnd: () => number = Math.random,
  ) {}

  get running(): boolean {
    return this.graph !== null;
  }

  setLevels(levels: Partial<AmbienceLevels>): void {
    this.levels = {
      traffic: clamp01(levels.traffic ?? this.levels.traffic),
      crowd: clamp01(levels.crowd ?? this.levels.crowd),
      birds: clamp01(levels.birds ?? this.levels.birds),
      wind: clamp01(levels.wind ?? this.levels.wind),
      insects: clamp01(levels.insects ?? this.levels.insects),
      water: clamp01(levels.water ?? this.levels.water),
    };
    const ctx = this.manager.context;
    const g = this.graph;
    if (!ctx || !g) return;
    this.applyLevels(ctx, g, LEVEL_TIME_CONSTANT);
  }

  start(): void {
    if (this.graph || this.disposed) return;
    const ctx = this.manager.ensureContext();
    const dest = this.manager.bus('ambience');
    const pink = this.manager.noise('pink');
    const brown = this.manager.noise('brown');
    if (!ctx || !dest || !pink || !brown) return;
    this.manager.unlock();

    const bag = new NodeBag();
    const layer = (): GainNode => {
      const n = bag.add(ctx.createGain());
      n.gain.value = 0;
      n.connect(dest);
      return n;
    };
    const loop = (buffer: AudioBuffer): AudioBufferSourceNode => {
      const s = bag.track(ctx.createBufferSource());
      s.buffer = buffer;
      s.loop = true;
      s.start(0, this.rnd() * buffer.duration);
      return s;
    };
    const lfo = (rate: number, depth: number, target: AudioParam): void => {
      const o = bag.track(ctx.createOscillator());
      o.frequency.value = rate;
      const d = bag.add(ctx.createGain());
      d.gain.value = depth;
      o.connect(d).connect(target);
      o.start();
    };
    const filter = (type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode => {
      const f = bag.add(ctx.createBiquadFilter());
      f.type = type;
      f.frequency.value = frequency;
      f.Q.value = q;
      return f;
    };

    const traffic = layer();
    const swell = bag.add(ctx.createGain());
    swell.gain.value = 0.6;
    loop(brown)
      .connect(filter('lowpass', 400, 0.7))
      .connect(swell)
      .connect(traffic);
    lfo(0.07, 0.25, swell.gain);
    lfo(0.031, 0.15, swell.gain);

    const crowd = layer();
    const murmur = bag.add(ctx.createGain());
    murmur.gain.value = 0.8;
    murmur.connect(crowd);
    const crowdSrc = loop(pink);
    const formants = FORMANT_RANGES.map(([lo, hi], i) => {
      const f = filter('bandpass', (lo + hi) / 2, 1.5 + i * 0.5);
      const trim = bag.add(ctx.createGain());
      trim.gain.value = i === 2 ? 0.3 : 1;
      crowdSrc.connect(f).connect(trim).connect(murmur);
      return f;
    });
    lfo(3.7, 0.2, murmur.gain);

    const wind = layer();
    const gust = bag.add(ctx.createGain());
    gust.gain.value = 0.6;
    loop(pink)
      .connect(filter('highpass', 350, 0.7))
      .connect(filter('lowpass', 4000, 0.5))
      .connect(gust)
      .connect(wind);
    lfo(0.11, 0.25, gust.gain);
    lfo(0.043, 0.15, gust.gain);

    // Fountain: pink noise in the splash band, a slow swell so it never sounds like a hiss.
    const water = layer();
    const splash = bag.add(ctx.createGain());
    splash.gain.value = 0.7;
    loop(pink)
      .connect(filter('bandpass', 2200, 0.6))
      .connect(splash)
      .connect(water);
    lfo(0.23, 0.15, splash.gain);

    const birds = layer();
    const insects = layer();
    const now = ctx.currentTime;
    const graph: AmbienceGraph = {
      bag,
      traffic,
      crowd,
      birds,
      wind,
      insects,
      water,
      formants,
      timer: setInterval(() => this.tick(), TICK_MS),
      nextHorn: now + 1 + this.rnd() * 3,
      nextChirp: now + 0.5 + this.rnd() * 2,
      nextTrill: now + 1,
      nextFormant: now,
    };
    this.graph = graph;
    this.applyLevels(ctx, graph, 0.3);
  }

  /** Fades the bed out and releases its nodes; `start()` may be called again. */
  stop(): void {
    const g = this.graph;
    if (!g) return;
    this.graph = null;
    clearInterval(g.timer);
    const ctx = this.manager.context;
    if (!ctx) {
      g.bag.dispose();
      return;
    }
    for (const n of [g.traffic, g.crowd, g.birds, g.wind, g.insects, g.water]) smooth(n.gain, ctx, 0, 0.15);
    g.bag.stopAt(ctx.currentTime + 0.8);
  }

  dispose(): void {
    this.disposed = true;
    const g = this.graph;
    this.graph = null;
    if (g) {
      clearInterval(g.timer);
      g.bag.dispose();
    }
    for (const bag of [...this.oneShots]) bag.dispose();
    this.oneShots.clear();
  }

  private applyLevels(ctx: AudioContext, g: AmbienceGraph, timeConstant: number): void {
    smooth(g.traffic.gain, ctx, this.levels.traffic * LAYER_SCALE.traffic, timeConstant);
    smooth(g.crowd.gain, ctx, this.levels.crowd * LAYER_SCALE.crowd, timeConstant);
    smooth(g.birds.gain, ctx, this.levels.birds * LAYER_SCALE.birds, timeConstant);
    smooth(g.wind.gain, ctx, this.levels.wind * LAYER_SCALE.wind, timeConstant);
    smooth(g.insects.gain, ctx, this.levels.insects * LAYER_SCALE.insects, timeConstant);
    smooth(g.water.gain, ctx, this.levels.water * LAYER_SCALE.water, timeConstant);
  }

  private tick(): void {
    const ctx = this.manager.context;
    const g = this.graph;
    if (!ctx || !g || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (now >= g.nextHorn) {
      const interval = hornInterval(this.levels.traffic, this.rnd());
      if (this.levels.traffic > this.hornMinTraffic) this.spawnHorns(ctx, now);
      g.nextHorn = now + (Number.isFinite(interval) ? interval : 1);
    }
    if (now >= g.nextChirp) {
      const interval = chirpInterval(this.levels.birds, this.rnd());
      if (this.levels.birds > MIN_TRAFFIC_LEVEL) this.spawnChirps(ctx, g.birds, now);
      g.nextChirp = now + (Number.isFinite(interval) ? interval : 1);
    }
    if (now >= g.nextTrill) {
      if (this.levels.insects > MIN_TRAFFIC_LEVEL) this.spawnTrill(ctx, g.insects, now);
      g.nextTrill = now + 0.6 + this.rnd() * 1.6;
    }
    if (now >= g.nextFormant) {
      g.formants.forEach((f, i) => {
        const range = FORMANT_RANGES[i];
        if (range) smooth(f.frequency, ctx, lerp(range[0], range[1], this.rnd()), 0.25);
      });
      g.nextFormant = now + 0.5 + this.rnd() * 0.9;
    }
  }

  private oneShot(): NodeBag {
    const bag: NodeBag = new NodeBag(() => this.oneShots.delete(bag));
    this.oneShots.add(bag);
    return bag;
  }

  /** A distant car horn (one or two beeps): dual square tones, low-passed, randomly panned. */
  private spawnHorns(ctx: AudioContext, now: number, panOverride?: number, gain = 1, brightness = 1): void {
    const dest = this.manager.bus('ambience');
    if (!dest) return;
    const bag = this.oneShot();
    const pan = bag.add(ctx.createStereoPanner());
    pan.pan.value = panOverride ?? this.rnd() * 1.6 - 0.8;
    const distance = bag.add(ctx.createBiquadFilter());
    distance.type = 'lowpass';
    distance.frequency.value = (800 + this.rnd() * 800) * brightness;
    distance.connect(pan).connect(dest);

    const pitch = 330 + this.rnd() * 170;
    const peak =
      panOverride === undefined ? (0.03 + 0.05 * this.rnd()) * (0.5 + 0.5 * this.levels.traffic) : 0.12 * gain;
    const beeps = this.rnd() < 0.3 ? 2 : 1;
    let start = now + 0.02;
    for (let k = 0; k < beeps; k++) {
      const dur = (k === 0 ? 0.15 : 0.1) + this.rnd() * 0.4;
      const env = bag.add(ctx.createGain());
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.012);
      env.gain.setValueAtTime(peak, start + dur);
      env.gain.linearRampToValueAtTime(0, start + dur + 0.03);
      env.connect(distance);
      for (const ratio of [1, 1.238]) {
        const o = bag.track(ctx.createOscillator());
        o.type = 'square';
        o.frequency.value = pitch * ratio;
        o.connect(env);
        o.start(start);
        o.stop(start + dur + 0.05);
      }
      start += dur + 0.12;
    }
  }

  /**
   * A nearby car horn at a given stereo pan (−1…1) and gain (0…1), e.g. traffic stuck behind the player; `muffled`
   * when a building stands in between (darker).
   */
  honk(pan: number, gain: number, muffled = false): void {
    const ctx = this.manager.context;
    if (!ctx || ctx.state !== 'running' || gain <= 0.01) return;
    this.spawnHorns(ctx, ctx.currentTime, Math.max(-1, Math.min(1, pan)), Math.min(1, gain), muffled ? 0.4 : 1);
  }

  /** A cricket trill: a burst of 4-9 short 4.4-5 kHz pulses at one random pan position. */
  private spawnTrill(ctx: AudioContext, dest: AudioNode, now: number): void {
    const bag = this.oneShot();
    const pan = bag.add(ctx.createStereoPanner());
    pan.pan.value = this.rnd() * 1.8 - 0.9;
    pan.connect(dest);
    const o = bag.track(ctx.createOscillator());
    o.frequency.value = 4400 + this.rnd() * 600;
    const env = bag.add(ctx.createGain());
    env.gain.value = 0;
    o.connect(env).connect(pan);
    const pulses = 4 + Math.floor(this.rnd() * 6);
    let t = now + 0.02;
    for (let k = 0; k < pulses; k++) {
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.06, t + 0.005);
      env.gain.linearRampToValueAtTime(0, t + 0.025);
      t += 0.045;
    }
    o.start(now);
    o.stop(t + 0.02);
  }

  /** A short sequence of 2-5 sine-sweep chirps between 2 and 5 kHz at one random pan position. */
  private spawnChirps(ctx: AudioContext, dest: AudioNode, now: number): void {
    const bag = this.oneShot();
    const pan = bag.add(ctx.createStereoPanner());
    pan.pan.value = this.rnd() * 1.6 - 0.8;
    pan.connect(dest);
    const count = 2 + Math.floor(this.rnd() * 4);
    const base = 2000 + this.rnd() * 2800;
    let t = now + 0.02;
    for (let k = 0; k < count; k++) {
      const len = 0.04 + this.rnd() * 0.05;
      const f0 = clamp(base * (0.9 + 0.2 * this.rnd()), 2000, 5000);
      const f1 = clamp(f0 * (0.8 + 0.7 * this.rnd()), 2000, 5000);
      const o = bag.track(ctx.createOscillator());
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + len);
      const env = bag.add(ctx.createGain());
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.12, t + 0.008);
      env.gain.linearRampToValueAtTime(0, t + len);
      o.connect(env).connect(pan);
      o.start(t);
      o.stop(t + len + 0.02);
      t += len + 0.06 + this.rnd() * 0.06;
    }
  }
}
