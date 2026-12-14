import { describe, expect, it } from 'vitest';
import { AudioManager, Sfx } from '../../src/engine/audio';
import { STEP_SAMPLES, STEP_SAMPLE_SETS, STEP_SAMPLES_PER_SET } from '../../src/engine/audio/mapping';

const param = () => ({
  value: 0,
  setValueAtTime: () => undefined,
  linearRampToValueAtTime: () => undefined,
  exponentialRampToValueAtTime: () => undefined,
});

/** Just enough of an AudioContext for footsteps: nodes are recorded, decoding returns a tagged buffer. */
class FakeContext {
  currentTime = 1;
  state = 'running';
  readonly nodes: Array<Record<string, unknown>> = [];
  private make(kind: string, extra: Record<string, unknown>): Record<string, unknown> {
    const node = {
      kind,
      ...extra,
      connect: (n: unknown) => n,
      disconnect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
      onended: null,
    };
    this.nodes.push(node);
    return node;
  }
  createGain = () => this.make('gain', { gain: param() });
  createBiquadFilter = () => this.make('filter', { frequency: param(), Q: param(), type: '' });
  createOscillator = () => this.make('osc', { frequency: param() });
  createBufferSource = () => this.make('source', { buffer: null, playbackRate: param() });
  decodeAudioData = async (bytes: ArrayBuffer) => ({ duration: 0.2, tag: new TextDecoder().decode(bytes) });
}

class FakeManager extends AudioManager {
  readonly fake = new FakeContext();
  private readonly out = this.fake.createGain();
  override get context(): AudioContext | null {
    return this.fake as unknown as AudioContext;
  }
  override bus(): GainNode | null {
    return this.out as unknown as GainNode;
  }
  override noise(): AudioBuffer | null {
    return { duration: 4 } as unknown as AudioBuffer;
  }
}

describe('recorded footsteps', () => {
  it('fall back to the synthesised step until the recordings are in, then play the surface set at its pitch', async () => {
    const urls: string[] = [];
    const manager = new FakeManager();
    const sfx = new Sfx(
      manager,
      () => 0.5,
      async (url) => {
        urls.push(url);
        return new Response(url);
      },
    );
    sfx.footstep('earth', 'walk');
    expect(manager.fake.nodes.some((n) => n.kind === 'filter')).toBe(true); // synthesised: a filtered noise burst
    expect(urls).toHaveLength(STEP_SAMPLE_SETS.length * STEP_SAMPLES_PER_SET);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    manager.fake.nodes.length = 0;
    sfx.footstep('earth', 'walk');
    const src = manager.fake.nodes.find((n) => n.kind === 'source') as {
      buffer: { tag: string };
      playbackRate: { value: number };
    };
    expect(src.buffer.tag).toMatch(/^\/audio\/steps\/snow_\d\.mp3$/);
    expect(src.playbackRate.value).toBeCloseTo(STEP_SAMPLES.earth.rate, 5);
    expect(manager.fake.nodes.some((n) => n.kind === 'filter')).toBe(false);
  });
});
