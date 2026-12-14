import { describe, expect, it } from 'vitest';
import { AudioManager, Sfx } from '../../src/engine/audio';

interface FakeParam {
  value: number;
  setValueAtTime: (v: number, t: number) => void;
  linearRampToValueAtTime: (v: number, t: number) => void;
  exponentialRampToValueAtTime: (v: number, t: number) => void;
}

interface FakeNode {
  [key: string]: unknown;
  readonly kind: string;
  readonly starts: number[];
  connect: (n: FakeNode) => FakeNode;
  disconnect: () => void;
  start: (when?: number) => void;
  stop: () => void;
  onended: (() => void) | null;
}

function param(): FakeParam {
  return {
    value: 0,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    exponentialRampToValueAtTime: () => undefined,
  };
}

class FakeContext {
  currentTime = 10;
  state = 'running';
  readonly nodes: FakeNode[] = [];

  private make(kind: string, extra: Record<string, unknown> = {}): FakeNode {
    const node: FakeNode = {
      ...extra,
      kind,
      starts: [],
      connect: (n) => n,
      disconnect: () => undefined,
      start: (when = 0) => {
        node.starts.push(when);
      },
      stop: () => undefined,
      onended: null,
    };
    this.nodes.push(node);
    return node;
  }

  createGain = (): FakeNode => this.make('gain', { gain: param() });
  createBiquadFilter = (): FakeNode => this.make('filter', { frequency: param(), Q: param(), type: '' });
  createStereoPanner = (): FakeNode => this.make('panner', { pan: param() });
  createOscillator = (): FakeNode => this.make('osc', { frequency: param(), type: 'sine' });
  createBufferSource = (): FakeNode => this.make('source', { buffer: null });

  ofKind(kind: string): FakeNode[] {
    return this.nodes.filter((n) => n.kind === kind);
  }
}

class FakeManager extends AudioManager {
  readonly fake = new FakeContext();
  private readonly out = this.fake.createGain();
  private readonly buffer = { duration: 4 };
  private live = true;

  override get context(): AudioContext | null {
    return this.live ? (this.fake as unknown as AudioContext) : null;
  }

  override bus(): GainNode | null {
    return this.live ? (this.out as unknown as GainNode) : null;
  }

  override noise(): AudioBuffer | null {
    return this.live ? (this.buffer as unknown as AudioBuffer) : null;
  }

  silence(): void {
    this.live = false;
  }
}

const SOUND = { crack: 0.7, body: 0.5, tail: 0.5 };

function setup(): { manager: FakeManager; sfx: Sfx; fake: FakeContext } {
  const manager = new FakeManager();
  const sfx = new Sfx(manager, () => 0.5);
  manager.fake.nodes.length = 0;
  return { manager, sfx, fake: manager.fake };
}

describe('gun sfx without a running context', () => {
  it('are no-ops', () => {
    const { manager, sfx, fake } = setup();
    manager.silence();
    sfx.gunshot(SOUND, 0.9, 0, 0);
    sfx.dryFire();
    sfx.reload('out');
    sfx.bulletImpact('hard', 0, 5);
    expect(fake.nodes).toHaveLength(0);
  });
});

describe('Sfx.gunshot', () => {
  it('builds crack, body and tail voices through a panner', () => {
    const { sfx, fake } = setup();
    sfx.gunshot(SOUND, 0.9, 0.4, 0);
    expect(fake.ofKind('source')).toHaveLength(2);
    expect(fake.ofKind('osc')).toHaveLength(1);
    const panner = fake.ofKind('panner')[0];
    expect((panner?.['pan'] as FakeParam).value).toBeCloseTo(0.4);
  });

  it('clamps pan to -1..1', () => {
    const { sfx, fake } = setup();
    sfx.gunshot(SOUND, 0.9, 5, 0);
    expect((fake.ofKind('panner')[0]?.['pan'] as FakeParam).value).toBe(1);
  });

  it('darkens with distance', () => {
    const near = setup();
    near.sfx.gunshot(SOUND, 0.5, 0, 0);
    const far = setup();
    far.sfx.gunshot(SOUND, 0.5, 0, 150);
    const lowpassValue = (f: FakeContext): number => {
      const lp = f.ofKind('filter').find((n) => n['type'] === 'lowpass' && (n['Q'] as FakeParam).value === 0.5);
      return (lp?.['frequency'] as FakeParam).value;
    };
    expect(lowpassValue(near.fake)).toBeCloseTo(12000);
    expect(lowpassValue(far.fake)).toBeCloseTo(1500);
  });

  it('delays the voices by the travel time, capped at 0.3 s', () => {
    const { sfx, fake } = setup();
    sfx.gunshot(SOUND, 0.5, 0, 34.3);
    for (const n of [...fake.ofKind('source'), ...fake.ofKind('osc')]) {
      expect(n.starts[0]).toBeCloseTo(10.1);
    }
    const capped = setup();
    capped.sfx.gunshot(SOUND, 0.5, 0, 5000);
    expect(capped.fake.ofKind('osc')[0]?.starts[0]).toBeCloseTo(10.3);
  });

  it('caps the master level at 0.9 of the mix headroom', () => {
    const { sfx, fake } = setup();
    sfx.gunshot(SOUND, 50, 0, 0);
    const gains = fake.ofKind('gain').map((n) => (n['gain'] as FakeParam).value);
    expect(Math.max(...gains)).toBeLessThanOrEqual(0.9);
  });

  it('ignores silent shots and respects the one-shot limit', () => {
    const { sfx, fake } = setup();
    sfx.gunshot(SOUND, 0, 0, 0);
    expect(fake.nodes).toHaveLength(0);
    for (let i = 0; i < 40; i++) sfx.gunshot(SOUND, 0.9, 0, 0);
    expect(fake.ofKind('osc')).toHaveLength(12);
  });

  it('is inert after dispose', () => {
    const { sfx, fake } = setup();
    sfx.dispose();
    sfx.gunshot(SOUND, 0.9, 0, 0);
    sfx.dryFire();
    sfx.reload('in');
    sfx.bulletImpact('soft', 0, 3);
    expect(fake.nodes).toHaveLength(0);
  });
});

describe('Sfx.dryFire, reload and bulletImpact', () => {
  it('dry fire and both reload stages create voices', () => {
    const { sfx, fake } = setup();
    sfx.dryFire();
    const afterDry = fake.nodes.length;
    expect(afterDry).toBeGreaterThan(0);
    sfx.reload('out');
    const afterOut = fake.nodes.length;
    expect(afterOut).toBeGreaterThan(afterDry);
    sfx.reload('in');
    expect(fake.nodes.length).toBeGreaterThan(afterOut);
  });

  it('hard impacts are high-passed and soft impacts low-passed', () => {
    const hard = setup();
    hard.sfx.bulletImpact('hard', 0, 4);
    expect(hard.fake.ofKind('filter').some((n) => n['type'] === 'highpass')).toBe(true);
    const soft = setup();
    soft.sfx.bulletImpact('soft', -0.3, 4);
    expect(soft.fake.ofKind('filter').some((n) => n['type'] === 'highpass')).toBe(false);
  });

  it('is silent beyond audible range', () => {
    const { sfx, fake } = setup();
    sfx.bulletImpact('hard', 0, 500);
    expect(fake.nodes).toHaveLength(0);
  });
});
