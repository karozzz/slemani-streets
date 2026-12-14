/** Small Web Audio helpers shared by the audio classes. */

/**
 * Owns a set of nodes created for one voice and tears them down together.
 * Sources registered with `track` are stopped by `stopAt`/`dispose`; once every tracked
 * source has ended all nodes are disconnected and `onDispose` runs.
 */
export class NodeBag {
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private ended = 0;
  private done = false;

  constructor(private readonly onDispose?: () => void) {}

  add<T extends AudioNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }

  /** Registers a source node; the caller starts it. */
  track<T extends AudioScheduledSourceNode>(source: T): T {
    this.nodes.push(source);
    this.sources.push(source);
    source.onended = () => {
      this.ended++;
      if (this.ended >= this.sources.length) this.finish();
    };
    return source;
  }

  /** Schedules every tracked source to stop at `when`. */
  stopAt(when: number): void {
    for (const s of this.sources) {
      try {
        s.stop(when);
      } catch {
        // Source already stopped or never started.
      }
    }
  }

  /** Stops everything immediately and disconnects. Safe to call repeatedly. */
  dispose(): void {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // Source already stopped or never started.
      }
    }
    this.finish();
  }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    for (const n of this.nodes) n.disconnect();
    this.onDispose?.();
  }
}

/** Smoothly moves `param` toward `value` (exponential approach with time constant `timeConstant`). */
export function smooth(param: AudioParam, ctx: BaseAudioContext, value: number, timeConstant: number): void {
  if (!Number.isFinite(value)) return;
  param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}

/** Linear ramp from the current value to `value` over `seconds`, replacing pending automation. */
export function rampTo(param: AudioParam, ctx: BaseAudioContext, value: number, seconds: number): void {
  const t = ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  param.linearRampToValueAtTime(value, t + seconds);
}

/** Symmetric tanh soft-clip curve for a WaveShaperNode. */
export function softClipCurve(drive: number, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x) / norm;
  }
  return curve;
}

export type NoiseKind = 'white' | 'pink' | 'brown';

/**
 * Seamlessly loopable mono noise samples (the seam is cross-faded). Pure and context-free, so it can run in idle
 * time before the first gesture creates the AudioContext.
 */
export function noiseSamples(kind: NoiseKind, sampleRate: number, seconds: number): Float32Array<ArrayBuffer> {
  const length = Math.floor(sampleRate * seconds);
  const fade = Math.min(Math.floor(sampleRate * 0.05), Math.floor(length / 4));
  const raw = new Float32Array(length + fade);
  fillNoise(raw, kind);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    raw[i] = (raw[i] ?? 0) * w + (raw[length + i] ?? 0) * (1 - w);
  }
  return raw.subarray(0, length);
}

/** Wraps noise samples made at `sampleRate` in an AudioBuffer (playback resamples to the context's rate). */
export function noiseBuffer(
  ctx: BaseAudioContext,
  samples: Float32Array<ArrayBuffer>,
  sampleRate: number,
): AudioBuffer {
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  return buffer;
}

function fillNoise(out: Float32Array, kind: NoiseKind): void {
  if (kind === 'white') {
    for (let i = 0; i < out.length; i++) out[i] = Math.random() * 2 - 1;
    return;
  }
  if (kind === 'pink') {
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < out.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    return;
  }
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    out[i] = last * 3.5;
  }
}
